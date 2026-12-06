import AsyncStorage from '@react-native-async-storage/async-storage';

import { localFileSize } from '@/features/media/local-file';
import {
  abortMultipartUpload,
  completeMultipartUpload,
  initMultipartUpload,
  listUploadedParts,
  MULTIPART_PARALLEL,
  MULTIPART_PART_BYTES,
  MULTIPART_THRESHOLD_BYTES,
  openChunkSource,
  readChunk,
  uploadMultipartPart,
  withRetry,
} from '@/features/media/multipart';
import { r2PublicUrl, uploadToR2 } from '@/features/media/r2-service';
import { appError } from '@/services/errors';
import { fail, ok, type Result } from '@/utils/result';

import { VIDEO_BUCKET } from '../constants';

/**
 * Uzun video için S3 multipart yükleyici.
 *
 * Tek parça PUT'a göre farkları:
 * - Dosya 8 MB'lık parçalara bölünür; parçalar paralel gider.
 * - Her parça bağımsız yeniden denenir; bağlantı kopunca yalnızca eksik
 *   parçalar tekrar gönderilir (resumable).
 * - Oturum AsyncStorage'a yazılır: uygulama kapanıp açılsa bile aynı
 *   uploadId ile kaldığı yerden devam eder.
 * - 16 MB altındaki dosyalar mevcut tek PUT yolunu kullanır — multipart
 *   küçük dosyada yalnızca ek gecikmedir.
 */

const PART_SIZE = MULTIPART_PART_BYTES;
const MULTIPART_THRESHOLD = MULTIPART_THRESHOLD_BYTES;
const PART_RETRIES = 3;
const SESSION_PREFIX = 'lv-upload:';

type UploadSession = {
  key: string;
  uploadId: string;
  totalSize: number;
  /** partNumber → etag */
  parts: Record<number, string>;
  updatedAt: number;
};

export type VideoUploadProgress = {
  /** 0..1 arası toplam ilerleme. */
  ratio: number;
  sentBytes: number;
  totalBytes: number;
  /** Bayt/saniye; ilk parça bitmeden null. */
  bytesPerSecond: number | null;
};

export type VideoUploadResult = {
  path: string;
  publicUrl: string;
  size: number;
};

const cancelledError = () => appError('cancelled');
const networkError = () =>
  appError('network', 'Video yüklenemedi. Bağlantını kontrol edip tekrar dene.');

