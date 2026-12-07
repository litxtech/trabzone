// konsey-mod: KONSEY topluluğunda yetkili moderasyon.
//
// Tek genel topluluk olduğu için oda/host kavramı yok; yetki yalnızca
// admin / super_admin / moderator rolüne sahip hesaplardadır ve her
// çağrıda `user_role_assignments` üzerinden yeniden doğrulanır.
// Ban kayıtları `konsey_bans`'e service role ile yazılır — 'join' banı
// konsey-token'da, 'speak' banı konsey_floor_acquire'da engellenir;
// yetkisiz istemci bypass edemez.
//
// Aksiyonlar:
//   cut_speech   → anlık susturma: söz hakkı silinir + LiveKit mic izi
//                  sunucuda kapatılır (kullanıcı toplulukta kalır)
//   ban_speak    → kind='speak' ban + cut_speech (dinler, konuşamaz)
//   unban_speak  → aktif 'speak' banlarını kaldırır
//   kick         → topluluktan çıkar: üye + söz satırı silinir, LiveKit
//                  RemoveParticipant (ban yok; yeniden katılabilir)
//   ban_join     → kind='join' ban + kick (konseye giremez)
//   unban_join   → aktif 'join' banlarını kaldırır
//
// Gizli değerler: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
// (livekit-token ile aynı).

type ModRequest = {
  target_id?: string;
  action?:
    | 'cut_speech'
    | 'ban_speak'
    | 'unban_speak'
    | 'kick'
    | 'ban_join'
    | 'unban_join';
  reason?: string;
};

const KONSEY_ROOM = 'konsey-main';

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

/** Üyenin toplulukta aktif kaydı var mı (hedefin odada olup olmadığı). */
async function isMember(userId: string): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const query = new URLSearchParams({ user_id: `eq.${userId}`, select: 'user_id', limit: '1' });
  const response = await fetch(`${supabaseUrl}/rest/v1/konsey_members?${query.toString()}`, {
    headers: serviceHeaders(),
  }).catch(() => null);
  if (!response?.ok) {
    return false;
  }
  const rows = (await response.json()) as unknown[];
  return rows.length > 0;
}

/** Söz hakkı, kuyruk ve üyelik satırlarını service role ile siler. */
async function deleteRows(
  table: 'konsey_floor' | 'konsey_floor_queue' | 'konsey_members',
  userId: string,
): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const query = new URLSearchParams({ user_id: `eq.${userId}` });
  await fetch(`${supabaseUrl}/rest/v1/${table}?${query.toString()}`, {
    method: 'DELETE',
    headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
  }).catch(() => undefined);
}

