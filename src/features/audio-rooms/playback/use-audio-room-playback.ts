import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import { unwrap } from '@/utils/result';

import { fetchRoomPlayback, subscribeRoomPlayback } from './playback-service';

export const roomPlaybackKeys = {
  playback: (roomId: string) => ['audio-room', roomId, 'playback'] as const,
};

/**
 * Odadaki yansıtma durumu. `postgres_changes` aboneliği satır değişince
 * sorguyu tazeler; liderin yazdığı her kalp atışı dinleyicilere ulaşır.
 */
export function useAudioRoomPlayback(roomId: string | null, enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: roomPlaybackKeys.playback(roomId ?? 'none'),
    queryFn: async () => unwrap(await fetchRoomPlayback(roomId as string)),
    enabled: Boolean(roomId) && enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!roomId) {
      return;
    }
    return subscribeRoomPlayback(roomId, () => {
      void queryClient.invalidateQueries({ queryKey: roomPlaybackKeys.playback(roomId) });
    });
  }, [roomId, queryClient]);

  return query;
}
