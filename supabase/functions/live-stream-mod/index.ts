// live-stream-mod: yayıncı (veya yönetici) adına canlı yayın moderasyonu.
//
// İstemci "kick attım" diyemez: bu function çağıranın o yayının host'u
// (veya admin) olduğunu doğrular, ban kaydını service role ile yazar ve
// LiveKit RoomService RemoveParticipant ile katılımcıyı odadan atar.
// Ban satırı `live_stream_bans`'e düştüğü için token/comment RPC'leri
// aynı kullanıcıyı tekrar içeri almaz — yetkisiz istemci bypass edemez.
//
// Aksiyonlar:
//   kick          → odadan at + kind='stream' ban (yeniden katılamaz)
//   ban_stream    → kind='stream' ban + odadan at (özel gerekçe ile)
//   ban_comment   → kind='comment' ban (yayında kalır, yorum yapamaz)
//   remove_guest  → konuğu odadan atar, katılımcı satırını 'left' yapar
//                   (ban yok; yeniden davet edilebilir)
//   mute_mic / unmute_mic / mute_cam / unmute_cam
//                 → LiveKit MutePublishedTrack ile konuk izini susturur/açar
//
// Gizli değerler: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
// (livekit-token ile aynı).

type ModRequest = {
  stream_id?: string;
  target_id?: string;
  action?:
    | 'kick'
    | 'ban_stream'
    | 'ban_comment'
    | 'remove_guest'
    | 'mute_mic'
    | 'unmute_mic'
    | 'mute_cam'
    | 'unmute_cam';
  reason?: string;
};

type StreamRow = {
  id: string;
  host_id: string;
  status: string;
  room_name: string;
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

async function fetchStream(streamId: string): Promise<StreamRow | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const query = new URLSearchParams({
    id: `eq.${streamId}`,
    select: 'id,host_id,status,room_name',
    limit: '1',
  });
  const response = await fetch(`${supabaseUrl}/rest/v1/live_streams?${query.toString()}`, {
    headers: serviceHeaders(),
  });
  if (!response.ok) {
    return null;
  }
  const rows = (await response.json()) as StreamRow[];
  return rows[0] ?? null;
}

/** Bearer JWT yükünden `session_id` claim'ini okur (imza gateway'de doğrulanır). */
function jwtSessionId(authorization: string | null): string | null {
  if (!authorization) {
    return null;
  }
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }
  try {
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) {
      b64 += '=';
    }
    const payload = JSON.parse(atob(b64)) as { session_id?: unknown };
    return typeof payload.session_id === 'string' ? payload.session_id : null;
  } catch {
    return null;
  }
}

async function isAdmin(uid: string, sessionId: string | null): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const now = new Date().toISOString();
  const query = new URLSearchParams({
    user_id: `eq.${uid}`,
    role_key: 'in.(admin,super_admin,moderator)',
    select: 'role_key,expires_at',
  });
  try {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/user_role_assignments?${query.toString()}`,
      { headers: serviceHeaders() },
    );
    if (!response.ok) {
      return false;
    }
    const rows = (await response.json()) as { expires_at: string | null }[];
    if (!rows.some((row) => row.expires_at === null || row.expires_at > now)) {
      return false;
    }
    // Güvenlik Merkezi'nden iptal edilen oturumlar yetki kullanamaz.
    if (sessionId) {
      const sessQuery = new URLSearchParams({
        session_id: `eq.${sessionId}`,
        revoked_at: 'not.is.null',
        select: 'id',
        limit: '1',
      });
      const sessResponse = await fetch(
        `${supabaseUrl}/rest/v1/admin_sessions?${sessQuery.toString()}`,
        { headers: serviceHeaders() },
      );
      if (sessResponse.ok) {
        const sessRows = (await sessResponse.json()) as unknown[];
        if (sessRows.length > 0) {
          return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Aktif (expires_at boş veya gelecekte) aynı türde ban var mı? */
async function hasActiveBan(streamId: string, userId: string, kind: string): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const now = new Date().toISOString();
  const query = new URLSearchParams({
    stream_id: `eq.${streamId}`,
    user_id: `eq.${userId}`,
    kind: `eq.${kind}`,
    select: 'id',
    limit: '1',
    or: `(expires_at.is.null,expires_at.gt.${now})`,
  });
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/live_stream_bans?${query.toString()}`, {
      headers: serviceHeaders(),
    });
    if (!response.ok) {
      return false;
    }
    const rows = (await response.json()) as unknown[];
    return rows.length > 0;
  } catch {
    return false;
  }
}

async function insertBan(
  streamId: string,
  userId: string,
  kind: 'stream' | 'comment',
  reason: string | null,
  bannedBy: string,
): Promise<boolean> {
  if (await hasActiveBan(streamId, userId, kind)) {
    return true;
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const response = await fetch(`${supabaseUrl}/rest/v1/live_stream_bans`, {
    method: 'POST',
    headers: { ...serviceHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      stream_id: streamId,
      user_id: userId,
      kind,
      reason,
      banned_by: bannedBy,
    }),
  });
  return response.ok;
}

/** LiveKit RoomService Twirp çağrısı ( RemoveParticipant, ListParticipants, MutePublishedTrack ). */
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
      sub: 'live-stream-mod',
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

