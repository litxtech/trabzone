import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { Platform } from 'react-native';

import { uploadMedia } from '@/features/media/media-service';
import { appError } from '@/services/errors';
import { fail, type Result } from '@/utils/result';
import type { UploadedMedia } from '@/features/media/media-service';

/**
 * SVG'den üretilen PNG base64'ünü cihazda JPEG'e çevirip `caps` bucket'ına
 * yükler. PNG ham halde ~1-2 MB; JPEG q84 çıktı ~150-300 KB — WhatsApp
 * paylaşımıyla aynı bant/maliyet dengesi. Tek encode: uploadMedia'ya
 * sıkıştırma kapatılarak verilir (çift kodlama kaliteyi ve zamanı harcardı).
 */
export async function uploadCapsPng(options: {
  base64: string;
  userId: string;
  signal?: AbortSignal;
  onProgress?: (ratio: number) => void;
}): Promise<Result<UploadedMedia>> {
  const [FileSystem] = await Promise.all([import('expo-file-system/legacy')]);
  const directory = FileSystem.cacheDirectory;
  if (!directory) {
    return fail(appError('unknown', 'Geçici klasör kullanılamıyor.'));
  }
  const pngTarget = `${directory}caps-${Date.now()}.png`;
  try {
    await FileSystem.writeAsStringAsync(pngTarget, options.base64, {
      encoding: FileSystem.EncodingType.Base64,
    });
  } catch {
    return fail(appError('unknown', 'Caps görseli hazırlanamadı.'));
  }

  // PNG → JPEG tek geçiş. Caps tuvali tam kare opak görüntü; şeffaflık
  // kaygısı yok. Çeviri başarısızsa PNG'yi ham yükleriz (görsel kaybolmasın).
  let uploadUri = pngTarget;
  let uploadMime = 'image/png';
  let jpgUri: string | null = null;
  try {
    const rendered = await ImageManipulator.manipulate(pngTarget).renderAsync();
    const saved = await rendered.saveAsync({ compress: 0.84, format: SaveFormat.JPEG });
    uploadUri = saved.uri;
    uploadMime = 'image/jpeg';
    jpgUri = saved.uri;
  } catch {
    // noop — PNG yedeğiyle devam
  }

  const uploaded = await uploadMedia({
    bucket: 'caps',
    folder: options.userId,
    uri: uploadUri,
    mime: uploadMime,
    fileName: uploadMime === 'image/jpeg' ? 'caps.jpg' : 'caps.png',
    compressImages: false,
    signal: options.signal,
    onProgress: (_stage, ratio) => options.onProgress?.(ratio),
  });

  // Geçici dosyalar en iyi çabayla temizlenir.
  void FileSystem.deleteAsync(pngTarget, { idempotent: true }).catch(() => undefined);
  if (jpgUri) {
    void FileSystem.deleteAsync(jpgUri, { idempotent: true }).catch(() => undefined);
  }
  return uploaded;
}

export type CapsImageExportOutcome = 'shared' | 'saved' | 'downloaded' | 'dismissed' | 'failed';

/**
 * SVG base64 PNG'sini geçici JPEG dosyasına çevirir — yayınlamadan kaydet /
 * paylaş akışları bunu kullanır. Başarısızsa null; dosya çağrının sonunda
 * caller tarafından temizlenmez (cache klasörü, OS süpürür).
 */
export async function exportCapsJpegFile(base64: string): Promise<string | null> {
  const FileSystem = await import('expo-file-system/legacy');
  const directory = FileSystem.cacheDirectory;
  if (!directory) {
    return null;
  }
  const pngTarget = `${directory}caps-export-${Date.now()}.png`;
  try {
    await FileSystem.writeAsStringAsync(pngTarget, base64, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const rendered = await ImageManipulator.manipulate(pngTarget).renderAsync();
    const saved = await rendered.saveAsync({ compress: 0.84, format: SaveFormat.JPEG });
    void FileSystem.deleteAsync(pngTarget, { idempotent: true }).catch(() => undefined);
    return saved.uri;
  } catch {
    void FileSystem.deleteAsync(pngTarget, { idempotent: true }).catch(() => undefined);
    return null;
  }
}

/** Yerel caps JPEG dosyasını işletim sisteminin paylaşım ekranına verir. */
export async function shareCapsFile(uri: string): Promise<CapsImageExportOutcome> {
  try {
    const Sharing = await import('expo-sharing');
    if (!(await Sharing.isAvailableAsync())) {
      return 'failed';
    }
    await Sharing.shareAsync(uri, {
      mimeType: 'image/jpeg',
      dialogTitle: 'Caps’i paylaş',
      UTI: 'public.jpeg',
    });
    return 'shared';
  } catch {
    return 'failed';
  }
}

/** Yerel caps JPEG dosyasını galeriye kaydeder. */
export async function saveCapsFile(uri: string): Promise<CapsImageExportOutcome> {
  try {
    const MediaLibrary = await import('expo-media-library');
    const permission = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
    if (!permission.granted) {
      return 'failed';
    }
    await MediaLibrary.Asset.create(uri);
    return 'saved';
  } catch {
    return 'failed';
  }
}

function webDownload(url: string, fileName: string) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.target = '_blank';
  anchor.click();
}

/** Yayınlanan caps PNG'sini geçici dosyaya indirir (native). */
async function downloadToTemp(url: string): Promise<string | null> {
  const FileSystem = await import('expo-file-system/legacy');
  const directory = FileSystem.cacheDirectory;
  if (!directory) {
    return null;
  }
  const target = `${directory}caps-share-${Date.now()}.png`;
  try {
    const result = await FileSystem.downloadAsync(url, target);
    return result.uri;
  } catch {
    return null;
  }
}

/** Caps görselini işletim sisteminin paylaşım ekranına verir (dosya olarak). */
export async function shareCapsImage(imageUrl: string): Promise<CapsImageExportOutcome> {
  const fileName = `trabzone-caps-${Date.now()}.png`;
  if (Platform.OS === 'web') {
    webDownload(imageUrl, fileName);
    return 'downloaded';
  }
  try {
    const target = await downloadToTemp(imageUrl);
    if (!target) {
      return 'failed';
    }
    const Sharing = await import('expo-sharing');
    if (!(await Sharing.isAvailableAsync())) {
      return 'failed';
    }
    await Sharing.shareAsync(target, {
      mimeType: 'image/png',
      dialogTitle: 'Caps’i paylaş',
      UTI: 'public.png',
    });
    return 'shared';
  } catch {
    return 'failed';
  }
}

/** Caps görselini galeriye kaydeder. */
export async function saveCapsImage(imageUrl: string): Promise<CapsImageExportOutcome> {
  const fileName = `trabzone-caps-${Date.now()}.png`;
  if (Platform.OS === 'web') {
    webDownload(imageUrl, fileName);
    return 'downloaded';
  }
  try {
    const target = await downloadToTemp(imageUrl);
    if (!target) {
      return 'failed';
    }
    const MediaLibrary = await import('expo-media-library');
    const permission = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
    if (!permission.granted) {
      return 'failed';
    }
    await MediaLibrary.Asset.create(target);
    return 'saved';
  } catch {
    return 'failed';
  }
}
