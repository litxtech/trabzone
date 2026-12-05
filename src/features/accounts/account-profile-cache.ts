import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Profile } from '@/features/profile/services/profile-service';

/**
 * Hesap başına son bilinen profil önbelleği.
 *
 * Hesap geçişinde `queryClient.resetQueries()` tüm sorguları sıfırladığı için profil
 * ekranı her seferinde boş iskelet gösterip ağdan bekliyordu. Bu önbellek
 * her hesabın son profilini kullanıcı kimliğine göre saklar; geçişte yeni
 * hesabın profili anında boyanır, arka planda güncel veriyle tazelenir.
 * Yalnızca aynı hesaba ait veri gösterildiği için gizlilik sorunu yoktur.
 */

const STORAGE_KEY = 'trabzone.account.profiles.v1';
const MAX_PROFILES = 8;

const memory = new Map<string, Profile>();
let hydrated = false;
let hydration: Promise<void> | null = null;

export function cachedAccountProfile(
  userId: string | null | undefined,
): Profile | undefined {
  if (!userId) {
    return undefined;
  }
  return memory.get(userId);
}

function persist() {
  const entries = [...memory.entries()].slice(-MAX_PROFILES);
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries))).catch(
    () => undefined,
  );
}

export function saveAccountProfile(profile: Profile | null | undefined): void {
  if (!profile?.id) {
    return;
  }
  memory.set(profile.id, profile);
  persist();
}

export function hydrateAccountProfiles(): Promise<void> {
  if (hydrated) {
    return Promise.resolve();
  }
  hydration ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Record<string, Profile>) : {};
      for (const [id, profile] of Object.entries(parsed)) {
        if (profile && typeof profile === 'object' && profile.id) {
          memory.set(id, profile);
        }
      }
    } catch {
      // Bozuk önbellek yok sayılır.
    } finally {
      hydration = null;
      hydrated = true;
    }
  })();
  return hydration;
}
