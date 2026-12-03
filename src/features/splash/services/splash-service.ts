import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import { loadLegacyFileSystem } from '@/features/media/local-file';
import { r2PublicUrl } from '@/features/media/r2-service';

import type { SplashCacheEntry, SplashContent, SplashContentRow } from '../types';

const CACHE_KEY = 'splash.active.v1';
const CACHE_DIR = 'splash';

/** R2 public adresi; R2 kapalıysa null döner (içerik gösterilmez). */
export function splashMediaUrl(path: string | null | undefined): string | null {
  if (!path) {
    return null;
  }
  return r2PublicUrl('splash-media', path);
}

/**
 * Aktif açılış içeriğini getirir.
 * `reachable=false` ağ/istek hatası demektir (önbellek kullanılmalı);
 * `reachable=true` + `content=null` ise gerçekten yayında içerik yoktur.
 */
export async function fetchActiveSplash(): Promise<{
  reachable: boolean;
  content: SplashContent | null;
}> {
  try {
    const { data, error } = await supabase.rpc('splash_active' as never);
    if (error) {
      return { reachable: false, content: null };
    }
    return { reachable: true, content: (data as SplashContent | null) ?? null };
  } catch {
    return { reachable: false, content: null };
  }
}

// ---------------------------------------------------------------------------
// Yerel önbellek: son doğrulanan içerik + indirilmiş medya dosyası.
// ---------------------------------------------------------------------------

export async function readSplashCache(): Promise<SplashCacheEntry | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) {
      return null;
    }
    const entry = JSON.parse(raw) as SplashCacheEntry;
    if (!entry?.content?.id || !entry.remoteUrl) {
      return null;
    }
    // Dosya silinmiş olabilir (işletim sistemi temizliği); o durumda uzak
    // adresten yeniden oynatılır, önbellek bir sonraki açılışta tazelenir.
    if (entry.localUri && Platform.OS !== 'web') {
      const fs = await loadLegacyFileSystem();
      if (fs) {
        const info = await fs.getInfoAsync(entry.localUri);
        if (!info.exists) {
          entry.localUri = null;
        }
      }
    }
    return entry;
  } catch {
    return null;
  }
}

function cacheFileName(content: SplashContent): string {
  const ext = content.storage_path.split('.').pop()?.toLowerCase() ?? 'bin';
  return `${content.id}-v${content.version}.${ext}`;
}

/**
 * Medya dosyasını uygulama önbellek dizinine indirir. Zaten aynı adla inmişse
 * tekrar indirmez. İndirme başarısızsa null döner; çağıran uzak adresi kullanır.
 */
export async function downloadSplashMedia(content: SplashContent): Promise<string | null> {
  if (Platform.OS === 'web') {
    return null;
  }
  const remoteUrl = splashMediaUrl(content.storage_path);
  if (!remoteUrl) {
    return null;
  }
  const fs = await loadLegacyFileSystem();
  if (!fs) {
    return null;
  }
  try {
    const dir = `${fs.cacheDirectory}${CACHE_DIR}`;
    const info = await fs.getInfoAsync(dir);
    if (!info.exists) {
      await fs.makeDirectoryAsync(dir, { intermediates: true });
    }
    const target = `${dir}/${cacheFileName(content)}`;
    const existing = await fs.getInfoAsync(target);
    if (existing.exists) {
      return target;
    }
    const result = await fs.downloadAsync(remoteUrl, target);
    return result.status >= 200 && result.status < 300 ? result.uri : null;
  } catch {
    return null;
  }
}

/** İndirilen dosyayı ve işaretini saklar. Sonraki açılışta ağsız çalışır. */
export async function writeSplashCache(entry: SplashCacheEntry): Promise<void> {
  try {
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Önbellek yazılamazsa açılış yine de uzak adresle çalışır.
  }
}

// ---------------------------------------------------------------------------
// Yönetici RPC'leri
// ---------------------------------------------------------------------------

async function adminRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) {
    return fail(appError('unknown', error.message || 'İşlem tamamlanamadı.'));
  }
  return ok(data as unknown as T);
}

export const adminSplashList = () => adminRpc<SplashContentRow[]>('admin_splash_list');

export const adminSplashSave = (input: {
  id?: string | null;
  title: string;
  mediaType: SplashContent['media_type'];
  storagePath: string;
  thumbnailPath?: string | null;
  durationMs?: number;
  transitionType?: SplashContent['transition_type'];
  transitionDurationMs?: number;
  focalX?: number;
  focalY?: number;
  zoomScale?: number;
  startsAt?: string | null;
  endsAt?: string | null;
  reason?: string | null;
}) =>
  adminRpc<SplashContentRow>('admin_splash_save', {
    p_id: input.id ?? null,
    p_title: input.title,
    p_media_type: input.mediaType,
    p_storage_path: input.storagePath,
    p_thumbnail_path: input.thumbnailPath ?? null,
    p_duration_ms: input.durationMs ?? null,
    p_transition_type: input.transitionType ?? null,
    p_transition_duration_ms: input.transitionDurationMs ?? null,
    p_focal_x: input.focalX ?? null,
    p_focal_y: input.focalY ?? null,
    p_zoom_scale: input.zoomScale ?? null,
    p_starts_at: input.startsAt ?? null,
    p_ends_at: input.endsAt ?? null,
    p_reason: input.reason ?? null,
  });

export const adminSplashPublish = (id: string, reason?: string | null) =>
  adminRpc<SplashContentRow>('admin_splash_publish', { p_id: id, p_reason: reason ?? null });

export const adminSplashArchive = (id: string, reason?: string | null) =>
  adminRpc<SplashContentRow>('admin_splash_archive', { p_id: id, p_reason: reason ?? null });

export const adminSplashDelete = (id: string, reason?: string | null) =>
  adminRpc<{ id: string; deleted: boolean }>('admin_splash_delete', {
    p_id: id,
    p_reason: reason ?? null,
  });