/** LiveKit RoomService RemoveParticipant: katılımcıyı odadan atar. */
async function removeParticipant(roomName: string, identity: string): Promise<boolean> {
  const response = await roomServiceCall('RemoveParticipant', {
    room: roomName,
    identity,
  });
  // 404 = katılımcı zaten odada değil; bu başarı sayılır.
  return response !== null && (response.ok || response.status === 404);
}

type RoomTrack = { sid?: string; type?: number; name?: string; muted?: boolean };
type RoomParticipant = { identity?: string; tracks?: RoomTrack[] };

/**
 * Konuk izini (mikrofon/kamera) sunucu tarafında susturur veya açar.
 * livekit-client izleri 'microphone'/'camera' adıyla yayınlar.
 */
async function setGuestMedia(
  roomName: string,
  identity: string,
  media: 'mic' | 'camera',
  muted: boolean,
): Promise<'ok' | 'no_track' | 'failed'> {
  const listResponse = await roomServiceCall('ListParticipants', { room: roomName });
  if (!listResponse?.ok) {
    return 'failed';
  }
  const list = (await listResponse.json()) as { participants?: RoomParticipant[] };
  const participant = (list.participants ?? []).find((item) => item.identity === identity);
  if (!participant) {
    return 'no_track';
  }
  const wantedNames = media === 'mic' ? ['microphone', 'mic'] : ['camera'];
  const track = (participant.tracks ?? []).find((item) =>
    wantedNames.includes((item.name ?? '').toLowerCase()),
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

/** Konuk ayrıldığında DB katılımcı satırını 'left' yapar (service role REST). */
async function markParticipantLeft(streamId: string, userId: string): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const now = new Date().toISOString();
  const query = new URLSearchParams({
    stream_id: `eq.${streamId}`,
    user_id: `eq.${userId}`,
    status: 'eq.joined',
  });
  await fetch(`${supabaseUrl}/rest/v1/live_stream_participants?${query.toString()}`, {
    method: 'PATCH',
    headers: {
      ...serviceHeaders(),
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify({ status: 'left', left_at: now, updated_at: now }),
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
  const sessionId = jwtSessionId(request.headers.get('Authorization'));

  let payload: ModRequest;
  try {
    payload = (await request.json()) as ModRequest;
  } catch {
    return json({ error: 'invalid_body' }, 400);
  }

  const streamId = (payload.stream_id ?? '').trim();
  const targetId = (payload.target_id ?? '').trim();
  const action = payload.action;
  const reason = (payload.reason ?? '').trim().slice(0, 300) || null;

  if (!/^[0-9a-fA-F-]{36}$/.test(streamId) || !/^[0-9a-fA-F-]{36}$/.test(targetId)) {
    return json({ error: 'invalid_body' }, 400);
  }
  const validActions = [
    'kick',
    'ban_stream',
    'ban_comment',
    'remove_guest',
    'mute_mic',
    'unmute_mic',
    'mute_cam',
    'unmute_cam',
  ];
  if (!validActions.includes(action ?? '')) {
    return json({ error: 'invalid_action' }, 400);
  }
  if (targetId === uid) {
    return json({ error: 'cannot_target_self' }, 400);
  }

  const stream = await fetchStream(streamId);
  if (!stream) {
    return json({ error: 'stream_not_found' }, 404);
  }

  const allowed = stream.host_id === uid || (await isAdmin(uid, sessionId));
  if (!allowed) {
    return json({ error: 'not_allowed' }, 403);
  }
  // Yayıncının kendisi hedef olamaz (host_id kontrolü de var ama açık olsun).
  if (targetId === stream.host_id) {
    return json({ error: 'cannot_target_host' }, 400);
  }

  // --- Konuk medyası: susturma/açma ve yayından çıkarma (ban'sız) -----------
  if (action === 'remove_guest' || action.startsWith('mute_') || action.startsWith('unmute_')) {
    if (action === 'remove_guest') {
      const removed = await removeParticipant(stream.room_name, targetId);
      if (!removed) {
        return json({ error: 'remove_failed' }, 502);
      }
      await markParticipantLeft(streamId, targetId);
      return json({ ok: true, action, kind: 'guest' });
    }

    const media = action.endsWith('_mic') ? 'mic' : 'camera';
    const muted = action.startsWith('mute_');
    const result = await setGuestMedia(stream.room_name, targetId, media, muted);
    if (result === 'no_track') {
      return json({ error: 'no_track' }, 404);
    }
    if (result === 'failed') {
      return json({ error: 'media_failed' }, 502);
    }
    return json({ ok: true, action, kind: 'guest' });
  }

  const kind = action === 'ban_comment' ? 'comment' : 'stream';
  const banReason =
    reason ??
    (action === 'kick'
      ? 'Yayından çıkarıldı'
      : action === 'ban_stream'
        ? 'Yayında engellendi'
        : 'Yorumları engellendi');

  const banned = await insertBan(streamId, targetId, kind, banReason, uid);
  if (!banned) {
    return json({ error: 'ban_failed' }, 500);
  }

  // stream ban'larında katılımcı odadan anında atılır; comment ban'da kalır.
  if (kind === 'stream') {
    const removed = await removeParticipant(stream.room_name, targetId);
    if (!removed) {
      // Ban kaydı duruyor; token zaten verilmez, yeniden katılım mümkün değil.
      return json({ error: 'remove_failed' }, 502);
    }
  }

  return json({ ok: true, action, kind });
});
