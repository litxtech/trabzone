import { uploadMedia, uploadVideoWithPoster, type UploadedMedia } from './media-service';

/**
 * Gönderi medyası yükleme: görseller ve videolar için ortak işçi havuzu.
 *
 * `compose/post.tsx` (tam editör) ve `SmartComposer` (akış içi kart) aynı
 * kuyruğu kullanır; video sıkıştırma `video-service` içinde URI bazlı
 * önbellekli olduğundan iki akış da aynı hazırlık işini tekrarlamaz.
 */
export type PostUploadAsset = {
  uri: string;
  mediaType: 'image' | 'video';
  mimeType: string | null;
  fileName: string | null;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
};

export type PostUploadProgress = {
  /** Tüm medyanın birleşik ilerlemesi (0-1). */
  ratio: number;
  /** Anlık aşama etiketi ("Video yükleniyor 2/4" gibi); yoksa null. */
  label: string | null;
};

/**
 * Varlıkları `posts` bucket'ına yükler. Başarısızlıkta `null` döner;
 * kullanıcıya gösterilecek mesaj `onError` ile iletilir (iptal sessizdir).
 */
export async function uploadPostAssets(options: {
  assets: PostUploadAsset[];
  userId: string;
  signal: AbortSignal;
  onProgress?: (progress: PostUploadProgress) => void;
  onError?: (message: string) => void;
  /**
   * Önceki denemede tamamlanmış yüklemeler (paylaşım merkezinin kaldığı
   * yerden devam özelliği). Dolu girdiler atlanır; medya sırası korunur.
   */
  resume?: (UploadedMedia | null)[];
  /** Her varlık yüklendiğinde çağrılır; merkezi takip kaldığı noktayı saklar. */
  onAssetUploaded?: (index: number, media: UploadedMedia) => void;
}): Promise<UploadedMedia[] | null> {
  const { assets, userId, signal, onProgress, onError, resume, onAssetUploaded } = options;
  const total = assets.length;
  if (total === 0) {
    return [];
  }
  if (signal.aborted) {
    return null;
  }

  const uploaded: (UploadedMedia | null)[] = new Array<UploadedMedia | null>(total).fill(null);
  const ratios = new Array<number>(total).fill(0);
  // Önceki denemede biten varlıklar doğrudan tamamlanmış sayılır.
  for (let index = 0; index < total; index += 1) {
    const done = resume?.[index];
    if (done) {
      uploaded[index] = done;
      ratios[index] = 1;
    }
  }
  let nextIndex = 0;
  let failed = false;
  let label: string | null = 'Medya hazırlanıyor';

  const emit = () => {
    const sum = ratios.reduce((acc, value) => acc + value, 0);
    onProgress?.({ ratio: Math.min(1, sum / total), label });
  };
  emit();

  const uploadOne = async (index: number): Promise<UploadedMedia | null> => {
    const asset = assets[index]!;
    const done = uploaded[index];
    if (done) {
      return done;
    }
    const slot = index + 1;
    const setRatio = (ratio: number) => {
      // Aynı medya için ilerleme geri gitmesin.
      ratios[index] = Math.min(1, Math.max(ratios[index] ?? 0, ratio));
      emit();
    };

    if (asset.mediaType === 'video') {
      const result = await uploadVideoWithPoster({
        bucket: 'posts',
        folder: userId,
        uri: asset.uri,
        mime: asset.mimeType,
        fileName: asset.fileName,
        durationMs: asset.durationMs,
        width: asset.width,
        height: asset.height,
        fileSize: asset.fileSize,
        signal,
        onProgress: (stage, ratio) => {
          if (signal.aborted) {
            return;
          }
          label =
            stage === 'preparing'
              ? `Video hazırlanıyor ${slot}/${total}`
              : `Video yükleniyor ${slot}/${total}`;
          setRatio(stage === 'preparing' ? ratio * 0.9 : 0.9 + ratio * 0.1);
        },
      });
      if (!result.ok) {
        // İptal bir hata değil: kullanıcı bilinçli olarak vazgeçti.
        if (result.error.code !== 'cancelled') {
          onError?.(result.error.message);
        }
        return null;
      }
      return result.data.video;
    }

    label = `Medya yükleniyor ${slot}/${total}`;
    const result = await uploadMedia({
      bucket: 'posts',
      folder: userId,
      uri: asset.uri,
      mime: asset.mimeType,
      fileName: asset.fileName,
      width: asset.width,
      height: asset.height,
      signal,
      onProgress: (_stage, ratio) => {
        if (!signal.aborted) {
          setRatio(ratio);
        }
      },
    });
    if (!result.ok) {
      if (result.error.code !== 'cancelled') {
        onError?.(result.error.message);
      }
      return null;
    }
    return result.data;
  };

  // Birden fazla fotoğrafı sırayla yüklemek, ağ ve kodlayıcı boşta
  // beklerken süreyi katlıyordu. Video varsa CPU'yu boğmamak için
  // eşzamanlılık düşük tutulur.
  const concurrency = Math.min(total, assets.some((asset) => asset.mediaType === 'video') ? 2 : 3);

  const worker = async () => {
    while (!failed && !signal.aborted) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= total) {
        return;
      }
      const result = await uploadOne(index);
      if (!result) {
        failed = true;
        return;
      }
      uploaded[index] = result;
      ratios[index] = 1;
      onAssetUploaded?.(index, result);
      emit();
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));

  if (failed || signal.aborted) {
    return null;
  }

  const results = uploaded.filter((item): item is UploadedMedia => item !== null);
  if (results.length !== total) {
    return null;
  }

  onProgress?.({ ratio: 1, label: null });
  return results;
}
