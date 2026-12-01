// audio-room-mod: ses odası moderasyonu — LiveKit RoomService + DB.
//
// `live-stream-mod` ile aynı kalıp; fark yetki modeli: çağıran odanın
// owner'ı, aktif cohost'u veya platform admin'i olmalı. Hedef owner'a
// yalnızca admin dokunabilir; cohost'a yalnızca owner/admin.
//
// Aksiyonlar:
//   mute_mic / unmute_mic → LiveKit MutePublishedTrack ('microphone')
//   kick                  → RemoveParticipant + üyelik 'left' (yeniden
//                           katılabilir; ban yok)
//   ban                   → kind='room' ban + RemoveParticipant
//                           (yeniden katılamaz)
//
// DB tarafı service role REST ile yapılır; RPC'ler client'a açık
// moderasyon için ayrıca var (audio_room_kick/ban vs. LiveKit'e
// bağlı olmayan işlemler için).
//
// Gizli değerler: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
// (live-stream-token ile aynı).

type ModRequest = {
  room_id?: string;
  target_id?: string;
  action?: 'mute_mic' | 'unmute_mic' | 'kick' | 'ban';
  reason?: string;
};

type RoomRow = {
  id: string;
  owner_id: string;
  status: string;
  room_name: string;
};

type MemberRow = {
  id: string;
  user_id: string;
  seat: string;
  status: string;
};

const encoder = new TextEncoder();

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function base64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? encoder.encode(input) : input;
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function signJwt(payload: Record<string, unknown>, secret: string): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${header}.${body}`;
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function authenticatedUserId(request: Request): Promise<string | null> {
  const authorization = request.headers.get('Authorization');
  if (!authorization) {
    return null;
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  if (!supabaseUrl || !anonKey) {
    return null;
  }
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { Authorization: authorization, apikey: anonKey },
    });
    if (!response.ok) {
      return null;
    }
    const user = (await response.json()) as { id?: string };
    return user.id ?? null;
  } catch {
    return null;
  }
}

function serviceHeaders(): Record<string, string> {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  return { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
}

async function restGet(path: string): Promise<unknown[] | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      headers: serviceHeaders(),
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as unknown[];
  } catch {
    return null;
  }
}

async function fetchRoom(roomId: string): Promise<RoomRow | null> {
  const rows = await restGet(
    `audio_rooms?id=eq.${roomId}&select=id,owner_id,status,room_name&limit=1`,
  );
  return (rows?.[0] as RoomRow | undefined) ?? null;
}

async function fetchActiveMember(roomId: string, uid: string): Promise<MemberRow | null> {
  const rows = await restGet(
    `audio_room_members?room_id=eq.${roomId}&user_id=eq.${uid}` +
      `&status=eq.active&select=id,user_id,seat,status&order=created_at.desc&limit=1`,
  );
  return (rows?.[0] as MemberRow | undefined) ?? null;
}

async function isAdmin(uid: string): Promise<boolean> {
  const now = new Date().toISOString();
  const rows = await restGet(
    `user_role_assignments?user_id=eq.${uid}&role_key=in.(admin,super_admin)` +
      `&select=role_key,expires_at`,
  );
  const list = (rows ?? []) as { expires_at: string | null }[];
  return list.some((row) => row.expires_at === null || row.expires_at > now);
}

/** LiveKit RoomService Twirp çağrısı. */
async function roomServiceCall(method: string, body: Record<string, unknown>): Promise<Response | null> {
  const apiKey = (Deno.env.get('LIVEKIT_API_KEY') ?? '').trim();
  const apiSecret = (Deno.env.get('LIVEKIT_API_SECRET') ?? '').trim();
  const livekitUrl = (Deno.env.get('LIVEKIT_URL') ?? '').trim();
  if (!apiKey || !apiSecret || !livekitUrl) {
    return null;
  }
  const httpUrl = livekitUrl.replace(/^wss:/, 'https:').replace(/^ws:/, 'http:');
  const now = Math.floor(Date.now() / 1000);
  const serverToken = await signJwt(
    {
      iss: apiKey,
      sub: 'audio-room-mod',
      nbf: now - 10,
      exp: now + 60,
      video: { roomJoin: true, room: String(body.room ?? ''), roomAdmin: true },
    },
    apiSecret,
  );
  try {
    return await fetch(`${httpUrl}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${serverToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return null;
  }
}

