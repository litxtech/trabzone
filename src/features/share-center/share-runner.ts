import { linkPlaceContent } from '@/features/explore/services/explore-service';
import { actOnAiEditorArticle } from '@/features/ai-editor/service';
import { mapPinSet } from '@/features/map/services/map-data';
import { setContentLocation } from '@/features/tags/services/tag-service';
import { createCommunityPost } from '@/features/community/services/community-service';
import { createPost, fetchProfilePosts } from '@/features/feed/services/feed-service';
import {
  removeMedia,
  uploadMedia,
  type MediaBucket,
  type UploadedMedia,
} from '@/features/media/media-service';
import { uploadPostAssets } from '@/features/media/post-upload';
import { createReel, fetchUserReels } from '@/features/reels/services/reels-service';
import { VIDEO_BUCKET } from '@/features/videos/constants';
import { createVideo, listMyVideos, updateVideo } from '@/features/videos/services/video-service';
import {
  abortResumableUpload,
  uploadLongVideo,
  videoUploadKey,
} from '@/features/videos/services/video-upload';
import { prepareVideoForUpload } from '@/features/media/video-service';
import { haptics } from '@/utils/haptics';

import { useShareCenter } from './share-store';
import {
  isActiveStatus,
  isInFlightStatus,
  type ShareJob,
  type SharePostPayload,
  type ShareReelPayload,
  type ShareVideoPayload,
  type SharePayload,
  type ShareProgress,
} from './share-types';

function bucketFor(payload: SharePayload): MediaBucket {
  if (payload.kind === 'reel') {
    return 'reels';
  }
  if (payload.kind === 'video') {
    return VIDEO_BUCKET;
  }
  return 'posts';
}

/**
 * Merkezi paylaşım motoru.
 *
 * Kullanıcı "Paylaş" bastığı anda içerik burada bir işe dönüşür; yükleme ve
 * yayınlama ekrandan bağımsız sürer. Kuyruk tekil çalışır: büyük videolar
 * cihazı ve ağı zorlamasın diye aynı anda bir iş yürütülür (bir iş içindeki
 * medya dosyaları `uploadPostAssets` havuzuyla paralel gider).
 *
 * Resume: iş başına tamamlanan medya yolları kayda yazılır; tekrar denemede
 * biten dosyalar atlanır. Yayın RPC'si ulaşıldıktan sonra kesilen işlerde
 * mükerrer yayın yerine medya yolu eşleşmesiyle mevcut kayıt bulunur.
 */

const CONCURRENT_JOBS = 1;

/** Süren işlerin iptal anahtarları. Kalıcı değildir. */
const controllers = new Map<string, AbortController>();
const running = new Set<string>();
/** ETA hesabı için (zaman, oran) örnekleri. */
const progressSamples = new Map<string, { t: number; ratio: number }[]>();

let jobSeq = 0;

function newJobId(): string {
  jobSeq += 1;
  return `share-${Date.now().toString(36)}-${jobSeq}-${Math.random().toString(36).slice(2, 6)}`;
}

function getJob(id: string): ShareJob | undefined {
  return useShareCenter.getState().jobs.find((job) => job.id === id);
}

function patch(id: string, part: Partial<ShareJob>) {
  useShareCenter.getState().patchJob(id, part);
}

function emptyProgress(): ShareProgress {
  return { ratio: 0, label: null, uploadedBytes: null, totalBytes: null, etaMs: null };
}

/** Payload içindeki toplam tahmini byte (bilinmeyenler atlanır). */
function estimateTotalBytes(payload: SharePayload): number | null {
  const sizes =
    payload.kind === 'post' ? payload.assets.map((a) => a.fileSize) : [payload.video.fileSize];
  const known = sizes.filter((s): s is number => typeof s === 'number' && s > 0);
  return known.length > 0 ? known.reduce((a, b) => a + b, 0) : null;
}

