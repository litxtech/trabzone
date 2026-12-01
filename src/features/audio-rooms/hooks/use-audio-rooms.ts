import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { supabase } from '@/services/supabase/client';
import { unwrap } from '@/utils/result';

import {
  getAudioRoomDetail,
  getAudioRoomState,
  joinAudioRoom,
  listActiveAudioRooms,
  listAudioRoomBans,
  listAudioRoomListeners,
  listRoomChat,
  sendRoomChat,
  subscribeAudioRoom,
  subscribeAudioRoomChat,
  subscribeAudioRoomMembers,
  subscribeAudioRoomPolls,
  subscribeAudioRooms,
} from '../services/audio-room-service';
import { fetchAudioRoomAccessToken } from '../services/audio-room-token-service';
import type { AudioRoomChatMessage } from '../types';

export const audioRoomQueryKeys = {
  active: ['audio-rooms', 'active'] as const,
  detail: (id: string) => ['audio-rooms', 'detail', id] as const,
  state: (id: string) => ['audio-rooms', 'state', id] as const,
  token: (id: string) => ['audio-rooms', 'token', id] as const,
  chat: (id: string) => ['audio-rooms', 'chat', id] as const,
  myMembership: ['audio-rooms', 'my-membership'] as const,
};

/** Aktif ses odası listesi; odalar tablosundaki her değişimde tazelenir. */
export function useActiveAudioRooms() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: audioRoomQueryKeys.active,
    queryFn: () => unwrap(listActiveAudioRooms()),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    return subscribeAudioRooms(() => {
      void queryClient.invalidateQueries({ queryKey: audioRoomQueryKeys.active });
    });
  }, [queryClient]);

  return query;
}

/** Katılım öncesi oda önizlemesi. */
export function useAudioRoomDetail(roomId: string | null) {
  return useQuery({
    queryKey: audioRoomQueryKeys.detail(roomId ?? 'none'),
    queryFn: () => unwrap(getAudioRoomDetail(roomId as string)),
    enabled: Boolean(roomId),
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });
}

/**
 * Oda ekranının tam durumu. Üyelik/oda/anlık değişimlerde tazelenir;
 * 15sn'de bir heartbeat arka planda da çalışır (liderlik devri için).
 */
export function useAudioRoomState(roomId: string | null, enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: audioRoomQueryKeys.state(roomId ?? 'none'),
    queryFn: () => unwrap(getAudioRoomState(roomId as string)),
    enabled: Boolean(roomId) && enabled,
    staleTime: 10_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!roomId) {
      return;
    }
    const invalidate = () => {
      void queryClient.invalidateQueries({ queryKey: audioRoomQueryKeys.state(roomId) });
    };
    const unsubRoom = subscribeAudioRoom(roomId, invalidate);
    const unsubMembers = subscribeAudioRoomMembers(roomId, invalidate);
    const unsubPolls = subscribeAudioRoomPolls(roomId, invalidate);
    return () => {
      unsubRoom();
      unsubMembers();
      unsubPolls();
    };
  }, [roomId, queryClient]);

  return query;
}

/**
 * Oda sohbeti: ilk sayfa RPC'den (sunucu oturum görünürlüğü uygular),
 * yeniler postgres_changes ile. Realtime satırları yazar profilini
 * taşımaz; bileşen gerektiğinde profil çekip tamamlar.
 */
