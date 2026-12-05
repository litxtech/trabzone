import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { useScreenActive } from '@/hooks/use-screen-active';
import { supabase } from '@/services/supabase/client';
import { unwrap } from '@/utils/result';

import {
  addLiveComment,
  getLiveStream,
  getLiveStreamHost,
  getLiveStreamParticipants,
  listActiveLiveStreams,
  listLiveComments,
  subscribeLiveComments,
  subscribeLiveParticipants,
  subscribeLiveStreamStatus,
  subscribeLiveStreams,
  type LiveStreamComment,
} from '../services/live-stream-service';
import { fetchLiveStreamAccessToken } from '../services/live-token-service';

export const liveQueryKeys = {
  active: ['live', 'active'] as const,
  stream: (id: string) => ['live', 'stream', id] as const,
  token: (id: string) => ['live', 'token', id] as const,
  participants: (id: string) => ['live', 'participants', id] as const,
  myParticipation: ['live', 'my-participation'] as const,
};

/** Aktif yayın listesi; yayın tablosundaki her değişimde tazelenir. */
export function useActiveLiveStreams() {
  const queryClient = useQueryClient();
  // Ekran arkasındayken gelen realtime olaylar yalnızca işaretlenir;
  // odak dönüşünde tek invalidate ile tazelenir (görünmeyen ekranda
  // gereksiz refetch + render çalışmasın).
  const active = useScreenActive();
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const missedRef = useRef(false);
  const query = useQuery({
    queryKey: liveQueryKeys.active,
    queryFn: () => unwrap(listActiveLiveStreams()),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!active || !missedRef.current) {
      return;
    }
    missedRef.current = false;
    void queryClient.invalidateQueries({ queryKey: liveQueryKeys.active });
  }, [active, queryClient]);

  useEffect(() => {
    return subscribeLiveStreams(() => {
      if (!activeRef.current) {
        missedRef.current = true;
        return;
      }
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.active });
    });
  }, [queryClient]);

  return query;
}

