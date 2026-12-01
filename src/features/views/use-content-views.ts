import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { useSession } from '@/stores/auth-store';
import { unwrap } from '@/utils/result';

import {
  DEFAULT_VIEW_SETTINGS,
  type AdminViewAnalytics,
  type ViewContentType,
  type ViewOwnerStats,
  type ContentViewersResult,
  type ViewRegistration,
  type ViewSettings,
} from './types';
import {
  fetchAdminViewAnalytics,
  fetchContentViewCounts,
  fetchContentViewers,
  fetchOwnViewStats,
  fetchPublicViewSettings,
  registerContentViews as registerContentViewsRequest,
  updateAdminViewSettings,
  viewKey,
} from './views-service';

const COUNT_TTL_MS = 60_000;
/** İstemci tarafı oturum tekrarı: aynı içerik için gereksiz ağ turu atılmaz. */
const seenUntil = new Map<string, number>();
const countCache = new Map<string, { count: number; at: number }>();
/**
 * Sayaç dinleyicileri içerik anahtarına göre tutulur.
 *
 * Önceden tek bir küme vardı: bir kartın sayacı güncellendiğinde ekrandaki
 * **tüm** sayaçlar yeniden çiziliyordu. 15-20 kartın görünür olduğu bir akışta
 * toplu sayaç yanıtı tek karede yüzlerce gereksiz render üretiyor, Android'de
 * bu kaydırma sırasında gözle görülür takılmaya dönüşüyordu. Artık yalnızca
 * gerçekten değişen kart abonesine haber verilir.
 */
const listeners = new Map<string, Set<() => void>>();
const queued = new Map<string, { type: ViewContentType; id: string }>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function notifyKey(key: string) {
  const subscribers = listeners.get(key);
  if (!subscribers) {
    return;
  }
  subscribers.forEach((listener) => listener());
}

function subscribeKey(key: string, listener: () => void) {
  let subscribers = listeners.get(key);
  if (!subscribers) {
    subscribers = new Set();
    listeners.set(key, subscribers);
  }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
    if (subscribers.size === 0) {
      listeners.delete(key);
    }
  };
}

function bumpCount(type: ViewContentType, id: string, count: number) {
  if (!id) {
    return;
  }
  const key = viewKey(type, id);
  countCache.set(key, { count, at: Date.now() });
  notifyKey(key);
}

async function flushCounts() {
  flushTimer = null;
  const batch = Array.from(queued.values()).slice(0, 60);
  queued.clear();
  if (batch.length === 0) {
    return;
  }
  const result = await fetchContentViewCounts(batch);
  if (!result.ok) {
    // Erişim reddedilen içerikler için tekrar tekrar denemeyi engelle.
    for (const item of batch) {
      if (!countCache.has(viewKey(item.type, item.id))) {
        bumpCount(item.type, item.id, 0);
      }
    }
    return;
  }
  for (const row of result.data) {
    bumpCount(row.type, row.id, row.uniqueViews);
  }
  for (const item of batch) {
    if (!countCache.has(viewKey(item.type, item.id))) {
      bumpCount(item.type, item.id, 0);
    }
  }
}

function queueCount(type: ViewContentType, id: string) {
  const key = viewKey(type, id);
  if (queued.has(key)) {
    return;
  }
  queued.set(key, { type, id });
  if (flushTimer) {
    return;
  }
  // Aynı ekrandaki kartlar tek ağ turunda toplanır.
  flushTimer = setTimeout(() => {
    void flushCounts();
  }, 40);
}

/** Görünürlük eşiğini geçen içerikleri kaydeder; aynı oturumda tekrar denemez. */
export async function trackContentViews(items: ViewRegistration[]) {
  if (items.length === 0) {
    return;
  }
  if (AppState.currentState !== 'active') {
    return;
  }
  const now = Date.now();
  const pending = items.filter((item) => {
    if (!item.id) {
      return false;
    }
    const until = seenUntil.get(viewKey(item.type, item.id));
    return !until || until <= now;
  });
  if (pending.length === 0) {
    return;
  }

  const result = await registerContentViewsRequest(pending);
  if (!result.ok) {
    return;
  }

  result.data.forEach((row, index) => {
    const item = pending[index];
    if (!item) {
      return;
    }
    bumpCount(item.type, item.id, row.uniqueViews);
    const key = viewKey(item.type, item.id);
    if (row.counted) {
      // Sunucu tekilliği garantiler; istemci yalnızca gereksiz çağrıyı keser.
      seenUntil.set(key, Number.MAX_SAFE_INTEGER);
      return;
    }
    if (row.reason === 'owner' || row.reason === 'not_available' || row.reason === 'disabled') {
      seenUntil.set(key, now + 10 * 60_000);
    }
  });
}