async function removeParticipant(roomName: string, identity: string): Promise<boolean> {
  const response = await roomServiceCall('RemoveParticipant', {
    room: roomName,
    identity,
  });
  return response !== null && (response.ok || response.status === 404);
}

type RoomTrack = { sid?: string; type?: number; name?: string; muted?: boolean };
type RoomParticipant = { identity?: string; tracks?: RoomTrack[] };

/** Konuşmacının mikrofon izini sunucudan susturur/açar. */
async function setMicMuted(roomName: string, identity: string, muted: boolean): Promise<'ok' | 'no_track' | 'failed'> {
  const listResponse = await roomServiceCall('ListParticipants', { room: roomName });
  if (!listResponse?.ok) {
    return 'failed';
  }
  const list = (await listResponse.json()) as { participants?: RoomParticipant[] };
  const participant = (list.participants ?? []).find((item) => item.identity === identity);
  if (!participant) {
    return 'no_track';
  }
  const track = (participant.tracks ?? []).find(
    (item) => (item.name ?? '').toLowerCase() === 'microphone',
  );
  if (!track?.sid) {
    return 'no_track';
  }
  const response = await roomServiceCall('MutePublishedTrack', {
    room: roomName,
    identity,
    track_sid: track.sid,
    muted,
  });
  return response?.ok ? 'ok' : 'failed';
}

/** Üyelik satırını 'left' yapar (service role REST). */
async function markMemberLeft(roomId: string, userId: string): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const now = new Date().toISOString();
  const query = new URLSearchParams({
    room_id: `eq.${roomId}`,
    user_id: `eq.${userId}`,
    status: 'in.(active,invited)',
  });
  await fetch(`${supabaseUrl}/rest/v1/audio_room_members?${query.toString()}`, {
    method: 'PATCH',
    headers: {
      ...serviceHeaders(),
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({
      status: 'left',
      left_at: now,
      updated_at: now,
      hand_raised: false,
      invite_seat: null,
    }),
  }).catch(() => undefined);
}

/** kind='room' banı ekler (service role REST). */
async function insertRoomBan(roomId: string, userId: string, reason: string | null, bannedBy: string): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const now = new Date().toISOString();
  // Açık banları kapat.
  const closeQuery = new URLSearchParams({
    room_id: `eq.${roomId}`,
    user_id: `eq.${userId}`,
    kind: 'eq.room',
    or: `(expires_at.is.null,expires_at.gt.${now})`,
  });
  await fetch(`${supabaseUrl}/rest/v1/audio_room_bans?${closeQuery.toString()}`, {
    method: 'PATCH',
    headers: { ...serviceHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ expires_at: now }),
  }).catch(() => undefined);

  await fetch(`${supabaseUrl}/rest/v1/audio_room_bans`, {
    method: 'POST',
    headers: { ...serviceHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      room_id: roomId,
      user_id: userId,
      kind: 'room',
      reason,
      banned_by: bannedBy,
    }),
  }).catch(() => undefined);
}

