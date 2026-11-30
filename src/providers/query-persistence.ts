import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  dehydrate,
  hydrate,
  type DehydratedState,
  type Query,
  type QueryClient,
} from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';

/**
 * Sorgu önbelleğinin cihazda saklanması.
 *
 * Amaç: uygulama her açıldığında akışı/başlıkları sıfırdan ağdan beklemek
 * yerine son görülen veriyi **anında** boyamak, yeni veri varsa arka planda
 * tazelenip yerinde değiştirmek. Bu yüzden açılışta önbellek geri yüklenir;
 * ekranlar `isLoading` yerine doğrudan veriyle çizilir ve istek arka planda
 * yapılır (TanStack Query'nin stale-while-revalidate davranışı).
 *
 * Saklanan anahtarlar sınırlı tutulur: her şeyi diske yazmak açılışı yavaşlatır.
 * Yalnızca ilk karede görünen, herkese açık listeler ve detaylar saklanır;
 * hesaba özel veriler (kaydedilenler, kendi profilim, sohbet) diske yazılmaz.
 */

const STORAGE_KEY = 'trabzone.query-cache';
/** Şema değişirse eski önbellek okunmaz (uyumsuz veri ekranı bozmasın). */
const SCHEMA_VERSION = 2;
/** Bundan eski önbellek hiç kullanılmaz; tazelenmesi zaten gerekir. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Açılışı kilitlememek için geri yükleme üst sınırı (ms). */
const RESTORE_TIMEOUT_MS = 900;
/** Yazma işlemleri tek seferde toplanır; her sorgu değişiminde disk yazılmaz. */
const PERSIST_DEBOUNCE_MS = 1200;
/** Diskteki önbellek büyümesin diye yalnızca açılışta görünen yüzeyler saklanır. */
function shouldPersistKey(queryKey: readonly unknown[]): boolean {
  const [root, sub] = queryKey;
  switch (root) {
    case 'feed':
      // Yorum dizileri büyük ve hızla bayatlar. Kaydedilenler ise hesaba özel:
      // cihazda kalan önbellek başka oturumda görünmemeli. Yalnızca herkese açık
      // akış, gönderi ve profil listeleri saklanır.
      return sub === 'list' || sub === 'post' || sub === 'profile';
    case 'news':
      return sub === 'detail' || sub === 'related';
    case 'stories':
      return true;
    case 'live-news':
      return sub === 'list';
    case 'sports':
      return sub === 'feed-card';
    default:
      return false;
  }
}

function shouldPersistQuery(query: Query): boolean {
  // Yalnızca başarıyla yüklenmiş veri yazılır: hata/iptal durumları işe yaramaz.
  return query.state.status === 'success' && shouldPersistKey(query.queryKey);
}

type StoredCache = {
  version: number;
  savedAt: number;
  state: DehydratedState;
};

/** Sonsuz listelerde (`{ pages, pageParams }`) yalnızca ilk sayfayı bırakır. */
function trimInfiniteData(data: unknown): unknown {
  if (
    data &&
    typeof data === 'object' &&
    Array.isArray((data as { pages?: unknown }).pages) &&
    Array.isArray((data as { pageParams?: unknown }).pageParams)
  ) {
    const infinite = data as { pages: unknown[]; pageParams: unknown[] };
    if (infinite.pages.length > 1) {
      return {
        pages: infinite.pages.slice(0, 1),
        pageParams: infinite.pageParams.slice(0, 1),
      };
    }
  }
  return data;
}

function buildSnapshot(client: QueryClient): DehydratedState {
  const snapshot = dehydrate(client, {
    shouldDehydrateQuery: shouldPersistQuery,
    shouldDehydrateMutation: () => false,
  });

  return {
    ...snapshot,
    queries: snapshot.queries.map((query) => {
      const data = trimInfiniteData(query.state.data);
      return data === query.state.data ? query : { ...query, state: { ...query.state, data } };
    }),
  };
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let lastPersistedAt = 0;

async function writeSnapshot(client: QueryClient) {
  try {
    const state = buildSnapshot(client);
    if (state.queries.length === 0) {
      return;
    }
    const payload: StoredCache = { version: SCHEMA_VERSION, savedAt: Date.now(), state };
    // Serileştirme ana iş parçacığını uzun süre meşgul etmesin: yazma zaten
    // arka planda/tembel tetiklenir, kritik yol değildir.
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    lastPersistedAt = payload.savedAt;
  } catch {
    // Önbellek yazımı en iyi çabadır; başarısız olursa uygulama normal çalışır.
  }
}

function schedulePersist(client: QueryClient) {
  if (persistTimer) {
    return;
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void writeSnapshot(client);
  }, PERSIST_DEBOUNCE_MS);
}

/**
 * Önbelleği geri yükler. Sorgu ekranları ilk kez kurulmadan önce çağrılmalıdır;
 * böylece açılışta aynı veri için ikinci bir ağ isteği atılmaz.
 */
export async function restoreQueryCache(client: QueryClient): Promise<void> {
  const read = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return;
      }
      const stored = JSON.parse(raw) as StoredCache;
      if (stored.version !== SCHEMA_VERSION || !stored.state?.queries?.length) {
        return;
      }
      if (Date.now() - stored.savedAt > MAX_AGE_MS) {
        return;
      }
      hydrate(client, stored.state, {
        // Geri yüklenen sorgular hemen silinmesin: ekran açılana kadar kalsın.
        defaultOptions: { queries: { gcTime: 30 * 60_000 } },
      });
    } catch {
      // Bozuk/eski önbellek yok sayılır.
    }
  })();

  // Depolama beklenmedik şekilde yavaşlarsa açılış kilitlenmesin.
  await Promise.race([
    read,
    new Promise<void>((resolve) => setTimeout(resolve, RESTORE_TIMEOUT_MS)),
  ]);
}

/**
 * Önbellek değişimlerini izler ve uygulama arka plana geçerken anında yazar.
 * Dönen fonksiyon aboneliği kapatır.
 */
export function startQueryCacheSync(client: QueryClient): () => void {
  const unsubscribeCache = client.getQueryCache().subscribe(() => schedulePersist(client));

  const handleAppState = (state: AppStateStatus) => {
    if (state === 'active') {
      return;
    }
    // Arka plana geçerken bekleyen yazma varsa hemen tamamlanır: mobil işletim
    // sistemi uygulamayı askıya aldığında zamanlayıcı çalışmayabilir.
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (Date.now() - lastPersistedAt > PERSIST_DEBOUNCE_MS) {
      void writeSnapshot(client);
    }
  };

  const subscription = AppState.addEventListener('change', handleAppState);

  return () => {
    unsubscribeCache();
    subscription.remove();
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
  };
}

/** Çıkışta çağrılır: başka hesabın verisi bir sonraki açılışta görünmesin. */
export async function clearPersistedQueryCache(): Promise<void> {
  try {
    await AsyncStorage.removeItem(STORAGE_KEY);
  } catch {
    // En iyi çaba.
  }
}
