import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseChatThemePrefs, type ChatThemePrefs } from './theme-model';

/**
 * Sohbet tema tercihlerinin cihaz önbelleği.
 *
 * Sorun: tercihler yalnızca sunucudan (`user_preferences.chat_theme`)
 * okunuyordu ve genel sorgu önbelleği hesaba özel verileri kasıtlı olarak
 * diske yazmıyor. Bu yüzden sohbete her girişte ağ yanıtı gelene kadar
 * `chatTheme=null` kalıyor, ekran önce varsayılan arka planla çiziliyor,
 * veri gelince seçili temaya sıçrıyordu (gözle görülür renk değişimi).
 *
 * Çözüm: tercihler kullanıcı bazında AsyncStorage'a yazılır, uygulama
 * açılışında belleğe alınır ve React Query `initialData`'sı olarak senkron
 * okunur. Ekran ilk kareden itibaren doğru temayla boyanır; kayıt bayatsa
 * arka planda tazelenir (stale-while-revalidate).
 *
 * Kayıtlar kullanıcı kimliğiyle ayrıştırılır: aynı cihazda hesap değişimi
 * başka hesabın temasını göstermez.
 */
const STORAGE_KEY = 'trabzone.chat-theme.v1';

export type ChatThemeCacheEntry = {
  savedAt: number;
  prefs: ChatThemePrefs;
};

type StoredShape = {
  users?: Record<string, { savedAt?: unknown; prefs?: unknown }>;
};

const memory = new Map<string, ChatThemeCacheEntry>();
let hydrationPromise: Promise<void> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function persistNow() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  const users: Record<string, ChatThemeCacheEntry> = {};
  for (const [userId, entry] of memory) {
    users[userId] = entry;
  }
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ users })).catch(() => {
    // Depolama yazımı en iyi çabadır; başarısızsa tema yine ağdan çözülür.
  });
}

function schedulePersist() {
  if (writeTimer) {
    return;
  }
  writeTimer = setTimeout(persistNow, 400);
}

/**
 * Diskteki kayıtları belleğe alır. Ekranlar kurulmadan önce (AppProviders
 * açılış kapısında) çağrılır; depolama beklenmedik şekilde yavaşlarsa
 * açılış kilitlenmesin diye üst sınırlı beklenir.
 */
export function hydrateChatThemeCache(): Promise<void> {
  if (hydrationPromise) {
    return hydrationPromise;
  }
  const read = (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (raw) {
        const stored = JSON.parse(raw) as StoredShape;
        for (const [userId, entry] of Object.entries(stored.users ?? {})) {
          // Bellekte daha taze bir kayıt varsa (oturum içinde yazılmışsa)
          // diskteki eski veri ezmez.
          if (!entry || typeof entry.savedAt !== 'number' || memory.has(userId)) {
            continue;
          }
          memory.set(userId, {
            savedAt: entry.savedAt,
            prefs: parseChatThemePrefs(entry.prefs),
          });
        }
      }
    } catch {
      // Bozuk/eski kayıt yok sayılır.
    }
  })();

  hydrationPromise = Promise.race([
    read,
    new Promise<void>((resolve) => setTimeout(resolve, 800)),
  ]).then(() => {
    // Hidrasyondan önce yazılmış kayıtlar olabilir; birleşik hâli diske yansıt.
    schedulePersist();
  });
  return hydrationPromise;
}

/** Senkron okuma — React Query `initialData`'sı olarak kullanılır. */
export function cachedChatThemePrefs(userId: string): ChatThemeCacheEntry | undefined {
  return memory.get(userId);
}

/** Tercihler her başarılı okuma/kaydetmede çağrılır; bellek + disk güncellenir. */
export function writeChatThemeCache(userId: string, prefs: ChatThemePrefs): void {
  if (!userId) {
    return;
  }
  memory.set(userId, { savedAt: Date.now(), prefs });
  schedulePersist();
}

/** Hesap silme gibi durumlarda kullanıcının cihazdaki tema kaydını temizler. */
export function clearChatThemeCache(userId: string): void {
  if (memory.delete(userId)) {
    schedulePersist();
  }
}
