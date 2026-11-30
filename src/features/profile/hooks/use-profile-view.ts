import { useQuery, type QueryClient } from '@tanstack/react-query';

import {
  fetchConnections,
  fetchFriendCount,
  fetchFriends,
  fetchProfileView,
  type ConnectionKind,
  type FriendItem,
} from '../services/social-service';

export const profileViewKeys = {
  view: (username: string) => ['profile-view', username.toLowerCase()] as const,
  connections: (userId: string, kind: ConnectionKind) =>
    ['profile-connections', userId, kind] as const,
};

export function useProfileView(username: string) {
  return useQuery({
    queryKey: profileViewKeys.view(username),
    queryFn: async () => {
      const result = await fetchProfileView(username);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    enabled: username.trim().length > 0,
    // Profil başlığı sık değişmez; uzun staleTime ile geri dönüşler
    // skeleton'suz anında boyanır (veri varsa arka planda tazelenir).
    staleTime: 5 * 60_000,
  });
}

const PROFILE_VIEW_STALE = 5 * 60_000;

/**
 * Profil ekranı açılmadan önce başlık verisini önden çeker: akışta
 * görünen yazarlar, liste satırları ve hikâye görüntüleyenleri için
 * dokunuştan (onPressIn) veya akış yüklenirken çağrılır. Böylece ilk
 * profil ziyareti de ikinci gibi hızlı açılır.
 */
export function prefetchProfileView(queryClient: QueryClient, username: string) {
  const handle = username.trim();
  if (!handle) {
    return;
  }
  void queryClient.prefetchQuery({
    queryKey: profileViewKeys.view(handle),
    queryFn: async () => {
      const result = await fetchProfileView(handle);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: PROFILE_VIEW_STALE,
  });
}

export function useConnections(userId: string | null, kind: ConnectionKind, enabled = true) {
  return useQuery({
    queryKey: profileViewKeys.connections(userId ?? 'none', kind),
    queryFn: async () => {
      if (!userId) {
        return [];
      }
      const result = await fetchConnections(userId, kind);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    enabled: enabled && Boolean(userId),
    staleTime: 30_000,
  });
}

export const friendKeys = {
  list: (userId: string | null) => ['friends', userId ?? 'me'] as const,
  count: (userId: string | null) => ['friend-count', userId ?? 'me'] as const,
};

/** Profildeki "Arkadaşlar" sekmesi: null -> kendi listem. */
export function useFriends(userId: string | null, enabled = true) {
  return useQuery<{ items: FriendItem[]; count: number }>({
    queryKey: friendKeys.list(userId),
    queryFn: async () => {
      const result = await fetchFriends(userId);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    enabled,
    staleTime: 30_000,
  });
}

export function useFriendCount(userId: string | null, enabled = true) {
  return useQuery<number>({
    queryKey: friendKeys.count(userId),
    queryFn: async () => {
      const result = await fetchFriendCount(userId);
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    enabled: enabled && Boolean(userId),
    staleTime: 30_000,
  });
}