function updateProgress(
  job: ShareJob,
  ratio: number,
  label: string | null,
  totalBytes: number | null,
) {
  const now = Date.now();
  const samples = progressSamples.get(job.id) ?? [];
  samples.push({ t: now, ratio });
  while (samples.length > 2 && now - samples[0]!.t > 6000) {
    samples.shift();
  }
  progressSamples.set(job.id, samples);

  let etaMs: number | null = null;
  if (samples.length >= 2 && ratio > 0.02 && ratio < 0.999) {
    const first = samples[0]!;
    const dt = (now - first.t) / 1000;
    const dr = ratio - first.ratio;
    if (dt > 1.2 && dr > 0.005) {
      etaMs = Math.max(0, Math.round(((1 - ratio) / (dr / dt)) * 1000));
    }
  }

  patch(job.id, {
    progress: {
      ratio: Math.min(1, Math.max(0, ratio)),
      label,
      uploadedBytes: totalBytes !== null ? Math.round(ratio * totalBytes) : null,
      totalBytes,
      etaMs,
    },
  });
}

// ---------------------------------------------------------------------------
// Kuyruk
// ---------------------------------------------------------------------------

function pumpQueue() {
  if (running.size >= CONCURRENT_JOBS) {
    return;
  }
  const next = useShareCenter
    .getState()
    .jobs.filter((job) => job.status === 'queued')
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  if (!next) {
    return;
  }
  running.add(next.id);
  void runJob(next.id)
    .catch(() => {
      const job = getJob(next.id);
      if (job && isActiveStatus(job.status)) {
        patch(next.id, { status: 'failed', error: 'Beklenmeyen bir hata oluştu. Tekrar dene.' });
      }
    })
    .finally(() => {
      running.delete(next.id);
      controllers.delete(next.id);
      progressSamples.delete(next.id);
      pumpQueue();
    });
}

async function runJob(id: string) {
  const job = getJob(id);
  if (!job || job.status !== 'queued') {
    return;
  }
  const controller = new AbortController();
  controllers.set(id, controller);
  patch(id, { status: 'preparing', startedAt: job.startedAt ?? Date.now(), error: null });
  if (job.payload.kind === 'post') {
    await runPostJob(id, job.payload, controller);
  } else if (job.payload.kind === 'reel') {
    await runReelJob(id, job.payload, controller);
  } else {
    await runVideoJob(id, job.payload, controller);
  }
}

/** İptal/kesinti sonrası işin güncel durumunu döner; `null` iş silinmiş. */
function afterAbort(id: string): 'cancelled' | 'editing' | 'continue' {
  const status = getJob(id)?.status;
  if (status === 'cancelRequested') {
    return 'cancelled';
  }
  if (status === 'editing') {
    return 'editing';
  }
  return 'continue';
}

// ---------------------------------------------------------------------------
// Gönderi işi
// ---------------------------------------------------------------------------

async function runPostJob(id: string, payload: SharePostPayload, controller: AbortController) {
  const job = getJob(id)!;
  const totalBytes = estimateTotalBytes(payload);
  let uploadError: string | null = null;

  const media = await uploadPostAssets({
    assets: payload.assets,
    userId: job.ownerId,
    signal: controller.signal,
    resume: job.uploadedMedia ?? undefined,
    onAssetUploaded: (index, uploaded) => {
      const current = getJob(id);
      if (!current) {
        return;
      }
      const list = [...(current.uploadedMedia ?? new Array(payload.assets.length).fill(null))];
      list[index] = uploaded;
      patch(id, { uploadedMedia: list });
    },
    onProgress: ({ ratio, label }) => {
      const current = getJob(id);
      if (!current || !isInFlightStatus(current.status)) {
        return;
      }
      patch(id, { status: label?.startsWith('Video hazırlanıyor') ? 'preparing' : 'uploading' });
      updateProgress(current, ratio, label, totalBytes);
    },
    onError: (message) => {
      uploadError = message;
    },
  });

  if (!media || controller.signal.aborted) {
    const decision = afterAbort(id);
    if (decision !== 'continue') {
      await finishStopped(id, decision, 'posts');
      return;
    }
    patch(id, {
      status: 'failed',
      finishedAt: Date.now(),
      error: uploadError ?? 'Yükleme tamamlanamadı. Bağlantını kontrol edip tekrar dene.',
    });
    return;
  }

  patch(id, { uploadedMedia: media });
  await publishPost(id, payload, media, controller);
}

