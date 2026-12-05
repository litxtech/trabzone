import { useQuery } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { fetchMutualConnections } from '../services/social-service';

export const mutualQueryKeys = {
  connections: (targetUserId: string, limit: number) =>
    ['social', 'mutual-connections', targetUserId, limit] as const,
};

/**
 * İki hesap arasındaki ortak arkadaşlar. Profil önizlemesi az sayıda,
 * "tümünü gör" sayfası geniş limitle aynı RPC'yi sorgular; sonuçlar
 * react-query önbelleğinde limit başına ayrı tutulur.
 */
export function useMutualConnections(
  targetUserId: string | null | undefined,
  options: { limit?: number; enabled?: boolean } = {},
) {
  const { limit = 12, enabled = true } = options;
  return useQuery({
    queryKey: mutualQueryKeys.connections(targetUserId ?? '', limit),
    queryFn: () => unwrap(fetchMutualConnections(targetUserId as string, limit)),
    enabled: enabled && Boolean(targetUserId),
    staleTime: 60_000,
  });
}
