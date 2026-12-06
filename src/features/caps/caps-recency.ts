import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Hızlı caps seçicisinin "en son gönderilen / en çok kullanılan" sıralaması.
 * Kayıtlar yalnızca cihazda (AsyncStorage) tutulur — sunucuya istek atılmaz,
 * trafik maliyeti yoktur. Üst sınır 200 kayıt; en eskiler kırpılır.
 */
const MAX_ENTRIES = 200;

export type CapsUsage = { count: number; lastUsed: number };

type CapsRecencyState = {
  usage: Record<string, CapsUsage>;
  markUsed: (capsId: string) => void;
};

export const useCapsRecency = create<CapsRecencyState>()(
  persist(
    (set) => ({
      usage: {},
      markUsed: (capsId) =>
        set((state) => {
          const prev = state.usage[capsId];
          const usage = {
            ...state.usage,
            [capsId]: { count: (prev?.count ?? 0) + 1, lastUsed: Date.now() },
          };
          const keys = Object.keys(usage);
          if (keys.length <= MAX_ENTRIES) {
            return { usage };
          }
          const keep = keys
            .sort(
              (a, b) => (usage[b]?.lastUsed ?? 0) - (usage[a]?.lastUsed ?? 0),
            )
            .slice(0, MAX_ENTRIES);
          return {
            usage: Object.fromEntries(keep.map((key) => [key, usage[key]!])),
          };
        }),
    }),
    { name: 'caps-recency-v1', storage: createJSONStorage(() => AsyncStorage) },
  ),
);

/**
 * Önce en son kullanılan, eşitse en sık kullanılan caps üste gelir.
 * Kaydı olmayanlar akış sırasını koruyarak sona kalır.
 */
export function sortCapsByUsage<T extends { id: string }>(
  posts: T[],
  usage: Record<string, CapsUsage>,
): T[] {
  return [...posts].sort((a, b) => {
    const ua = usage[a.id];
    const ub = usage[b.id];
    if (!ua && !ub) {
      return 0;
    }
    if (!ua) {
      return 1;
    }
    if (!ub) {
      return -1;
    }
    if (ua.lastUsed !== ub.lastUsed) {
      return ub.lastUsed - ua.lastUsed;
    }
    return ub.count - ua.count;
  });
}
