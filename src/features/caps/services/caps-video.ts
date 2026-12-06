/**
 * Video caps üretimi: seçilen 3 sn'lik bölüm + boyutsal kırp + üst/alt yazı
 * katmanı (CapsSvg overlayOnly → şeffaf PNG) ffmpeg `overlay` filtresiyle
 * videoya yakılır; çıktı uzun kenarı 420px'e ölçeklenir (düşük bant,
 * hızlı yükleme — caps gönderimi küçük görüntülenir).
 *
 * ffmpeg-kit derlemede yoksa (eski native build / web) `null` döner —
 * çağıran kullanıcıya anlaşılır hata gösterir.
 */
import { Platform } from 'react-native';

import { appError } from '@/services/errors';
import { fail, ok, type Result } from '@/utils/result';

type FFmpegKitModule = typeof import('ffmpeg-kit-react-native');
let ffmpegPromise: Promise<FFmpegKitModule | null> | null = null;

/**
 * ffmpeg-kit'i tembel ve güvenli biçimde yükler.
 *
 * Senkron `require` bilinçli: `import('react-native')` Metro'nun
 * async-require'ını tetikler ve react-native index'indeki TÜM getter'ları
 * (iOS'a özel PushNotificationIOS dahil) değerlendirir — native modülü
 * kaldırılmış export `NativeEventEmitter(null)` ile süreci öldürür.
 * `import('ffmpeg-kit-react-native')` ise ayrı split-bundle üretir; parça
 * yüklenemezse hata ErrorUtils'e fatal düşer, `.catch` yakalayamaz
 * (bkz. video-service.ts'deki aynı desen).
 */
function loadFFmpegKit(): Promise<FFmpegKitModule | null> {
  if (Platform.OS === 'web') {
    return Promise.resolve(null);
  }
  if (!ffmpegPromise) {
    ffmpegPromise = Promise.resolve().then(() => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- split bundle fatal hatasini onlemek icin bilincli
        return require('ffmpeg-kit-react-native') as FFmpegKitModule;
      } catch {
        if (__DEV__) {
          console.warn(
            '[caps-video] ffmpeg-kit yuklenemedi; dev client derlemesi bu modulu icermiyor olabilir.',
          );
        }
        return null;
      }
    });
  }
  return ffmpegPromise;
}

export type CapsVideoRenderInput = {
  /** Kaynak video dosyası (file:// veya düz yol). */
  videoUri: string;
  /** Seçilen pencerenin başlangıcı (ms). */
  startMs: number;
  /** Pencere uzunluğu (ms). */
  durationMs: number;
  /** Kaynak video üzerindeki kırpma dikdörtgeni (piksel). null → tam kare. */
  crop: { x: number; y: number; width: number; height: number } | null;
  /** Çıktı boyutları (uzun kenar ≤ 420, çift sayı). */
  outWidth: number;
  outHeight: number;
  /** Şeffaf metin-katman PNG'si (outWidth×outHeight). null → yazısız. */
  overlayUri: string | null;
};

/** Çıktı uzun kenarı 420px olacak şekilde çift-sayı boyut üretir. */
export function capsVideoOutputSize(
  cropW: number,
  cropH: number,
): { width: number; height: number } {
  const long = Math.max(cropW, cropH);
  const scale = long > 420 ? 420 / long : 1;
  const even = (v: number) => Math.max(2, 2 * Math.round((v * scale) / 2));
  return { width: even(cropW), height: even(cropH) };
}

/**
 * Videoyu kırp+ölçekle+metni yak → 420p mp4. Başarısızlıkta `null` döner
 * (kodek yokluğu, ffmpeg-kit eksikliği, bozuk girdi).
 */
export async function renderCapsVideo(
  input: CapsVideoRenderInput,
): Promise<Result<{ uri: string }>> {
  const ffmpeg = await loadFFmpegKit();
  const FileSystem = await import('expo-file-system/legacy');
  const directory = FileSystem.cacheDirectory;
  if (!ffmpeg || !directory) {
    return fail(appError('unknown', 'Bu cihazda video işleme desteklenmiyor.'));
  }

  const strip = (uri: string) => uri.replace(/^file:\/\//, '');
  const output = `${directory}caps-vid-${Date.now()}.mp4`;
  const start = Math.max(0, input.startMs) / 1000;
  const dur = Math.max(0.3, input.durationMs / 1000);

  const cropFilter = input.crop
    ? `crop=${Math.round(input.crop.width)}:${Math.round(input.crop.height)}:` +
      `${Math.round(input.crop.x)}:${Math.round(input.crop.y)},`
    : '';
  const vf = `[0:v]${cropFilter}scale=${input.outWidth}:${input.outHeight},setsar=1[v]` +
    (input.overlayUri ? ';[v][1:v]overlay=0:0[vout]' : '');
  const vout = input.overlayUri ? '[vout]' : '[v]';

  const args = [
    '-y',
    '-ss',
    start.toFixed(3),
    '-t',
    dur.toFixed(3),
    '-i',
    strip(input.videoUri),
    ...(input.overlayUri ? ['-i', strip(input.overlayUri)] : []),
    '-filter_complex',
    vf,
    '-map',
    vout,
    // Caps kesinlikle sessizdir — ses izi hiç yazılmaz.
    '-an',
    '-c:v',
    'mpeg4',
    '-q:v',
    '3',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    output,
  ];

  try {
    const session = await ffmpeg.FFmpegKit.executeWithArguments(args);
    const returnCode = await session.getReturnCode();
    if (!returnCode || !returnCode.isValueSuccess()) {
      const tail = await session.getOutput().catch(() => '');
      console.warn('[caps-video] ffmpeg başarısız', {
        code: returnCode?.getValue?.() ?? null,
        tail: typeof tail === 'string' ? tail.slice(-400) : '',
      });
      return fail(appError('unknown', 'Video caps oluşturulamadı. Farklı bir video dene.'));
    }
    const info = await FileSystem.getInfoAsync(output);
    if (!info.exists) {
      return fail(appError('unknown', 'Video caps oluşturulamadı.'));
    }
    return ok({ uri: output });
  } catch {
    return fail(appError('unknown', 'Video caps oluşturulamadı.'));
  }
}
