import { supabase } from '@/services/supabase/client';
import { appError } from '@/services/errors';
import { fail, ok, type Result } from '@/utils/result';

import type { PrayerSound } from '@/features/prayer/types';

/**
 * Admin "Ezan Sesleri" servisi: `admin_prayer_*` RPC'leri +
 * `prayer-audio` / `prayer-video` kovalarına doğrudan yükleme.
 * Tüm RPC'ler sunucuda `prayer.view` / `prayer.manage` yetkisi ister.
 */

export type PrayerAdminOverview = {
  settings: {
    api_method: number;
    default_sound_id: string | null;
    default_sound: { id: string; title: string } | null;
    max_upload_mb: number;
    max_duration_sec: number;
    allow_video_upload: boolean;
    notify_enabled: boolean;
    updated_at: string;
  };
  audio: {
    total: number;
    active: number;
    pending_rights: number;
    users_custom: number;
  };
  api: {
    cache_rows: number;
    cache_hits: number;
    errors_24h: number;
    requests_24h: number;
    last_fetch: string | null;
    last_error: string | null;
  };
  recent_log: {
    id: number;
    fn: string;
    ok: boolean;
    latency_ms: number | null;
    detail: string | null;
    created_at: string;
  }[];
};

export type PrayerAdminAudio = PrayerSound & {
  description: string | null;
  storage_path: string;
  source_kind: 'audio' | 'video';
  source_path: string | null;
  size_bytes: number | null;
  sort_order: number;
  is_active: boolean;
  rights_status: 'platform' | 'licensed' | 'pending' | 'restricted';
  license_note: string | null;
  created_at: string;
  updated_at: string;
  user_count: number;
};

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) {
    return fail(appError('network', error.message));
  }
  return ok(data as T);
}

export const fetchPrayerOverview = () => rpc<PrayerAdminOverview>('admin_prayer_overview');
export const fetchPrayerAudioList = () =>
  rpc<{ items: PrayerAdminAudio[] }>('admin_prayer_audio_list');

export type PrayerAudioSaveInput = {
  id?: string | null;
  title: string;
  description?: string | null;
  storage_path?: string;
  source_kind?: 'audio' | 'video';
  source_path?: string | null;
  duration_sec?: number | null;
  size_bytes?: number | null;
  mime?: string | null;
  sort_order?: number;
  is_active?: boolean;
  rights_status?: 'platform' | 'licensed' | 'pending' | 'restricted';
  license_note?: string | null;
  /** Paket içi bildirim sesi dosyası (res/raw / iOS bundle); boş = yalnızca uygulama içi. */
  bundled_file?: string | null;
};

export const savePrayerAudio = (input: PrayerAudioSaveInput) =>
  rpc<{ id: string }>('admin_prayer_audio_save', { p_payload: input });

export const deletePrayerAudio = (id: string, reason: string) =>
  rpc<{ ok: boolean; storage_path: string; source_path: string | null }>(
    'admin_prayer_audio_delete',
    { p_id: id, p_reason: reason },
  );

export const setDefaultPrayerAudio = (id: string, reason: string) =>
  rpc<{ ok: boolean; default_sound_id: string }>('admin_prayer_audio_set_default', {
    p_id: id,
    p_reason: reason,
  });

export type PrayerSettingsInput = {
  api_method?: number;
  max_upload_mb?: number;
  max_duration_sec?: number;
  allow_video_upload?: boolean;
  notify_enabled?: boolean;
};

export const setPrayerSettings = (input: PrayerSettingsInput, reason: string) =>
  rpc<{ ok: boolean }>('admin_prayer_settings_set', {
    p_payload: input,
    p_reason: reason,
  });

// ---------------------------------------------------------------------------
// Depolama
// ---------------------------------------------------------------------------

const AUDIO_EXT_MIME: Record<string, string> = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
};

const VIDEO_EXT_MIME: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
};

export function audioMimeForExt(ext: string): string {
  return AUDIO_EXT_MIME[ext.toLowerCase()] ?? 'application/octet-stream';
}

export function videoMimeForExt(ext: string): string {
  return VIDEO_EXT_MIME[ext.toLowerCase()] ?? 'application/octet-stream';
}

/** `prayer-audio` kovasına `lib/<uuid>.<ext>` yoluyla yükler. */
export async function uploadPrayerAudio(
  blob: Blob,
  ext: string,
): Promise<Result<{ path: string }>> {
  const id = crypto.randomUUID();
  const path = `lib/${id}.${ext.toLowerCase()}`;
  const { error } = await supabase.storage
    .from('prayer-audio')
    .upload(path, blob, { contentType: audioMimeForExt(ext), upsert: false });
  if (error) {
    return fail(appError('network', error.message));
  }
  return ok({ path });
}

/** `prayer-video` kovasına `orig/<uuid>.<ext>` yoluyla yükler (arşiv). */
export async function uploadPrayerVideoArchive(
  file: File | Blob,
  ext: string,
): Promise<Result<{ path: string }>> {
  const id = crypto.randomUUID();
  const path = `orig/${id}.${ext.toLowerCase()}`;
  const { error } = await supabase.storage
    .from('prayer-video')
    .upload(path, file, { contentType: videoMimeForExt(ext), upsert: false });
  if (error) {
    return fail(appError('network', error.message));
  }
  return ok({ path });
}

