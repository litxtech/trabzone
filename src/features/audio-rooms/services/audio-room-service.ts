import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { postgresChannel } from '@/services/supabase/realtime';
import { fail, ok, type Result } from '@/utils/result';

import type {
  AudioRoom,
  AudioRoomCard,
  AudioRoomChatMessage,
  AudioRoomDetail,
  AudioRoomListenersPage,
  AudioRoomPoll,
  AudioRoomSeat,
  AudioRoomState,
} from '../types';

function asRow<T>(data: unknown): T | null {
  const row = data as T | null;
  return row ?? null;
}

/** Ses odası oluşturur; oda adı sunucuda üretilir. */
export async function createAudioRoom(input: {
  title: string;
  roomType: 'public' | 'followers' | 'private';
  description?: string;
}): Promise<Result<AudioRoom>> {
  const { data, error } = await supabase.rpc('audio_room_create', {
    p_title: input.title.trim(),
    p_room_type: input.roomType,
    p_description: input.description?.trim() || null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = asRow<AudioRoom>(data);
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok(row);
}

/** Odayı sonlandırır (sahip veya admin). */
export async function endAudioRoom(roomId: string): Promise<Result<AudioRoom>> {
  const { data, error } = await supabase.rpc('audio_room_end', { p_room_id: roomId });
  if (error) {
    return fail(rpcError(error));
  }
  const row = asRow<AudioRoom>(data);
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok(row);
}

/** Keşfedilebilir aktif odalar (public + takip edilenlerin followers odaları). */
export async function listActiveAudioRooms(): Promise<Result<AudioRoomCard[]>> {
  const { data, error } = await supabase.rpc('audio_room_active');
  if (error) {
    return fail(appError('unknown'));
  }
  return ok((data as AudioRoomCard[] | null) ?? []);
}

/** Katılmadan önce oda önizlemesi. */
export async function getAudioRoomDetail(roomId: string): Promise<Result<AudioRoomDetail>> {
  const { data, error } = await supabase.rpc('audio_room_detail', { p_room_id: roomId });
  if (error) {
    return fail(rpcError(error));
  }
  const row = asRow<AudioRoomDetail>(data);
  if (!row?.id) {
    return fail(appError('not_found', 'Oda bulunamadı.'));
  }
  return ok(row);
}

/** Odaya katılır (tek oda kuralı sunucuda uygulanır). */
export async function joinAudioRoom(roomId: string): Promise<Result<{ member: unknown; rejoined: boolean }>> {
  const { data, error } = await supabase.rpc('audio_room_join', { p_room_id: roomId });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data as { member?: unknown; rejoined?: boolean } | null) ?? {};
  return ok({ member: row.member, rejoined: Boolean(row.rejoined) });
}

/** Odadan ayrılır; sahip ayrılırsa liderlik devri sunucuda denenir. */
export async function leaveAudioRoom(roomId: string): Promise<Result<unknown>> {
  const { data, error } = await supabase.rpc('audio_room_leave', { p_room_id: roomId });
  if (error) {
    // Zaten odada değilsek sorun değil.
    if (error.message.includes('not_in_room')) {
      return ok(null);
    }
    return fail(rpcError(error));
  }
  return ok(data);
}

/** Kalp atışı + liderlik devri lazy sweep tetikleyicisi. */
export async function audioRoomHeartbeat(roomId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_heartbeat', { p_room_id: roomId });
  return error ? fail(rpcError(error)) : ok(null);
}

/** Oda ekranı için tam durum özeti. */
export async function getAudioRoomState(roomId: string): Promise<Result<AudioRoomState>> {
  const { data, error } = await supabase.rpc('audio_room_state', { p_room_id: roomId });
  if (error) {
    return fail(rpcError(error));
  }
  const row = asRow<AudioRoomState>(data);
  if (!row?.room?.id) {
    return fail(appError('not_found', 'Oda bulunamadı.'));
  }
  return ok(row);
}

/** Dinleyici listesi (sayfalı). */
export async function listAudioRoomListeners(
  roomId: string,
  offset = 0,
  limit = 50,
): Promise<Result<AudioRoomListenersPage>> {
  const { data, error } = await supabase.rpc('audio_room_listeners', {
    p_room_id: roomId,
    p_offset: offset,
    p_limit: limit,
  });
  if (error) {
    return fail(appError('unknown'));
  }
  const row = (data as Partial<AudioRoomListenersPage> | null) ?? {};
  return ok({ total: row.total ?? 0, items: row.items ?? [] });
}

// ---------------------------------------------------------------------------
// Sahne yönetimi
// ---------------------------------------------------------------------------

export async function raiseHand(roomId: string, raise: boolean): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_hand_raise', {
    p_room_id: roomId,
    p_raise: raise,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

/** Dinleyicinin boş koltuğa dokunması: 'open' modda anında konuşmacı,
 *  'approval' modda modlara istek. Dönen `requested` istemin mod onayı
 *  beklediğini gösterir. */
export async function claimSeat(
  roomId: string,
): Promise<Result<{ seat: AudioRoomSeat; requested: boolean }>> {
  const { data, error } = await supabase.rpc('audio_room_claim_seat', {
    p_room_id: roomId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data as { seat?: AudioRoomSeat; requested?: boolean } | null) ?? null;
  return ok({ seat: row?.seat ?? 'listener', requested: Boolean(row?.requested) });
}

/** Oda koltuk modu: 'open' (izinsiz) | 'approval' (izinli). Yalnızca mod. */
export async function setRoomSeatMode(
  roomId: string,
  mode: 'open' | 'approval',
): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_set_seat_mode', {
    p_room_id: roomId,
    p_mode: mode,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function inviteSpeaker(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_speaker_invite', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function respondSpeakerInvite(roomId: string, accept: boolean): Promise<Result<AudioRoomSeat>> {
  const { data, error } = await supabase.rpc('audio_room_speaker_respond', {
    p_room_id: roomId,
    p_accept: accept,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const seat = (data as { seat?: AudioRoomSeat } | null)?.seat ?? 'listener';
  return ok(seat);
}

export async function decideSpeakerRequest(
  roomId: string,
  userId: string,
  accept: boolean,
): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_speaker_decide', {
    p_room_id: roomId,
    p_user_id: userId,
    p_accept: accept,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function stepDownFromStage(roomId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_step_down', { p_room_id: roomId });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function removeSpeaker(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_remove_speaker', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function assignCohost(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_assign_cohost', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function removeCohost(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_remove_cohost', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function kickMember(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_kick', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function banMember(roomId: string, userId: string, reason?: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_ban', {
    p_room_id: roomId,
    p_user_id: userId,
    p_reason: reason?.trim() || null,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function unbanMember(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_unban', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

// ---------------------------------------------------------------------------
// Yasaklılar listesi (moderatör)
// ---------------------------------------------------------------------------

export type AudioRoomBannedUser = {
  user_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  reason: string | null;
  banned_at: string;
  expires_at: string | null;
};

/** Odadan yasaklanmış kullanıcılar (kind='room', süresi dolmamış). */
export async function listAudioRoomBans(roomId: string): Promise<Result<AudioRoomBannedUser[]>> {
  const { data, error } = await supabase.rpc('audio_room_bans_list', {
    p_room_id: roomId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as AudioRoomBannedUser[] | null) ?? []);
}

/** Moderatör dinleyiyi doğrudan konuşmacı koltuğuna oturtur (onaysız). */
export async function seatSpeaker(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_seat_user', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function muteMemberMic(roomId: string, userId: string, muted: boolean): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_set_mic_muted', {
    p_room_id: roomId,
    p_user_id: userId,
    p_muted: muted,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function leadershipClaim(roomId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_leadership_claim', { p_room_id: roomId });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function leadershipRespond(roomId: string, accept: boolean): Promise<Result<boolean>> {
  const { data, error } = await supabase.rpc('audio_room_leadership_respond', {
    p_room_id: roomId,
    p_accept: accept,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(Boolean((data as { accepted?: boolean } | null)?.accepted));
}

export async function inviteToRoom(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_invite', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function declineRoomInvite(roomId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_invite_decline', { p_room_id: roomId });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function setRoomType(roomId: string, roomType: 'public' | 'followers' | 'private'): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_set_type', {
    p_room_id: roomId,
    p_room_type: roomType,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function updateRoomInfo(
  roomId: string,
  info: { title?: string; description?: string },
): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_update_info', {
    p_room_id: roomId,
    p_title: info.title ?? null,
    p_description: info.description ?? null,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

// ---------------------------------------------------------------------------
// Sohbet
// ---------------------------------------------------------------------------

export async function sendRoomChat(
  roomId: string,
  body: string,
  replyTo?: string | null,
): Promise<Result<AudioRoomChatMessage>> {
  const { data, error } = await supabase.rpc('audio_room_chat_add', {
    p_room_id: roomId,
    p_body: body,
    p_reply_to: replyTo ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = asRow<AudioRoomChatMessage>(data);
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok(row);
}

/** Oturum bazlı görünür mesajlar (sunucu joined_at filtresi uygular). */
export async function listRoomChat(
  roomId: string,
  before?: string | null,
  limit = 50,
): Promise<Result<AudioRoomChatMessage[]>> {
  const { data, error } = await supabase.rpc('audio_room_chat_list', {
    p_room_id: roomId,
    p_before: before ?? null,
    p_limit: limit,
  });
  if (error) {
    return fail(appError('unknown'));
  }
  return ok((data as AudioRoomChatMessage[] | null) ?? []);
}

export async function deleteRoomChatMessage(roomId: string, messageId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_chat_delete', {
    p_room_id: roomId,
    p_message_id: messageId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function pinRoomChatMessage(roomId: string, messageId: string, pinned: boolean): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_chat_pin', {
    p_room_id: roomId,
    p_message_id: messageId,
    p_pinned: pinned,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export type ChatMuteMinutes = 5 | 15 | 60 | null;

export async function muteRoomChat(
  roomId: string,
  userId: string,
  minutes: ChatMuteMinutes,
): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_chat_mute', {
    p_room_id: roomId,
    p_user_id: userId,
    p_minutes: minutes,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function unmuteRoomChat(roomId: string, userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_chat_unmute', {
    p_room_id: roomId,
    p_user_id: userId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

// ---------------------------------------------------------------------------
// Anket
// ---------------------------------------------------------------------------

export async function createRoomPoll(input: {
  roomId: string;
  question: string;
  options: string[];
  minutes?: number | null;
}): Promise<Result<{ id: string }>> {
  const { data, error } = await supabase.rpc('audio_room_poll_create', {
    p_room_id: input.roomId,
    p_question: input.question.trim(),
    p_options: input.options.map((option) => option.trim()).filter(Boolean),
    p_minutes: input.minutes ?? 10,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data as { id?: string } | null) ?? null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok({ id: row.id });
}

export async function voteRoomPoll(roomId: string, pollId: string, optionId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_poll_vote', {
    p_room_id: roomId,
    p_poll_id: pollId,
    p_option_id: optionId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function closeRoomPoll(roomId: string, pollId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_poll_close', {
    p_room_id: roomId,
    p_poll_id: pollId,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export async function getRoomPollResult(roomId: string, pollId: string): Promise<Result<AudioRoomPoll | null>> {
  const { data, error } = await supabase.rpc('audio_room_poll_result', {
    p_room_id: roomId,
    p_poll_id: pollId,
  });
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as AudioRoomPoll | null) ?? null);
}

// ---------------------------------------------------------------------------
// Şikayet
// ---------------------------------------------------------------------------

export type AudioRoomReportCategory =
  | 'inappropriate'
  | 'harassment'
  | 'hate'
  | 'violence'
  | 'sexual'
  | 'spam'
  | 'other';

export async function reportAudioRoom(input: {
  roomId: string;
  category: AudioRoomReportCategory;
  description?: string;
  subjectId?: string | null;
}): Promise<Result<{ id: string }>> {
  const { data, error } = await supabase.rpc('audio_room_report_add', {
    p_room_id: input.roomId,
    p_category: input.category,
    p_description: input.description?.trim() || null,
    p_subject_id: input.subjectId ?? null,
  });
  if (error) {
    return fail(rpcError(error));
  }
  const row = (data as { id?: string } | null) ?? null;
  if (!row?.id) {
    return fail(appError('unknown'));
  }
  return ok({ id: row.id });
}

// ---------------------------------------------------------------------------
// Realtime abonelikleri
// ---------------------------------------------------------------------------

/** Oda listesindeki tüm değişiklikleri dinler (keşif + feed rayı). */
export function subscribeAudioRooms(onChange: () => void): () => void {
  const channel = postgresChannel('audio-rooms-list');
  channel
    .on('postgres_changes', { event: '*', schema: 'public', table: 'audio_rooms' }, onChange)
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Tek oda kaydındaki değişimleri dinler (durum/başlık/tür/sayaç). */
export function subscribeAudioRoom(roomId: string, onChange: () => void): () => void {
  const channel = postgresChannel('audio-room');
  channel
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'audio_rooms', filter: `id=eq.${roomId}` },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Üyelik değişimlerini dinler (katılım/ayrılma/koltuk/elde kaldırma). */
export function subscribeAudioRoomMembers(roomId: string, onChange: () => void): () => void {
  const channel = postgresChannel('audio-room-members');
  channel
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'audio_room_members',
        filter: `room_id=eq.${roomId}`,
      },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Yeni sohbet mesajlarını dinler; RLS oturum görünürlüğünü zaten uygular. */
export function subscribeAudioRoomChat(
  roomId: string,
  onMessage: (message: AudioRoomChatMessage) => void,
): () => void {
  const channel = postgresChannel('audio-room-chat');
  channel
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'audio_room_chat_messages',
        filter: `room_id=eq.${roomId}`,
      },
      (payload) => {
        const row = payload.new as Partial<AudioRoomChatMessage> | null;
        if (row?.id && row.body && !row.deleted_at) {
          onMessage(row as AudioRoomChatMessage);
        }
      },
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Anket değişimlerini dinler (oluşturma/oy/kapama). Oylar anonim olduğundan
 *  poll_votes yayınlanmaz; oy trigger'ı polls.version'ı artırır ve UPDATE
 *  olayı buraya düşer — sonuçlar poll_state RPC'siyle tazelenir. */
export function subscribeAudioRoomPolls(roomId: string, onChange: () => void): () => void {
  const channel = postgresChannel('audio-room-polls');
  channel
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'audio_room_polls', filter: `room_id=eq.${roomId}` },
      onChange,
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

// ---------------------------------------------------------------------------
// Kişi arama (oda daveti için)
// ---------------------------------------------------------------------------

export type AudioRoomInviteCandidate = {
  id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified: boolean;
};

/** Kullanıcı adıyla üye arar (özel oda daveti / kişi seçimi). */
export async function searchAudioRoomInvitees(
  query: string,
  limit = 15,
): Promise<Result<AudioRoomInviteCandidate[]>> {
  const term = query.trim().replace(/^@/, '');
  if (term.length < 2) {
    return ok([]);
  }
  const { data, error } = await supabase
    .from('profiles')
    .select('id,username,first_name,last_name,avatar_path,is_verified')
    .eq('account_status', 'active')
    .ilike('username', `%${term}%`)
    .limit(limit);
  if (error) {
    return fail(appError('unknown'));
  }
  return ok((data as AudioRoomInviteCandidate[] | null) ?? []);
}

// ---------------------------------------------------------------------------
// Engellenen kullanıcılar (sohbet/ses gizleme)
// ---------------------------------------------------------------------------

/** Kullanıcının engellediği kullanıcı id'leri (mesaj gizleme için). */
export async function fetchBlockedUserIds(): Promise<Result<string[]>> {
  const { data: sessionData } = await supabase.auth.getSession();
  const uid = sessionData.session?.user?.id;
  if (!uid) {
    return ok([]);
  }
  const { data, error } = await supabase
    .from('user_blocks')
    .select('blocked_id')
    .eq('blocker_id', uid);
  if (error) {
    return fail(appError('unknown'));
  }
  return ok(((data ?? []) as { blocked_id: string }[]).map((row) => row.blocked_id));
}