/**
 * AI editör taslağından gelen gönderi yayınlanınca makaleyi
 * `published` olarak işaretler. En iyi çaba: yetki/RPC hatası
 * paylaşım akışını etkilemez.
 */
function markAiArticlePublished(articleId: string | null | undefined, postId: string) {
  if (!articleId) {
    return;
  }
  void actOnAiEditorArticle(articleId, 'mark_published', null, postId);
}

async function publishPost(
  id: string,
  payload: SharePostPayload,
  media: UploadedMedia[],
  controller: AbortController,
) {
  const job = getJob(id)!;
  patch(id, {
    status: 'publishing',
    progress: { ...job.progress, ratio: 1, label: 'Yayınlanıyor', etaMs: null },
  });
  const wasReached = job.publishReached;
  patch(id, { publishReached: true });

  // Mükerrer yayın kontrolü: daha önce yayın aşamasına ulaşıldıysa aynı medya
  // yoluyla bir gönderi zaten oluşmuş olabilir; yenisini açmadan önce bak.
  if (wasReached) {
    const found = await findExistingPost(job.ownerUsername, media[0]?.path, payload.body);
    if (found) {
      markAiArticlePublished(payload.aiArticleId, found);
      finishPublished(id, { postId: found });
      return;
    }
  }

  // Mekân (place) bağlantısı place_content_links üzerinden kurulur; ilçe/mahalle
  // seçimi ise yeni content_locations altyapısına konum etiketi olarak yazılır.
  const isCommunity = payload.surface === 'community';
  const locationTag = isCommunity
    ? null
    : (payload.locationTag ??
      (payload.placeTag && payload.placeTag.kind !== 'place' && payload.placeTag.kind !== 'real_estate'
        ? { kind: payload.placeTag.kind, id: String(payload.placeTag.id) }
        : null));

  const mediaInput = media.map((item) => ({
    storage_path: item.path,
    thumbnail_path: item.thumbnailPath ?? null,
    media_type: item.mediaType,
    width: item.width,
    height: item.height,
    duration_ms: item.durationMs,
  }));
  // Topluluk Masası kendi RPC'sini kullanır: destekçi kapısı yoktur ve
  // görünürlük her zaman herkese açıktır (konu/konum etiketi alınmaz).
  const result = isCommunity
    ? await createCommunityPost({ body: payload.body || null, media: mediaInput })
    : await createPost({
        body: payload.body || null,
        visibility: payload.visibility,
        city: payload.city,
        topics: payload.topics ?? null,
        location: locationTag,
        media: mediaInput,
        commentsLocked: payload.commentsLocked ?? false,
      });

  if (controller.signal.aborted || afterAbort(id) !== 'continue') {
    await finishStopped(id, afterAbort(id) === 'editing' ? 'editing' : 'cancelled', 'posts');
    return;
  }
  if (!result.ok) {
    // Yayın aşamasında da aynı içerik zaten varsa mükerrer oluşturmayız.
    const found = await findExistingPost(job.ownerUsername, media[0]?.path, payload.body);
    if (found) {
      markAiArticlePublished(payload.aiArticleId, found);
      finishPublished(id, { postId: found });
      return;
    }
    patch(id, {
      status: 'failed',
      finishedAt: Date.now(),
      error: result.error.message || 'Gönderi yayınlanamadı. Tekrar dene.',
    });
    return;
  }

  const postId = result.data;
  // Etiketler yayını engellemez; en iyi çaba ile bağlanır. Topluluk
  // paylaşımında mekân/pin/maç etiketi olmaz (payload zaten boş gelir).
  if (!isCommunity && payload.placeTag) {
    await linkPlaceContent(String(payload.placeTag.id), { postId }).catch(() => undefined);
  }
  // "Mevcut konumum" pin'i haritada tam nokta olarak görünür.
  if (!isCommunity && payload.mapPin) {
    await mapPinSet({
      kind: 'post',
      contentId: postId,
      lat: payload.mapPin.lat,
      lng: payload.mapPin.lng,
      label: payload.mapPin.label,
    }).catch(() => undefined);
  }
  markAiArticlePublished(payload.aiArticleId, postId);
  finishPublished(id, { postId });
}