/** Tek yayın kaydı (durum dahil). */
export function useLiveStream(streamId: string | null) {
  return useQuery({
    queryKey: liveQueryKeys.stream(streamId ?? 'none'),
    queryFn: () => unwrap(getLiveStream(streamId as string)),
    enabled: Boolean(streamId),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
}

/** Yayıncı profil özeti; host_id bilinmeden çağrılmaz. */
export function useLiveStreamHost(hostId: string | null | undefined) {
  return useQuery({
    queryKey: ['live', 'host', hostId ?? 'none'],
    queryFn: () => unwrap(getLiveStreamHost(hostId as string)),
    enabled: Boolean(hostId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/**
 * Yayın durumunu realtime izler; yayın bitince `ended` döner.
 * `onEnded` verilirse durum 'ended' olduğunda bir kez tetiklenir.
 */
export function useLiveStreamStatus(
  streamId: string | null,
  onEnded?: () => void,
) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!streamId) {
      return;
    }
    return subscribeLiveStreamStatus(streamId, (status) => {
      if (status === 'ended') {
        void queryClient.invalidateQueries({ queryKey: liveQueryKeys.stream(streamId) });
        void queryClient.invalidateQueries({ queryKey: liveQueryKeys.active });
        onEnded?.();
      }
    });
  }, [streamId, onEnded, queryClient]);
}

/**
 * Bir yayının yorum akışı: ilk sayfa RPC'den, sonrakiler postgres_changes
 * ile. Realtime satırları yazar özetini taşımaz; bileşen gerektiğinde
 * `useLiveStreamHost` ile tamamlar.
 */
export function useLiveComments(streamId: string | null) {
  // Yorumlar yayına bağlı saklanır: streamId değişince eski liste derived
  // olarak boş görünür, effect içinde senkron setState gerekmez.
  const [state, setState] = useState<{
    streamId: string | null;
    items: LiveStreamComment[];
  }>({ streamId: null, items: [] });
  const comments = state.streamId === streamId ? state.items : [];

  const patch = (updater: (items: LiveStreamComment[]) => LiveStreamComment[]) => {
    setState((current) =>
      current.streamId === streamId
        ? { streamId, items: updater(current.items) }
        : current,
    );
  };

  useEffect(() => {
    if (!streamId) {
      return;
    }
    let cancelled = false;
    void unwrap(listLiveComments(streamId, 60))
      .then((rows) => {
        if (!cancelled) {
          setState({ streamId, items: rows });
        }
      })
      .catch(() => undefined);
    // Realtime INSERT satırı yazar profilini taşımaz; ilk gelişte profil
    // çekilip yorumun author_* alanları tamamlanır (author başına bir kez).
    const authorCache = new Set<string>();
    const enrich = (comment: LiveStreamComment) => {
      if (comment.author_username || authorCache.has(comment.author_id)) {
        return;
      }
      authorCache.add(comment.author_id);
      void unwrap(getLiveStreamHost(comment.author_id))
        .then((host) => {
          if (!host) {
            return;
          }
          patch((items) =>
            items.map((item) =>
              item.author_id === comment.author_id
                ? {
                    ...item,
                    author_username: host.username,
                    author_first_name: host.first_name,
                    author_last_name: host.last_name,
                    author_avatar_path: host.avatar_path,
                  }
                : item,
            ),
          );
        })
        .catch(() => undefined);
    };

    const unsubscribe = subscribeLiveComments(streamId, (comment) => {
      enrich(comment);
      patch((items) => {
        if (items.some((item) => item.id === comment.id)) {
          return items;
        }
        return [...items, comment].slice(-100);
      });
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamId]);

  const send = async (body: string) => {
    if (!streamId) {
      return;
    }
    const result = await addLiveComment(streamId, body);
    if (result.ok) {
      patch((items) =>
        items.some((item) => item.id === result.data.id)
          ? items
          : [...items, result.data].slice(-100),
      );
    }
    return result;
  };

  return { comments, send };
}

/**
 * Yayının katılımcı özeti (host + konuklar + davet/istekler).
 * `live_stream_participants` tablosundaki her değişimde tazelenir.
 */
export function useLiveParticipants(streamId: string | null) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: liveQueryKeys.participants(streamId ?? 'none'),
    queryFn: () => unwrap(getLiveStreamParticipants(streamId as string)),
    enabled: Boolean(streamId),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!streamId) {
      return;
    }
    return subscribeLiveParticipants(streamId, () => {
      void queryClient.invalidateQueries({
        queryKey: liveQueryKeys.participants(streamId),
      });
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.myParticipation });
    });
  }, [streamId, queryClient]);

  return query;
}

/**
 * Giriş yapan kullanıcının aktif katılımı (joined/invited/requested).
 * `/live` listesindeki "Yayına Dön" akışını ve izleyici ekranındaki
 * "Yayına Katıl" durumunu besler. RLS kendi satırlarımızı verir.
 */
export function useMyLiveParticipation(userId: string | null | undefined) {
  const { data } = useQuery({
    queryKey: [...liveQueryKeys.myParticipation, userId ?? 'none'],
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('live_stream_participants')
        .select('stream_id, status')
        .eq('user_id', userId as string)
        .in('status', ['invited', 'requested', 'joined'])
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        return null;
      }
      return rows as { stream_id: string; status: string } | null;
    },
    enabled: Boolean(userId),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });
  return data ?? null;
}

/**
 * LiveKit katılım anahtarı. Yalnızca yayın `live` iken istenir;
 * anahtarın ömrü 6 saat, yeniden bağlanmada React Query aynı anahtarı döndürür.
 */
export function useLiveStreamToken(streamId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: liveQueryKeys.token(streamId ?? 'none'),
    queryFn: () => unwrap(fetchLiveStreamAccessToken(streamId as string)),
    enabled: Boolean(streamId) && enabled,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}