/** Denetim kaydı (service role REST). */
async function insertEvent(roomId: string, actorId: string, action: string, targetId: string, meta: unknown): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  await fetch(`${supabaseUrl}/rest/v1/audio_room_events`, {
    method: 'POST',
    headers: { ...serviceHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      room_id: roomId,
      actor_id: actorId,
      action,
      target_id: targetId,
      meta,
    }),
  }).catch(() => undefined);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const uid = await authenticatedUserId(request);
  if (!uid) {
    return json({ error: 'unauthorized' }, 401);
  }

  let payload: ModRequest;
  try {
    payload = (await request.json()) as ModRequest;
  } catch {
    return json({ error: 'invalid_body' }, 400);
  }

  const roomId = (payload.room_id ?? '').trim();
  const targetId = (payload.target_id ?? '').trim();
  const action = payload.action;
  const reason = (payload.reason ?? '').trim().slice(0, 300) || null;

  if (!/^[0-9a-fA-F-]{36}$/.test(roomId) || !/^[0-9a-fA-F-]{36}$/.test(targetId)) {
    return json({ error: 'invalid_body' }, 400);
  }
  if (!['mute_mic', 'unmute_mic', 'kick', 'ban'].includes(action ?? '')) {
    return json({ error: 'invalid_action' }, 400);
  }
  if (targetId === uid) {
    return json({ error: 'cannot_target_self' }, 400);
  }

  const apiKey = (Deno.env.get('LIVEKIT_API_KEY') ?? '').trim();
  const apiSecret = (Deno.env.get('LIVEKIT_API_SECRET') ?? '').trim();
  const livekitUrl = (Deno.env.get('LIVEKIT_URL') ?? '').trim();
  if (!apiKey || !apiSecret || !livekitUrl) {
    return json({ error: 'livekit_not_configured' }, 503);
  }

  const room = await fetchRoom(roomId);
  if (!room || room.status !== 'live') {
    return json({ error: 'room_not_found' }, 404);
  }

  // Yetki: owner / aktif cohost / platform admin.
  const caller = await fetchActiveMember(roomId, uid);
  const callerIsMod =
    room.owner_id === uid ||
    (caller?.seat === 'cohost' && caller.status === 'active') ||
    (await isAdmin(uid));
  if (!callerIsMod) {
    return json({ error: 'not_allowed' }, 403);
  }

  const target = await fetchActiveMember(roomId, targetId);
  if (!target) {
    return json({ error: 'target_not_found' }, 404);
  }
  // Hedef owner'a yalnızca admin dokunabilir.
  if (room.owner_id === targetId && !(await isAdmin(uid))) {
    return json({ error: 'cannot_target_owner' }, 400);
  }
  // Hedef cohost'a yalnızca owner veya admin dokunabilir.
  if (target.seat === 'cohost' && room.owner_id !== uid && !(await isAdmin(uid))) {
    return json({ error: 'not_allowed' }, 403);
  }

  if (action === 'mute_mic' || action === 'unmute_mic') {
    if (!['owner', 'cohost', 'speaker'].includes(target.seat)) {
      return json({ error: 'not_on_stage' }, 400);
    }
    const muted = action === 'mute_mic';
    const result = await setMicMuted(room.room_name, targetId, muted);
    if (result === 'no_track') {
      return json({ error: 'no_track' }, 404);
    }
    if (result === 'failed') {
      return json({ error: 'media_failed' }, 502);
    }
    // DB'deki mic_muted bayrağını da güncelle (UI + token metadata için).
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const memberQuery = new URLSearchParams({
      room_id: `eq.${roomId}`,
      user_id: `eq.${targetId}`,
      status: 'eq.active',
    });
    await fetch(`${supabaseUrl}/rest/v1/audio_room_members?${memberQuery.toString()}`, {
      method: 'PATCH',
      headers: { ...serviceHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ mic_muted: muted, updated_at: new Date().toISOString() }),
    }).catch(() => undefined);
    await insertEvent(roomId, uid, muted ? 'mic_muted' : 'mic_unmuted', targetId, {});
    return json({ ok: true, action });
  }

  if (action === 'kick' || action === 'ban') {
    const removed = await removeParticipant(room.room_name, targetId);
    if (!removed) {
      return json({ error: 'remove_failed' }, 502);
    }
    await markMemberLeft(roomId, targetId);
    if (action === 'ban') {
      await insertRoomBan(roomId, targetId, reason ?? 'Odadan engellendi', uid);
    }
    await insertEvent(roomId, uid, action === 'ban' ? 'member_banned' : 'member_kicked', targetId, {
      reason,
      seat: target.seat,
    });
    return json({ ok: true, action });
  }

  return json({ error: 'invalid_action' }, 400);
});