/**
 * Yayın aşaması kesintiye uğramış bir işin gönderisi zaten oluşmuş mu?
 * Önce ilk medyanın depo yoluyla, medya yoksa metin gövdesiyle eşleşir.
 */
async function findExistingPost(
  username: string,
  storagePath: string | undefined,
  body: string,
): Promise<string | null> {
  try {
    const posts = await fetchProfilePosts({ username, kind: 'posts', limit: 10 });
    if (!posts.ok) {
      return null;
    }
    const trimmed = body.trim();
    const match = posts.data.find((post) =>
      storagePath
        ? (post.media ?? []).some((item) => item.storage_path === storagePath)
        : trimmed.length > 0 && post.body === trimmed,
    );
    return match?.id ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reels işi
// ---------------------------------------------------------------------------

async function runReelJob(id: string, payload: ShareReelPayload, controller: AbortController) {
  const job = getJob(id)!;
  const totalBytes = estimateTotalBytes(payload);

  let videoPath = job.mediaPath;
  if (!videoPath) {
    const uploadedVideo = await uploadMedia({
      bucket: 'reels',
      folder: job.ownerId,
      uri: payload.video.uri,
      mime: payload.video.mimeType,
      fileName: payload.video.fileName,
      durationMs: payload.video.durationMs,
      width: payload.video.width,
      height: payload.video.height,
      fileSize: payload.video.fileSize,
      signal: controller.signal,
      onProgress: (phase, ratio) => {
        const current = getJob(id);
        if (!current || !isInFlightStatus(current.status)) {
          return;
        }
        if (phase === 'preparing') {
          patch(id, { status: 'preparing' });
          updateProgress(current, ratio * 0.4, `Video hazırlanıyor • %${Math.round(ratio * 100)}`, totalBytes);
        } else {
          patch(id, { status: 'uploading' });
          updateProgress(current, 0.4 + ratio * 0.55, 'Video yükleniyor', totalBytes);
        }
      },
    });
    if (!uploadedVideo.ok || controller.signal.aborted) {
      const decision = afterAbort(id);
      if (decision !== 'continue') {
        await finishStopped(id, decision, 'reels');
        return;
      }
      patch(id, {
        status: 'failed',
        finishedAt: Date.now(),
        error: uploadedVideo.ok
          ? 'Yükleme tamamlanamadı. Tekrar dene.'
          : uploadedVideo.error.message,
      });
      return;
    }
    videoPath = uploadedVideo.data.path;
    patch(id, {
      mediaPath: videoPath,
      progress: { ...getJob(id)!.progress, ratio: 0.95 },
      payload: {
        ...payload,
        video: {
          ...payload.video,
          durationMs: uploadedVideo.data.durationMs ?? payload.video.durationMs,
          width: uploadedVideo.data.width ?? payload.video.width,
          height: uploadedVideo.data.height ?? payload.video.height,
        },
      },
    });
  }

  const latestPayload = getJob(id)!.payload as ShareReelPayload;
  let coverPath = job.coverPath;
  if (latestPayload.cover && !coverPath) {
    patch(id, { status: 'processing' });
    const uploadedCover = await uploadMedia({
      bucket: 'reels',
      folder: job.ownerId,
      uri: latestPayload.cover.uri,
      mime: latestPayload.cover.mime,
      fileName: 'cover.jpg',
      signal: controller.signal,
    });
    if (!uploadedCover.ok) {
      if (controller.signal.aborted || afterAbort(id) !== 'continue') {
        await finishStopped(id, afterAbort(id) === 'editing' ? 'editing' : 'cancelled', 'reels');
        return;
      }
      patch(id, {
        status: 'failed',
        finishedAt: Date.now(),
        error: uploadedCover.error.message || 'Kapak yüklenemedi. Tekrar dene.',
      });
      return;
    }
    coverPath = uploadedCover.data.path;
    patch(id, { coverPath: coverPath });
  }

  await publishReel(id, latestPayload, videoPath, coverPath, controller);
}

async function publishReel(
  id: string,
  payload: ShareReelPayload,
  videoPath: string,
  coverPath: string | null,
  controller: AbortController,
) {
  const job = getJob(id)!;
  patch(id, {
    status: 'publishing',
    progress: { ...job.progress, ratio: 1, label: 'Yayınlanıyor', etaMs: null },
  });
  const wasReached = job.publishReached;
  patch(id, { publishReached: true });

  if (wasReached) {
    const found = await findReelByVideo(job.ownerUsername, videoPath);
    if (found) {
      finishPublished(id, { reelId: found });
      return;
    }
  }

  const result = await createReel({
    videoPath,
    coverPath,
    caption: payload.caption || null,
    audioTitle: payload.audioTitle || null,
    durationMs: payload.video.durationMs,
    width: payload.video.width,
    height: payload.video.height,
  });

  if (controller.signal.aborted || afterAbort(id) !== 'continue') {
    await finishStopped(id, afterAbort(id) === 'editing' ? 'editing' : 'cancelled', 'reels');
    return;
  }
  if (!result.ok) {
    const found = await findReelByVideo(job.ownerUsername, videoPath);
    if (found) {
      finishPublished(id, { reelId: found });
      return;
    }
    patch(id, {
      status: 'failed',
      finishedAt: Date.now(),
      error: result.error.message || 'Reels yayınlanamadı. Tekrar dene.',
    });
    return;
  }

  if (payload.placeTag) {
    await linkPlaceContent(String(payload.placeTag.id), { reelId: result.data.id }).catch(
      () => undefined,
    );
  }
  // Konum etiketi + pin haritada görünürlüğü besler; en iyi çaba.
  if (payload.locationTag) {
    await setContentLocation('reel', result.data.id, {
      kind: payload.locationTag.kind as 'district' | 'neighborhood' | 'city',
      id: payload.locationTag.id,
    }).catch(() => undefined);
  }
  if (payload.mapPin) {
    await mapPinSet({
      kind: 'reel',
      contentId: result.data.id,
      lat: payload.mapPin.lat,
      lng: payload.mapPin.lng,
      label: payload.mapPin.label,
    }).catch(() => undefined);
  }
  finishPublished(id, { reelId: result.data.id });
}

async function findReelByVideo(username: string, videoPath: string): Promise<string | null> {
  try {
    const reels = await fetchUserReels(username, 10);
    if (!reels.ok) {
      return null;
    }
    return reels.data.find((reel) => reel.video_path === videoPath)?.id ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Uzun video işi (multipart, gerçek resumable)
// ---------------------------------------------------------------------------

async function runVideoJob(id: string, payload: ShareVideoPayload, controller: AbortController) {
  const job = getJob(id)!;
  const totalBytes = payload.video.fileSize ?? null;
  let videoPath = job.mediaPath;
  let uploadedSize = job.uploadedSize;

  if (!videoPath) {
    // Sıkıştırma: seçim anında başlatılmışsa çoğu zaman hazırdır.
    let prepared;
    try {
      prepared = await prepareVideoForUpload(
        {
          uri: payload.video.uri,
          durationMs: payload.video.durationMs,
          width: payload.video.width,
          height: payload.video.height,
          size: payload.video.fileSize,
        },
        {
          maxLongSide: 1080,
          signal: controller.signal,
          onProgress: (ratio) => {
            const current = getJob(id);
            if (!current || !isInFlightStatus(current.status)) {
              return;
            }
            patch(id, { status: 'preparing' });
            updateProgress(
              current,
              ratio * 0.3,
              `Video hazırlanıyor • %${Math.round(ratio * 100)}`,
              totalBytes,
            );
          },
        },
      );
    } catch {
      prepared = null;
    }
    if (!prepared || controller.signal.aborted) {
      const decision = afterAbort(id);
      if (decision !== 'continue') {
        await finishStopped(id, decision, VIDEO_BUCKET);
        return;
      }
      patch(id, {
        status: 'failed',
        finishedAt: Date.now(),
        error: 'Video hazırlanamadı. Tekrar dene.',
      });
      return;
    }

    const key = job.sessionKey ?? videoUploadKey(job.ownerId, payload.video.fileName ?? 'video.mp4');
    if (!job.sessionKey) {
      patch(id, { sessionKey: key });
    }
    patch(id, { status: 'uploading' });
    const uploaded = await uploadLongVideo({
      uri: prepared.uri,
      contentType: prepared.compressed ? 'video/mp4' : (payload.video.mimeType ?? 'video/mp4'),
      key,
      fileSize: prepared.size ?? payload.video.fileSize,
      signal: controller.signal,
      onProgress: (progress) => {
        const current = getJob(id);
        if (!current || !isInFlightStatus(current.status)) {
          return;
        }
        updateProgress(
          current,
          0.3 + progress.ratio * 0.65,
          'Video yükleniyor',
          progress.totalBytes,
        );
      },
    });
    if (!uploaded.ok || controller.signal.aborted) {
      const decision = afterAbort(id);
      if (decision !== 'continue') {
        await finishStopped(id, decision, VIDEO_BUCKET);
        return;
      }
      patch(id, {
        status: 'failed',
        finishedAt: Date.now(),
        error: uploaded.ok
          ? 'Yükleme tamamlanamadı. Tekrar dene.'
          : uploaded.error.message,
      });
      return;
    }
    videoPath = uploaded.data.path;
    uploadedSize = uploaded.data.size;
    patch(id, {
      mediaPath: videoPath,
      uploadedSize,
      progress: { ...getJob(id)!.progress, ratio: 0.95 },
      payload: {
        ...payload,
        video: {
          ...payload.video,
          durationMs: prepared.durationMs ?? payload.video.durationMs,
          width: prepared.width ?? payload.video.width,
          height: prepared.height ?? payload.video.height,
        },
      },
    });
  }

  const latestPayload = getJob(id)!.payload as ShareVideoPayload;
  let coverPath = job.coverPath;
  if (latestPayload.cover && !coverPath) {
    patch(id, { status: 'processing' });
    const uploadedCover = await uploadMedia({
      bucket: VIDEO_BUCKET,
      folder: job.ownerId,
      uri: latestPayload.cover.uri,
      mime: latestPayload.cover.mime ?? 'image/jpeg',
      signal: controller.signal,
    });
    if (!uploadedCover.ok) {
      if (controller.signal.aborted || afterAbort(id) !== 'continue') {
        await finishStopped(id, afterAbort(id) === 'editing' ? 'editing' : 'cancelled', VIDEO_BUCKET);
        return;
      }
      // Kapak yüklenemezse video karesiz de yayınlanabilir; kritik değil.
      patch(id, { coverPath: null });
    } else {
      coverPath = uploadedCover.data.path;
      patch(id, { coverPath });
    }
  }

  await publishVideo(id, latestPayload, videoPath, coverPath, uploadedSize, controller);
}

async function publishVideo(
  id: string,
  payload: ShareVideoPayload,
  videoPath: string,
  coverPath: string | null,
  sizeBytes: number | null,
  controller: AbortController,
) {
  const job = getJob(id)!;
  patch(id, {
    status: 'publishing',
    progress: { ...job.progress, ratio: 1, label: 'Yayınlanıyor', etaMs: null },
  });
  const wasReached = job.publishReached;
  patch(id, { publishReached: true });

  if (wasReached) {
    const found = await findVideoByPath(videoPath);
    if (found) {
      finishPublished(id, { videoId: found });
      return;
    }
  }

  const created = await createVideo({
    title: payload.title,
    description: payload.description || null,
    videoPath,
    coverPath,
    durationMs: payload.video.durationMs,
    width: payload.video.width,
    height: payload.video.height,
    sizeBytes,
    visibility: payload.visibility,
    category: payload.category,
    tags: payload.tags,
  });

  if (controller.signal.aborted || afterAbort(id) !== 'continue') {
    await finishStopped(id, afterAbort(id) === 'editing' ? 'editing' : 'cancelled', VIDEO_BUCKET);
    return;
  }
  if (!created.ok) {
    const found = await findVideoByPath(videoPath);
    if (found) {
      finishPublished(id, { videoId: found });
      return;
    }
    patch(id, {
      status: 'failed',
      finishedAt: Date.now(),
      error: created.error.message || 'Video yayınlanamadı. Tekrar dene.',
    });
    return;
  }

  // Yorum kilidi `video_create` parametresi değildir; en iyi çaba uygulanır.
  if (payload.commentsLocked) {
    await updateVideo({ videoId: created.data.id, commentsLocked: true }).catch(() => undefined);
  }
  finishPublished(id, { videoId: created.data.id });
}

async function findVideoByPath(videoPath: string): Promise<string | null> {
  try {
    const mine = await listMyVideos({ limit: 10 });
    if (!mine.ok) {
      return null;
    }
    return mine.data.items.find((item) => item.video_path === videoPath)?.id ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Ortak sonlandırma
// ---------------------------------------------------------------------------

function finishPublished(id: string, result: { postId?: string; reelId?: string; videoId?: string }) {
  patch(id, {
    status: 'published',
    finishedAt: Date.now(),
    resultPostId: result.postId ?? null,
    resultReelId: result.reelId ?? null,
    resultVideoId: result.videoId ?? null,
    error: null,
    progress: { ...emptyProgress(), ratio: 1, label: 'Yayınlandı' },
  });
  haptics.success();
  useShareCenter.getState().showNotice('Paylaşımın başarıyla yayınlandı.', 'success');
}

/**
 * İptal/düzenleme sonrası: depoya yazılmış yarım nesneleri temizler.
 * Kullanıcının yerel dosyasına ve metnine dokunulmaz; taslak payload içinde
 * saklı kalır.
 */
async function finishStopped(id: string, outcome: 'cancelled' | 'editing', bucket: MediaBucket) {
  const job = getJob(id);
  if (!job) {
    return;
  }
  // Açık kalan multipart oturumu sunucuda da kapatılır.
  if (job.sessionKey) {
    await abortResumableUpload(job.sessionKey).catch(() => undefined);
  }
  const paths: string[] = [];
  for (const media of job.uploadedMedia ?? []) {
    if (media?.path) {
      paths.push(media.path);
    }
    if (media?.thumbnailPath) {
      paths.push(media.thumbnailPath);
    }
  }
  if (job.mediaPath) {
    paths.push(job.mediaPath);
  }
  if (job.coverPath) {
    paths.push(job.coverPath);
  }
  await removeMedia(bucket, paths).catch(() => undefined);
  patch(id, {
    status: outcome,
    finishedAt: Date.now(),
    uploadedMedia: null,
    mediaPath: null,
    coverPath: null,
    sessionKey: null,
    uploadedSize: null,
    publishReached: false,
    progress: emptyProgress(),
  });
  if (outcome === 'cancelled') {
    useShareCenter.getState().showNotice('Paylaşım iptal edildi. Taslağın korundu.', 'info');
  } else {
    useShareCenter.getState().showNotice('Paylaşım düzenleme için durduruldu.', 'info');
  }
}

// ---------------------------------------------------------------------------
// Dışa açık işlemler
// ---------------------------------------------------------------------------

export function enqueueShare(input: {
  ownerId: string;
  ownerUsername: string;
  payload: SharePayload;
  title: string;
  thumbnailUri: string | null;
}): ShareJob {
  const job: ShareJob = {
    id: newJobId(),
    ownerId: input.ownerId,
    ownerUsername: input.ownerUsername,
    status: 'queued',
    payload: input.payload,
    title: input.title,
    thumbnailUri: input.thumbnailUri,
    createdAt: Date.now(),
    startedAt: null,
    updatedAt: Date.now(),
    finishedAt: null,
    progress: emptyProgress(),
    error: null,
    attempts: 1,
    publishReached: false,
    uploadedMedia: null,
    mediaPath: null,
    coverPath: null,
    sessionKey: null,
    uploadedSize: null,
    resultPostId: null,
    resultReelId: null,
    resultVideoId: null,
  };
  useShareCenter.getState().upsertJob(job);
  pumpQueue();
  return job;
}

/**
 * İptal: kuyruktaki iş çıkarılır, süren yükleme native isteğiyle birlikte
 * kesilir ve depodaki yarım nesneler temizlenir. İçerik taslak olarak kalır.
 */
export function requestCancel(id: string) {
  const job = getJob(id);
  if (!job || !isActiveStatus(job.status)) {
    return;
  }
  patch(id, { status: 'cancelRequested' });
  if (controllers.has(id)) {
    controllers.get(id)!.abort();
  } else {
    // Kuyrukta bekleyen iş: koşucuya düşmeden sonlandır.
    void finishStopped(id, 'cancelled', bucketFor(job.payload));
  }
}

/**
 * Düzenle: yüklemeyi güvenle durdurur, işi 'editing' yapar ve düzenlenecek
 * payload'ı döner. Eski iş asla otomatik yayınlanmaz.
 */
export function requestEdit(id: string): SharePayload | null {
  const job = getJob(id);
  if (!job) {
    return null;
  }
  if (isActiveStatus(job.status)) {
    patch(id, { status: 'editing' });
    controllers.get(id)?.abort();
  } else {
    patch(id, { status: 'editing' });
    void finishStopped(id, 'editing', bucketFor(job.payload));
  }
  return job.payload;
}

/**
 * Tekrar dene: biten medya parçaları korunarak iş yeniden kuyruğa alınır.
 * Yalnızca başarısız işlerde geçerlidir; iptal edilen içerik "Düzenle" ile
 * yeni bir iş olarak paylaşılır.
 */
export function retryShare(id: string) {
  const job = getJob(id);
  if (!job || job.status !== 'failed') {
    return;
  }
  patch(id, {
    status: 'queued',
    error: null,
    finishedAt: null,
    attempts: job.attempts + 1,
    progress: emptyProgress(),
  });
  pumpQueue();
}

export function discardShare(id: string) {
  const job = getJob(id);
  if (job && isActiveStatus(job.status)) {
    // Süren işi silmeden önce gerçekten durdur.
    requestCancel(id);
    setTimeout(() => useShareCenter.getState().removeJob(id), 400);
    return;
  }
  useShareCenter.getState().removeJob(id);
}

/**
 * Uygulama açılışında çağrılır. Uygulama kapanırken yarım kalan işlerin
 * native yükleme görevleri artık yaşamıyor; bunlar "tekrar dene" ile
 * kaldığı yerden sürebilecek başarısız işler olarak işaretlenir. Yayın
 * aşamasında kesilenlerde mükerrer kontrolü tekrar denemede yapılır.
 */
export function recoverInterruptedShares() {
  const { jobs, patchJob } = useShareCenter.getState();
  for (const job of jobs) {
    // Kuyrukta bekleyen iş hiç başlamamıştı; güvenle yeniden çalıştırılır.
    if (
      job.status === 'queued' ||
      job.status === 'published' ||
      job.status === 'cancelled' ||
      job.status === 'editing'
    ) {
      continue;
    }
    if (job.status === 'cancelRequested') {
      patchJob(job.id, { status: 'cancelled', finishedAt: Date.now() });
      continue;
    }
    if (job.status === 'publishing') {
      patchJob(job.id, {
        status: 'failed',
        finishedAt: Date.now(),
        error: 'Uygulama kapatıldığı için yayın durumu doğrulanamadı. Tekrar dene — gönderi zaten oluştuysa yenisi açılmaz.',
      });
      continue;
    }
    if (isActiveStatus(job.status)) {
      patchJob(job.id, {
        status: 'failed',
        finishedAt: Date.now(),
        error: 'Uygulama kapatıldığı için yükleme kesildi. Tekrar denediğinde kaldığı yerden sürer.',
      });
    }
  }
  // Kuyrukta bekleyen işleri yeniden ateşle.
  pumpQueue();
}