export function useAudioRoomChat(roomId: string | null, blockedIds?: Set<string>) {
  const [state, setState] = useState<{
    roomId: string | null;
    items: AudioRoomChatMessage[];
  }>({ roomId: null, items: [] });
  const messages = state.roomId === roomId ? state.items : [];

  const patch = (updater: (items: AudioRoomChatMessage[]) => AudioRoomChatMessage[]) => {
    setState((current) =>
      current.roomId === roomId
        ? { roomId, items: updater(current.items) }
        : current,
    );
  };

  useEffect(() => {
    if (!roomId) {
      return;
    }
    let cancelled = false;
    void unwrap(listRoomChat(roomId, null, 60))
      .then((rows) => {
        if (!cancelled) {
          setState({ roomId, items: rows });
        }
      })
      .catch(() => undefined);

    const unsubscribe = subscribeAudioRoomChat(roomId, (message) => {
      // Engellenen kullanıcıların mesajları istemcide de gizlenir
      // (sunucu listesi zaten filtreler; realtime satırı profil taşımaz).
      patch((items) => {
        if (items.some((item) => item.id === message.id)) {
          return items;
        }
        if (blockedIds?.has(message.author_id)) {
          return items;
        }
        return [...items, message].slice(-150);
      });
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  const send = async (body: string, replyTo?: string | null) => {
    if (!roomId) {
      return;
    }
    const result = await sendRoomChat(roomId, body, replyTo);
    if (result.ok) {
      patch((items) =>
        items.some((item) => item.id === result.data.id)
          ? items
          : [...items, result.data].slice(-150),
      );
    }
    return result;
  };

  return { messages, send };
}

// ---------------------------------------------------------------------------
// Hızlı giriş: oda kartına basılır basılmaz join RPC'si ateşlenir ve sonuç
// promise'i oda ekranı tarafından tüketilmek üzere saklanır. Join başarılıysa
// state/token sorguları da önceden ısıtılır; ekran mount olduğunda veriler
// cache'ten gelir ve LiveKit bağlantısı çok daha erken başlar.
// ---------------------------------------------------------------------------

const pendingRoomJoins = new Map<
  string,
  Promise<{ ok: boolean }>
>();

/** Oda ekranı mount olduğunda bekleyen join sonucunu alır (tek seferlik). */
export function takePendingAudioRoomJoin(roomId: string | null): Promise<{ ok: boolean }> | null {
  if (!roomId) {
    return null;
  }
  const pending = pendingRoomJoins.get(roomId) ?? null;
  pendingRoomJoins.delete(roomId);
  return pending;
}

/**
 * Oda kartı dokunuşunda çağrılır: katılımı hemen başlatır, detay/state/token
 * sorgularını arka planda ısıtır ve `/audio-room/:id?joined=1` navigasyonuyla
 * birlikte kullanılır. Join reddedilirse ekran normal akışa düşer.
 */
export function prefetchAudioRoomEntry(queryClient: QueryClient, roomId: string) {
  // Detay sorgusunu ısıt (otomatik katılım fallback'i de kullanır).
  void queryClient.prefetchQuery({
    queryKey: audioRoomQueryKeys.detail(roomId),
    queryFn: () => unwrap(getAudioRoomDetail(roomId)),
  });

  const joinPromise = joinAudioRoom(roomId).then((result) => ({ ok: result.ok }));
  pendingRoomJoins.set(roomId, joinPromise);
  // Tüketici ekran açılmazsa promise'in birikmesini önle.
  void joinPromise.finally(() => {
    setTimeout(() => pendingRoomJoins.delete(roomId), 60_000);
  });

  void joinPromise.then(async ({ ok }) => {
    if (!ok) {
      return;
    }
    // Üyelik sorgusunu tazele ki ekran "katılımcı" durumunu hemen görsün.
    await queryClient.invalidateQueries({
      queryKey: [...audioRoomQueryKeys.myMembership],
    });
    // State + LiveKit token'ı da ısıt; ekran bunları paralel başlatır.
    void queryClient.prefetchQuery({
      queryKey: audioRoomQueryKeys.state(roomId),
      queryFn: () => unwrap(getAudioRoomState(roomId)),
    });
    void queryClient.prefetchQuery({
      queryKey: audioRoomQueryKeys.token(roomId),
      queryFn: () => unwrap(fetchAudioRoomAccessToken(roomId)),
    });
  });
}

/** Dinleyici listesi; üyelik değişimlerinde tazelenir. */
export function useAudioRoomListeners(roomId: string | null, enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...audioRoomQueryKeys.state(roomId ?? 'none'), 'listeners'],
    queryFn: () => unwrap(listAudioRoomListeners(roomId as string, 0, 100)),
    enabled: Boolean(roomId) && enabled,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!roomId) {
      return;
    }
    return subscribeAudioRoomMembers(roomId, () => {
      void queryClient.invalidateQueries({
        queryKey: [...audioRoomQueryKeys.state(roomId), 'listeners'],
      });
    });
  }, [roomId, queryClient]);

  return query;
}

/** Odadaki aktif banlar; moderatör "Yasaklılar" sekmesi. Üyelik
 *  değişimlerinde (ban/unban üyelik satırını da günceller) tazelenir. */
export function useAudioRoomBans(roomId: string | null, enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...audioRoomQueryKeys.state(roomId ?? 'none'), 'bans'],
    queryFn: () => unwrap(listAudioRoomBans(roomId as string)),
    enabled: Boolean(roomId) && enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!roomId) {
      return;
    }
    return subscribeAudioRoomMembers(roomId, () => {
      void queryClient.invalidateQueries({
        queryKey: [...audioRoomQueryKeys.state(roomId), 'bans'],
      });
    });
  }, [roomId, queryClient]);

  return query;
}

/** LiveKit katılım anahtarı; yalnızca odada aktif üyeyken istenir. */
export function useAudioRoomToken(roomId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: audioRoomQueryKeys.token(roomId ?? 'none'),
    queryFn: () => unwrap(fetchAudioRoomAccessToken(roomId as string)),
    enabled: Boolean(roomId) && enabled,
    staleTime: 30 * 60_000,
    gcTime: 60 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

/**
 * Giriş yapan kullanıcının aktif ses odası üyeliği. "Odaya dön" ve
 * tek-oda kuralı kontrolleri için. Üyelik tablosu realtime'dır.
 */
export function useMyAudioMembership(userId: string | null | undefined) {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: [...audioRoomQueryKeys.myMembership, userId ?? 'none'],
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('audio_room_members')
        .select('room_id, seat, status')
        .eq('user_id', userId as string)
        .in('status', ['active', 'invited'])
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        return null;
      }
      return rows as { room_id: string; seat: string; status: string } | null;
    },
    enabled: Boolean(userId),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!userId) {
      return;
    }
    const channel = supabase
      .channel(`audio-room-my-membership:${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'audio_room_members',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void queryClient.invalidateQueries({
            queryKey: [...audioRoomQueryKeys.myMembership, userId],
          });
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, queryClient]);

  return data ?? null;
}