async function sessionFor(key: string): Promise<UploadSession | null> {
  try {
    const raw = await AsyncStorage.getItem(`${SESSION_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as UploadSession) : null;
  } catch {
    return null;
  }
}

async function saveSession(session: UploadSession): Promise<void> {
  try {
    await AsyncStorage.setItem(`${SESSION_PREFIX}${session.key}`, JSON.stringify(session));
  } catch {
    // Oturum saklanamazsa yükleme yine çalışır; sadece yeniden başlatılamaz.
  }
}

async function clearSession(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(`${SESSION_PREFIX}${key}`);
  } catch {
    // en iyi çaba
  }
}

export function videoUploadKey(ownerId: string, fileName: string): string {
  const safe = fileName.replace(/[^A-Za-z0-9._-]/g, '-').slice(-80) || 'video.mp4';
  return `${VIDEO_BUCKET}/${ownerId}/r2/${Date.now()}-${safe}`;
}

export async function hasResumableUpload(key: string): Promise<boolean> {
  return (await sessionFor(key)) !== null;
}

/**
 * Yarım kalan multipart oturumunu sunucuda da kapatır ve yerel kaydını siler.
 * Paylaşım merkezinin "İptal Et" akışı bunu çağırır; böylece R2'de açık
 * kalan upload oturumu parçaları kontrolsüz birikmez.
 */
export async function abortResumableUpload(key: string): Promise<void> {
  const session = await sessionFor(key);
  if (!session) {
    return;
  }
  await abortMultipartUpload(key, session.uploadId);
  await clearSession(key);
}

/**
 * Videoyu R2'ye yükler. Büyük dosyalarda multipart + resume; küçüklerde
 * mevcut tek PUT yolu. `input.key` verilirse önceki oturumla devam edilir.
 */
export async function uploadLongVideo(input: {
  uri: string;
  contentType: string;
  key: string;
  fileSize?: number | null;
  onProgress?: (progress: VideoUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<Result<VideoUploadResult>> {
  const size = input.fileSize ?? (await localFileSize(input.uri));
  if (!size || size <= 0) {
    return fail(appError('invalid_input', 'Video dosyası okunamadı.'));
  }
  if (input.signal?.aborted) {
    return fail(cancelledError());
  }

  // Küçük dosyada tek PUT daha hızlı ve ucuzdur.
  if (size < MULTIPART_THRESHOLD) {
    const uploaded = await uploadToR2({
      bucket: VIDEO_BUCKET,
      path: input.key.split('/').slice(1).join('/'),
      uri: input.uri,
      contentType: input.contentType,
      onProgress: (ratio) =>
        input.onProgress?.({
          ratio,
          sentBytes: Math.round(size * ratio),
          totalBytes: size,
          bytesPerSecond: null,
        }),
      signal: input.signal,
    });
    if (!uploaded.ok) {
      return fail(uploaded.error);
    }
    return ok({ path: uploaded.data.path, publicUrl: uploaded.data.publicUrl, size });
  }

  // 1) Oturumu aç veya devam ettir.
  let session = await sessionFor(input.key);
  if (session && session.totalSize !== size) {
    // Aynı anahtarla farklı dosya gelmez; kirli oturumu temizle.
    await abortMultipartUpload(input.key, session.uploadId);
    await clearSession(input.key);
    session = null;
  }
  if (!session) {
    const uploadId = await initMultipartUpload(input.key, input.contentType);
    if (!uploadId) {
      return fail(networkError());
    }
    session = { key: input.key, uploadId, totalSize: size, parts: {}, updatedAt: Date.now() };
    await saveSession(session);
  } else {
    // Sunucuda hâlâ geçerli mi? İptal edilmiş oturumlar sıfırdan açılır.
    const serverParts = await listUploadedParts(input.key, session.uploadId);
    if (serverParts === null) {
      const uploadId = await initMultipartUpload(input.key, input.contentType);
      if (!uploadId) {
        return fail(networkError());
      }
      session = { key: input.key, uploadId, totalSize: size, parts: {}, updatedAt: Date.now() };
      await saveSession(session);
    } else {
      session.parts = serverParts;
    }
  }

  // Parça dilimleme kaynağı: native'de FS, web'de tek sefer çözülen blob.
  const { fs: chunkFs, webBlob } = await openChunkSource(input.uri);

  // 2) Parçaları sıraya koy: eksik olanlar yüklenir, duranlar atlanır.
  const partCount = Math.ceil(size / PART_SIZE);
  const pending: number[] = [];
  for (let n = 1; n <= partCount; n += 1) {
    if (!session.parts[n]) {
      pending.push(n);
    }
  }

  const sentStart = Object.keys(session.parts).length * PART_SIZE;
  let sentBytes = Math.min(sentStart, size);
  const startedAt = Date.now();
  const report = () => {
    const elapsed = (Date.now() - startedAt) / 1000;
    input.onProgress?.({
      ratio: Math.min(1, sentBytes / size),
      sentBytes,
      totalBytes: size,
      bytesPerSecond: elapsed > 0.5 ? (sentBytes - sentStart) / elapsed : null,
    });
  };
  report();

  let failed = false;
  let cursor = 0;
  const worker = async () => {
    while (!failed && !input.signal?.aborted) {
      const partNumber = pending[cursor];
      cursor += 1;
      if (partNumber === undefined) {
        return;
      }
      const offset = (partNumber - 1) * PART_SIZE;
      const length = Math.min(PART_SIZE, size - offset);
      let bytes: Uint8Array;
      try {
        bytes = await readChunk(input.uri, offset, length, chunkFs, webBlob);
      } catch {
        failed = true;
        return;
      }
      const etag = await withRetry(PART_RETRIES, () =>
        uploadMultipartPart({
          key: input.key,
          uploadId: session!.uploadId,
          partNumber,
          bytes,
          signal: input.signal,
        }),
      );
      if (!etag) {
        failed = true;
        return;
      }
      session!.parts[partNumber] = etag;
      session!.updatedAt = Date.now();
      sentBytes += length;
      report();
      // Her parça sonrası oturumu sakla: çökmede en fazla bir parça kaybolur.
      await saveSession(session!);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(MULTIPART_PARALLEL, pending.length || 1) }, () => worker()),
  );

  if (input.signal?.aborted) {
    return fail(cancelledError());
  }
  if (failed) {
    // Oturum saklı kalır: kullanıcı "tekrar dene" dediğinde yalnızca eksik
    // parçalar gider.
    return fail(networkError());
  }

  // 3) Multipart'ı tamamla.
  const done = await completeMultipartUpload(input.key, session.uploadId, session.parts);
  if (!done) {
    return fail(networkError());
  }
  await clearSession(input.key);

  return ok({
    path: input.key.split('/').slice(1).join('/'),
    publicUrl: r2PublicUrl(VIDEO_BUCKET, input.key.split('/').slice(1).join('/')) ?? '',
    size,
  });
}