/** Sesin public oynatma adresi (önizleme için). */
export function prayerAudioPublicUrl(path: string): string {
  return supabase.storage.from('prayer-audio').getPublicUrl(path).data.publicUrl;
}

/** Arşiv videosu için 1 saatlik imzalı URL (gizli kova). */
export async function prayerVideoSignedUrl(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from('prayer-video')
    .createSignedUrl(path, 3600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

// ---------------------------------------------------------------------------
// Medya doğrulama + video→ses çıkarımı (yalnızca web)
// ---------------------------------------------------------------------------

export type MediaKind = 'audio' | 'video' | 'ambiguous' | 'unknown';

const AUDIO_EXTS = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv']);

export function extOfName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * Gerçek türü sihirli baytlardan okur; uzantıya güvenilmez.
 * - `ftyp` (4. bayt): MP4/MOV/M4V/M4A ailesi — marka ile video/ses ayrılır.
 * - EBML (0x1A45DFA3): WebM/MKV.
 * - OggS / fLaC / RIFF+WAVE / ID3 / 0xFFFx ADTS: ses.
 */
export async function sniffMediaKind(file: File | Blob): Promise<MediaKind> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const tag = (s: string) => {
    for (let i = 0; i < s.length; i++) if (head[i] !== s.charCodeAt(i)) return false;
    return true;
  };
  const ascii = (from: number, to: number) =>
    String.fromCharCode(...head.slice(from, to));

  if (head.length >= 12 && ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    // Net video markaları:
    if (brand === 'qt  ' || brand === 'M4V ' || brand === 'avc1' || brand === 'MSNV') {
      return 'video';
    }
    // Net ses markaları (m4a/m4b ailesi):
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'mp4a') {
      return 'audio';
    }
    // isom/mp42/iso2 gibi genel MP4 markaları: ses de video da olabilir —
    // yükleme akışı decodeAudioData ile doğrular.
    return 'ambiguous';
  }
  // EBML imzası: 1A 45 DF A3
  const b0 = head[0];
  const b1 = head[1];
  const b2 = head[2];
  const b3 = head[3];
  if (b0 === 0x1a && b1 === 0x45 && b2 === 0xdf && b3 === 0xa3) {
    return 'video';
  }
  if (tag('OggS') || tag('fLaC') || tag('RIFF')) return 'audio';
  if (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) return 'audio'; // ID3
  if (b0 === 0xff && b1 !== undefined && (b1 & 0xe0) === 0xe0) return 'audio'; // ADTS/MP3 frame
  return 'unknown';
}

export function expectedKindForName(name: string): MediaKind {
  const ext = extOfName(name);
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return 'unknown';
}

function encodeWav(buffer: AudioBuffer, sampleRate: number): Blob {
  const data = buffer.getChannelData(0);
  // Ses seviyesi dengeleme: tepe genliği -1 dBFS'e (≈0.89) normalize et;
  // zaten yeterince yüksekse dokunma, aşırı kısık kayıtları yükselt.
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const v = Math.abs(data[i] ?? 0);
    if (v > peak) peak = v;
  }
  const gain = peak > 0.0001 ? Math.min(0.89 / peak, 8) : 1;
  const pcm = new Int16Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const s = Math.max(-1, Math.min(1, (data[i] ?? 0) * gain));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  return new Blob([header, pcm.buffer as ArrayBuffer], { type: 'audio/wav' });
}

/**
 * Video dosyasının ses akışını çıkarır: decodeAudioData ile çözüp
 * 22.05 kHz mono WAV'a indirger. Ses akışı yoksa hata fırlatır.
 * Yalnızca web'de çalışır (OfflineAudioContext gerekir).
 */
export async function extractAudioFromVideo(
  file: File,
): Promise<Result<{ wav: Blob; durationSec: number }>> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    // decodeAudioData ArrayBuffer'ı detach edebilir; kopya üzerinde çalış.
    const probe = new OfflineAudioContext(1, 1, 22050);
    const decoded = await probe.decodeAudioData(arrayBuffer.slice(0));
    if (!decoded || decoded.duration <= 0) {
      return fail(appError('network', 'Videoda ses akışı bulunamadı.'));
    }
    const durationSec = decoded.duration;
    const targetRate = 22050;
    const frames = Math.max(1, Math.ceil(durationSec * targetRate));
    const offline = new OfflineAudioContext(1, frames, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return ok({ wav: encodeWav(rendered, targetRate), durationSec });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return fail(
      appError(
        'network',
        message.includes('decode') || message.includes('Decod')
          ? 'Bu video biçimi tarayıcınızda çözülemedi. MP3/M4A gibi ses dosyası yükleyin.'
          : 'Videodan ses çıkarılamadı. Dosyada ses akışı olmayabilir.',
      ),
    );
  }
}

/** Dosya boyutunu insan okunur metne çevirir. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
