import { loadLegacyFileSystem, localFileSize, releaseTempFile } from '@/features/media/local-file';
import { loadFFmpegKit } from '@/features/media/video-service';

import { resamplePeaks, type VoicePostTake } from './recorder';

export async function trimVoiceTake(source: VoicePostTake, startMs: number, endMs: number): Promise<VoicePostTake> {
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
    startMs < 0 || endMs > source.durationMs || endMs - startMs < 250) {
    throw new Error('En az 0,25 saniyelik geçerli bir aralık seç.');
  }
  const [kit, fs] = await Promise.all([loadFFmpegKit(), loadLegacyFileSystem()]);
  if (!kit || !fs?.cacheDirectory) {
    throw new Error('Bu sürümde ses kırpma kullanılamıyor.');
  }
  const uri = `${fs.cacheDirectory}voice-cut-${Date.now()}.m4a`;
  const path = (value: string) => decodeURIComponent(value.replace(/^file:\/\//, ''));
  try {
    const session = await kit.FFmpegKit.executeWithArguments([
      '-ss', (startMs / 1000).toFixed(3), '-i', path(source.uri),
      '-t', ((endMs - startMs) / 1000).toFixed(3), '-vn', '-c:a', 'aac',
      '-ac', '1', '-b:a', '64k', '-movflags', '+faststart', path(uri),
    ]);
    const size = await localFileSize(uri);
    if (!(await session.getReturnCode())?.isValueSuccess() || !size) {
      throw new Error('Kırpma tamamlanamadı. Orijinal kaydın korunuyor.');
    }
    const count = source.peaks.length;
    const peaks = source.peaks.slice(
      Math.floor(count * startMs / source.durationMs), Math.ceil(count * endMs / source.durationMs),
    );
    return { uri, size, durationMs: endMs - startMs, mime: 'audio/mp4', peaks: resamplePeaks(peaks) };
  } catch (error) {
    await releaseTempFile(uri);
    throw error;
  }
}