/** Yönetici tarafından belirlenen görünürlük ve oynatma eşikleri. */
export function useViewSettings(): ViewSettings {
  const query = useQuery({
    queryKey: ['views', 'settings'],
    queryFn: async () => {
      const result = await fetchPublicViewSettings();
      if (!result.ok || !result.data) {
        return DEFAULT_VIEW_SETTINGS;
      }
      return { ...DEFAULT_VIEW_SETTINGS, ...result.data } as ViewSettings;
    },
    staleTime: 10 * 60_000,
  });
  return query.data ?? DEFAULT_VIEW_SETTINGS;
}

/**
 * Tekil sayaç. `initial` verilmişse (akış RPC'si zaten gönderiyorsa) ek ağ
 * isteği yapılmaz; aksi halde toplu sayaç okumasına eklenir.
 */
export function useContentViewCount(options: {
  type: ViewContentType;
  id: string | null | undefined;
  initial?: number | null;
}): number | null {
  const { type, id, initial } = options;
  const key = id ? viewKey(type, id) : '';
  const cached = useSyncExternalStore(
    useCallback((listener: () => void) => (key ? subscribeKey(key, listener) : () => undefined), [key]),
    useCallback(() => (key ? countCache.get(key)?.count : undefined), [key]),
    () => undefined,
  );

  useEffect(() => {
    if (!key || !id) {
      return;
    }
    if (typeof initial === 'number' && cached === undefined) {
      return;
    }
    const entry = countCache.get(key);
    if (entry && Date.now() - entry.at < COUNT_TTL_MS) {
      return;
    }
    queueCount(type, id);
  }, [key, id, type, initial, cached]);

  if (typeof cached === 'number') {
    return cached;
  }
  return typeof initial === 'number' ? initial : null;
}

/**
 * İçerik görünür olduğunda tekil görüntülemeyi kaydeder.
 *
 * `delayMs` admin eşiğinden gelir; ekran/komponent kapandığında zamanlayıcı
 * iptal edilir. Sunucu oturum + sahiplik + erişim + tekilliği doğrular.
 */
export function useContentViewRegistration(options: {
  type: ViewContentType;
  id: string | null | undefined;
  surface?: string;
  enabled?: boolean;
  delayMs?: number;
}) {
  const { type, id, surface, enabled = true, delayMs } = options;
  const session = useSession();
  const settings = useViewSettings();
  const threshold = delayMs ?? settings.min_visible_ms;
  const userId = session?.user?.id ?? null;

  useEffect(() => {
    if (!enabled || !id || !userId) {
      return;
    }
    const timer = setTimeout(() => {
      void trackContentViews([{ type, id, surface }]);
    }, Math.max(0, threshold));
    return () => clearTimeout(timer);
  }, [type, id, surface, enabled, userId, threshold]);
}

export function useOwnViewStats(
  type: ViewContentType | null,
  id: string | null,
  enabled = true,
) {
  return useQuery<ViewOwnerStats | null>({
    queryKey: ['views', 'owner', type, id],
    queryFn: async () => {
      if (!type || !id) {
        return null;
      }
      return unwrap(await fetchOwnViewStats(type, id));
    },
    enabled: enabled && Boolean(type && id),
    staleTime: 30_000,
  });
}

/**
 * İçeriği görüntüleyen hesaplar — `report.view` yetkisi gerekir.
 * Yetkisi olmayan çağrıda sunucu `insufficient_privilege` döndürür.
 */
export function useContentViewers(
  type: ViewContentType | null,
  id: string | null,
  enabled = true,
  limit = 60,
) {
  return useQuery<ContentViewersResult>({
    queryKey: ['views', 'viewers', type, id, limit],
    queryFn: async () => {
      if (!type || !id) {
        return { items: [] };
      }
      return unwrap(await fetchContentViewers(type, id, limit));
    },
    enabled: enabled && Boolean(type && id),
    staleTime: 30_000,
  });
}

export function useAdminViewAnalytics() {
  return useQuery<AdminViewAnalytics>({
    queryKey: ['views', 'admin', 'analytics'],
    queryFn: async () => unwrap(await fetchAdminViewAnalytics()),
    staleTime: 60_000,
  });
}

export function useUpdateAdminViewSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (settings: Partial<ViewSettings>) =>
      unwrap(await updateAdminViewSettings(settings)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['views'] });
    },
  });
}
