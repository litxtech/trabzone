import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * "Bağlantılar" rozetinin yalnızca görülmemiş istekleri sayması için
 * kullanıcı başına son görüntülenme zamanı. Cihaza özeldir; sunucuya
 * yazılmaz. Çoklu hesapta kullanıcı kimliğiyle ayrılır.
 */
type FriendRequestsSeenState = {
  seenAtByUser: Record<string, string>;
  markSeen: (userId: string) => void;
};

export const useFriendRequestsSeenStore = create<FriendRequestsSeenState>()(
  persist(
    (set) => ({
      seenAtByUser: {},
      markSeen: (userId) =>
        set((state) => ({
          seenAtByUser: {
            ...state.seenAtByUser,
            [userId]: new Date().toISOString(),
          },
        })),
    }),
    {
      name: 'trabzone.friend-requests-seen.v1',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ seenAtByUser: state.seenAtByUser }),
    },
  ),
);