async function hasActiveBan(userId: string, kind: 'join' | 'speak'): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const now = new Date().toISOString();
  const query = new URLSearchParams({
    user_id: `eq.${userId}`,
    kind: `eq.${kind}`,
    select: 'id',
    limit: '1',
    or: `(expires_at.is.null,expires_at.gt.${now})`,
  });
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/konsey_bans?${query.toString()}`, {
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
  userId: string,
  kind: 'join' | 'speak',
  reason: string | null,
  bannedBy: string,
): Promise<boolean> {
  if (await hasActiveBan(userId, kind)) {
    return true;
  }
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const response = await fetch(`${supabaseUrl}/rest/v1/konsey_bans`, {
    method: 'POST',
    headers: { ...serviceHeaders(), 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ user_id: userId, kind, reason, banned_by: bannedBy }),
  });
  return response.ok;
}

/** Aktif banları siler (unban_* işlemleri). */
async function clearBans(userId: string, kind: 'join' | 'speak'): Promise<void> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const query = new URLSearchParams({ user_id: `eq.${userId}`, kind: `eq.${kind}` });
  await fetch(`${supabaseUrl}/rest/v1/konsey_bans?${query.toString()}`, {
    method: 'DELETE',
    headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
  }).catch(() => undefined);
}

/** LiveKit RoomService Twirp çağrısı (RemoveParticipant, ListParticipants, MutePublishedTrack). */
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
      sub: 'konsey-mod',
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

async function removeParticipant(identity: string): Promise<boolean> {
  const response = await roomServiceCall('RemoveParticipant', {
    room: KONSEY_ROOM,
    identity,
  });
  // 404 = katılımcı zaten odada değil; bu başarı sayılır.
  return response !== null && (response.ok || response.status === 404);
}

type RoomTrack = { sid?: string; type?: number; name?: string; muted?: boolean };
type RoomParticipant = { identity?: string; tracks?: RoomTrack[] };

/** Mikrofon izini sunucu tarafında susturur. İz yoksa söz zaten kesiktir. */
async function muteMic(identity: string): Promise<'ok' | 'no_track' | 'failed'> {
  const listResponse = await roomServiceCall('ListParticipants', { room: KONSEY_ROOM });
  if (!listResponse?.ok) {
    return 'failed';
  }
  const list = (await listResponse.json()) as { participants?: RoomParticipant[] };
  const participant = (list.participants ?? []).find((item) => item.identity === identity);
  if (!participant) {
    return 'no_track';
  }
  const track = (participant.tracks ?? []).find((item) =>
    ['microphone', 'mic'].includes((item.name ?? '').toLowerCase()),
  );
  if (!track?.sid) {
    return 'no_track';
  }
  const response = await roomServiceCall('MutePublishedTrack', {
    room: KONSEY_ROOM,
    identity,
    track_sid: track.sid,
    muted: true,
  });
  return response?.ok ? 'ok' : 'failed';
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

  const targetId = (payload.target_id ?? '').trim();
  const action = payload.action;
  const reason = (payload.reason ?? '').trim().slice(0, 300) || null;

  if (!/^[0-9a-fA-F-]{36}$/.test(targetId)) {
    return json({ error: 'invalid_body' }, 400);
  }
  const validActions = [
    'cut_speech',
    'ban_speak',
    'unban_speak',
    'kick',
    'ban_join',
    'unban_join',
  ];
  if (!validActions.includes(action ?? '')) {
    return json({ error: 'invalid_action' }, 400);
  }
  if (targetId === uid) {
    return json({ error: 'cannot_target_self' }, 400);
  }
  if (!(await isAdmin(uid, sessionId))) {
    return json({ error: 'not_allowed' }, 403);
  }

  switch (action) {
    case 'cut_speech': {
      await deleteRows('konsey_floor', targetId);
      await deleteRows('konsey_floor_queue', targetId);
      const muted = await muteMic(targetId);
      if (muted === 'failed') {
        return json({ error: 'media_failed' }, 502);
      }
      return json({ ok: true, action, kind: muted === 'ok' ? 'mic' : 'floor' });
    }

    case 'kick': {
      const removed = await removeParticipant(targetId);
      if (!removed) {
        return json({ error: 'remove_failed' }, 502);
      }
      await deleteRows('konsey_floor', targetId);
      await deleteRows('konsey_floor_queue', targetId);
      await deleteRows('konsey_members', targetId);
      return json({ ok: true, action, kind: 'member' });
    }

    case 'ban_speak': {
      const banned = await insertBan(
        targetId,
        'speak',
        reason ?? 'Konseyde konuşması engellendi',
        uid,
      );
      if (!banned) {
        return json({ error: 'ban_failed' }, 500);
      }
      await deleteRows('konsey_floor', targetId);
      await deleteRows('konsey_floor_queue', targetId);
      await muteMic(targetId);
      return json({ ok: true, action, kind: 'speak' });
    }

    case 'unban_speak': {
      await clearBans(targetId, 'speak');
      return json({ ok: true, action, kind: 'speak' });
    }

    case 'ban_join': {
      const banned = await insertBan(
        targetId,
        'join',
        reason ?? 'Konseyden engellendi',
        uid,
      );
      if (!banned) {
        return json({ error: 'ban_failed' }, 500);
      }
      const removed = await removeParticipant(targetId);
      if (!removed) {
        return json({ error: 'remove_failed' }, 502);
      }
      await deleteRows('konsey_floor', targetId);
      await deleteRows('konsey_floor_queue', targetId);
      await deleteRows('konsey_members', targetId);
      return json({ ok: true, action, kind: 'join' });
    }

    case 'unban_join': {
      await clearBans(targetId, 'join');
      return json({ ok: true, action, kind: 'join' });
    }
  }
});
