import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { postgresChannel } from '@/services/supabase/realtime';
import { fail, ok, type Result } from '@/utils/result';

import type { LiveStream, LiveStreamCard } from '../types';

/** Canlı yayın başlatır; oda adı ve durum sunucuda üretilir. */
export async function startLiveStream(title: string): Promise<Result<LiveStream>> {
  const { data, error } = await supabase.rpc('live_stream_start', {
    p_title: title.trim(),
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = data as LiveStream | null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok(row);
}

/** Yayını sonlandırır. Yetki (yayıncı/yönetici) sunucuda doğrulanır. */
export async function endLiveStream(streamId: string): Promise<Result<LiveStream>> {
  const { data, error } = await supabase.rpc('live_stream_end', {
    p_stream_id: streamId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = data as LiveStream | null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok(row);
}

/** Tek yayın kaydını okur (durum + realtime dinleme için). */
export async function getLiveStream(streamId: string): Promise<Result<LiveStream>> {
  const { data, error } = await supabase
    .from('live_streams')
    .select('*')
    .eq('id', streamId)
    .maybeSingle();
  if (error) {
    return fail(appError('unknown'));
  }
  if (!data) {
    return fail(appError('not_found', 'Yayın bulunamadı.'));
  }
  return ok(data as LiveStream);
}

export type LiveStreamHost = {
  id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified: boolean;
};

/** Yayıncı profil özeti (izleyici ekranındaki bilgi kartı için). */
export async function getLiveStreamHost(hostId: string): Promise<Result<LiveStreamHost | null>> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id,username,first_name,last_name,avatar_path,is_verified')
    .eq('id', hostId)
    .maybeSingle();
  if (error) {
    return fail(appError('unknown'));
  }
  return ok((data as LiveStreamHost | null) ?? null);
}

/** Şu an yayında olan yayınlar, yayıncı özetiyle. */
export async function listActiveLiveStreams(): Promise<Result<LiveStreamCard[]>> {
  const { data, error } = await supabase.rpc('live_stream_active');
  if (error) {
    return fail(appError('unknown'));
  }
  return ok((data as LiveStreamCard[] | null) ?? []);
}

/**
 * Bir yayının durumunu realtime dinler; `status` her değiştiğinde callback
 * tetiklenir. İzleyicinin "yayın sona erdi" ekranına geçmesi ve feed'in
 * canlı listesini tazelemesi için kullanılır.
 */
export function subscribeLiveStreamStatus(
  streamId: string,
  onChange: (status: LiveStream['status']) => void,
): () => void {
  const channel = postgresChannel('live-streams');
  channel
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'live_streams',
        filter: `id=eq.${streamId}`,
      },
      (payload) => {
        const next = (payload.new as { status?: string } | null)?.status;
        if (next === 'live' || next === 'ended') {
          onChange(next);
        }
      },
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

export type LiveStreamComment = {
  id: string;
  stream_id: string;
  author_id: string;
  body: string;
  created_at: string;
  author_username: string;
  author_first_name: string | null;
  author_last_name: string | null;
  author_avatar_path: string | null;
};

/** Canlı yayına yorum gönderir; yayın canlı değilse sunucu reddeder. */
export async function addLiveComment(
  streamId: string,
  body: string,
): Promise<Result<LiveStreamComment>> {
  const { data, error } = await supabase.rpc('live_stream_comment_add', {
    p_stream_id: streamId,
    p_body: body,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data as Partial<LiveStreamComment> | null) ?? null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  // RPC yalnızca yorum satırını döner; yazar özeti listeden tamamlanır.
  return ok(row as LiveStreamComment);
}

/** Bir yayının son yorumları (en eskiden yeniye sıralı jsonb). */
export async function listLiveComments(
  streamId: string,
  limit = 50,
): Promise<Result<LiveStreamComment[]>> {
  const { data, error } = await supabase.rpc('live_stream_comments', {
    p_stream_id: streamId,
    p_limit: limit,
  });
  if (error) {
    return fail(appError('unknown'));
  }
  return ok((data as LiveStreamComment[] | null) ?? []);
}

/** Kendi yorumunu siler (RLS: yalnızca yazar veya yönetici). */
export async function deleteLiveComment(commentId: string): Promise<Result<null>> {
  const { error } = await supabase
    .from('live_stream_comments')
    .delete()
    .eq('id', commentId);
  return error ? fail(appError('unknown')) : ok(null);
}

/** Yorum akışını realtime dinler; yeni yorumlar callback'e düşer. */
export function subscribeLiveComments(
  streamId: string,
  onComment: (comment: LiveStreamComment) => void,
): () => void {
  const channel = postgresChannel('live-comments');
  channel
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'live_stream_comments',
        filter: `stream_id=eq.${streamId}`,
      },
      (payload) => {
        const row = payload.new as Partial<LiveStreamComment> | null;
        if (row?.id && row.body) {
          onComment(row as LiveStreamComment);
        }
      },
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Aktif yayın listesindeki tüm değişiklikleri dinler (ekleme/bitirme). */
export function subscribeLiveStreams(
  onChange: () => void,
): () => void {
  const channel = postgresChannel('live-streams-list');
  channel
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'live_streams' },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

// -----------------------------------------------------------------------------
// Aşama 4: çoklu konuk yayını — katılımcılar, davetler, katılım istekleri,
// yönetim devri. Tüm yetki kontrolleri `security definer` RPC'lerde.
// -----------------------------------------------------------------------------

export type LiveParticipantProfile = {
  id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified?: boolean;
};

export type LiveGuestEntry = LiveParticipantProfile & {
  /** live_stream_participants satır id'si (karar RPC'leri için). */
  participant_id: string;
  user_id: string;
  status: 'joined';
  joined_at: string | null;
};

export type LivePendingEntry = LiveParticipantProfile & {
  participant_id: string;
  user_id: string;
};

export type LiveParticipantsState = {
  host: LiveParticipantProfile | null;
  guests: LiveGuestEntry[];
  invited: LivePendingEntry[];
  requested: LivePendingEntry[];
};

type LiveParticipantsRaw = {
  host?: LiveParticipantProfile | null;
  guests?: (LiveParticipantProfile & {
    id: string;
    user_id: string;
    status: string;
    joined_at: string | null;
  })[];
  invited?: (LiveParticipantProfile & { id: string; user_id: string })[];
  requested?: (LiveParticipantProfile & { id: string; user_id: string })[];
};

/** Yayının katılımcı özeti: host + konuklar + bekleyen davet/istekler. */
export async function getLiveStreamParticipants(
  streamId: string,
): Promise<Result<LiveParticipantsState>> {
  const { data, error } = await supabase.rpc('live_stream_participants', {
    p_stream_id: streamId,
  });
  if (error) {
    return fail(appError('unknown'));
  }
  const raw = (data as LiveParticipantsRaw | null) ?? {};
  return ok({
    host: raw.host ?? null,
    guests: (raw.guests ?? []).map((row) => ({
      ...row,
      participant_id: row.id,
      status: 'joined' as const,
    })),
    invited: (raw.invited ?? []).map((row) => ({
      ...row,
      participant_id: row.id,
    })),
    requested: (raw.requested ?? []).map((row) => ({
      ...row,
      participant_id: row.id,
    })),
  });
}

/** Yayıncı bir kullanıcıyı konuk olarak davet eder. */
export async function inviteLiveGuest(
  streamId: string,
  userId: string,
): Promise<Result<null>> {
  const { error } = await supabase.rpc('live_stream_invite', {
    p_stream_id: streamId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

/** İzleyici yayına katılma isteği gönderir. */
export async function requestLiveJoin(streamId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('live_stream_join_request', {
    p_stream_id: streamId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

/**
 * Davet/istek kararını verir. Davetliyse yalnızca kendisi, istek için
 * yayıncı (veya yönetici) `p_accept` ile kabul/red yapar.
 */
export async function respondLiveParticipant(
  participantId: string,
  accept: boolean,
): Promise<Result<null>> {
  const { error } = await supabase.rpc('live_stream_participant_respond', {
    p_participant_id: participantId,
    p_accept: accept,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

/** Konuk ortak yayından ayrılır (kendi isteğiyle). */
export async function leaveLiveCoStream(streamId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('live_stream_leave', {
    p_stream_id: streamId,
  });
  // Zaten ayrılmışsa (not_a_guest) sorun değil; ekran yine de kapanır.
  if (error && !error.message.includes('not_a_guest')) {
    return fail(rpcError(error));
  }
  return ok(null);
}

/** Yayın yönetimini katılmış bir konuğa devreder; eski yayıncı konuk olur. */
export async function transferLiveHost(
  streamId: string,
  targetUserId: string,
): Promise<Result<LiveStream>> {
  const { data, error } = await supabase.rpc('live_stream_transfer_host', {
    p_stream_id: streamId,
    p_target_user_id: targetUserId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = data as LiveStream | null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok(row);
}

/** Katılımcı tablosundaki değişiklikleri dinler (davet/istek/katılım/ayrılma). */
export function subscribeLiveParticipants(
  streamId: string,
  onChange: () => void,
): () => void {
  const channel = postgresChannel('live-participants');
  channel
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'live_stream_participants',
        filter: `stream_id=eq.${streamId}`,
      },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
