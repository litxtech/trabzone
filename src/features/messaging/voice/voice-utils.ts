import {
  isLocalMediaPath,
  type ChatMessage,
  type MessageMediaItem,
} from '../services/messaging-service';

const LOCAL_MEDIA_PREFIX = 'local:';

/** Sıralı otomatik oynatma için oynatılacak tek bir sesli mesaj. */
export type VoiceTarget = { id: string; uri: string };

/**
 * Mesajın sesli medya kaydı. Yeni mesajlarda `media` dizisi, eski/tekil
 * kayıtlarda `media_path` + `media_meta` kullanılır.
 */
export function voiceMediaItem(message: ChatMessage): MessageMediaItem | null {
  const fromList = message.media.find((item) => item.media_type === 'audio');
  if (fromList) {
    return fromList;
  }
  if (message.media.length === 0 && message.media_path) {
    const meta = (message.media_meta ?? {}) as { duration?: unknown };
    return {
      id: message.id,
      media_type: 'audio',
      storage_path: message.media_path,
      thumbnail_path: null,
      width: null,
      height: null,
      duration_ms: typeof meta.duration === 'number' ? meta.duration : null,
      sort_order: 0,
      local_uri: null,
    };
  }
  return null;
}

/**
 * Oynatılabilir adres: önce cihazdaki yerel dosya (gönderim sürerken veya
 * kendi kaydımız), sonra imzalanmış uzak adres.
 */
export function voiceSourceUri(
  message: ChatMessage,
  signed: Record<string, string> | undefined,
): string | null {
  const item = voiceMediaItem(message);
  if (!item) {
    return null;
  }
  if (item.local_uri) {
    return item.local_uri;
  }
  if (isLocalMediaPath(item.storage_path)) {
    return item.storage_path.slice(LOCAL_MEDIA_PREFIX.length) || null;
  }
  return signed?.[item.storage_path] ?? null;
}

export function voiceDurationMs(message: ChatMessage): number | null {
  const item = voiceMediaItem(message);
  if (item?.duration_ms) {
    return item.duration_ms;
  }
  const meta = (message.media_meta ?? {}) as { duration?: unknown };
  return typeof meta.duration === 'number' ? meta.duration : null;
}

export function isVoiceMessage(message: ChatMessage): boolean {
  return message.kind === 'audio' || message.media.some((item) => item.media_type === 'audio');
}

/** `m:ss` biçiminde süre. */
export function formatAudioDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}
