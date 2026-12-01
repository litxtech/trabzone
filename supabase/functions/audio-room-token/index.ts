// audio-room-token: ses odası (audio_rooms) için LiveKit erişim anahtarı üretir.
//
// `live-stream-token` ile aynı güvenlik kalıbı; fark rol türetimi:
//   owner / cohost / speaker → canPublish (mikrofon), listener → yalnızca
//   subscribe. Rol istemciden değil `audio_room_members` tablosundan okunur.
//
// Güvenlik:
// - Çağıranın JWT'si Supabase Auth ile doğrulanır.
// - Oda `live` durumunda olmalı.
// - Kullanıcının odada `active` üyeliği olmalı (private davet 'invited'
//   henüz katılım sayılmaz — audio_room_join ile active'e çekilir).
// - `kind='room'` aktif banı olan kullanıcıya token verilmez.
// - Yeni konuşmacılar güvenlik için `mic_muted=true` başlar (DB'de de
//   işaretli); token canPublish verir ama istemci mic'i kapalı açar.
// - Katılım kimliği her zaman çağıranın uid'sidir.
//
// Gizli değerler (Supabase secrets): LIVEKIT_URL, LIVEKIT_API_KEY,
// LIVEKIT_API_SECRET — live-stream-token ile aynı değerler.

type TokenRequest = { room_id?: string };

type RoomRow = {
  id: string;
  owner_id: string;
  status: string;
  room_name: string;
};

type MemberRow = {
  seat: string;
  status: string;
  mic_muted: boolean;
};

type ProfileRow = { first_name: string | null; last_name: string | null; username: string | null };

/** Ses odaları uzun sürebilir; reconnect'lerde aynı token kullanılır. */
const TOKEN_TTL_SECONDS = 60 * 60 * 12;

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

async function fetchMember(roomId: string, uid: string): Promise<MemberRow | null> {
  const rows = await restGet(
    `audio_room_members?room_id=eq.${roomId}&user_id=eq.${uid}` +
      `&status=eq.active&select=seat,status,mic_muted&order=created_at.desc&limit=1`,
  );
  return (rows?.[0] as MemberRow | undefined) ?? null;
}

/** Aktif (expires_at boş veya gelecekte) kind='room' banı var mı? */
async function hasRoomBan(roomId: string, uid: string): Promise<boolean> {
  const now = new Date().toISOString();
  const rows = await restGet(
    `audio_room_bans?room_id=eq.${roomId}&user_id=eq.${uid}&kind=eq.room` +
      `&select=id&limit=1&or=(expires_at.is.null,expires_at.gt.${now})`,
  );
  return (rows?.length ?? 0) > 0;
}

async function fetchDisplayName(uid: string): Promise<string> {
  const rows = await restGet(
    `profiles?id=eq.${uid}&select=first_name,last_name,username&limit=1`,
  );
  const profile = rows?.[0] as ProfileRow | undefined;
  if (!profile) {
    return '';
  }
  const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
  return fullName || profile.username || '';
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

  let payload: TokenRequest;
  try {
    payload = (await request.json()) as TokenRequest;
  } catch {
    return json({ error: 'invalid_body' }, 400);
  }

  const roomId = (payload.room_id ?? '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(roomId)) {
    return json({ error: 'invalid_room_id' }, 400);
  }

  const apiKey = (Deno.env.get('LIVEKIT_API_KEY') ?? '').trim();
  const apiSecret = (Deno.env.get('LIVEKIT_API_SECRET') ?? '').trim();
  const livekitUrl = (Deno.env.get('LIVEKIT_URL') ?? '').trim();
  if (!apiKey || !apiSecret || !livekitUrl) {
    return json({ error: 'livekit_not_configured' }, 503);
  }

  const room = await fetchRoom(roomId);
  if (!room) {
    return json({ error: 'room_not_found' }, 404);
  }
  if (room.status !== 'live') {
    return json({ error: 'room_not_active' }, 409);
  }

  const member = await fetchMember(roomId, uid);
  if (!member) {
    return json({ error: 'not_in_room' }, 403);
  }
  if (await hasRoomBan(roomId, uid)) {
    return json({ error: 'room_banned' }, 403);
  }

  const canPublish = ['owner', 'cohost', 'speaker'].includes(member.seat);
  const now = Math.floor(Date.now() / 1000);
  const displayName = await fetchDisplayName(uid);

  const token = await signJwt(
    {
      iss: apiKey,
      sub: uid,
      name: displayName || undefined,
      nbf: now - 10,
      exp: now + TOKEN_TTL_SECONDS,
      jti: crypto.randomUUID(),
      metadata: JSON.stringify({ room_id: room.id, seat: member.seat }),
      video: {
        room: room.room_name,
        roomJoin: true,
        canPublish,
        canSubscribe: true,
        canPublishData: true,
        canUpdateOwnMetadata: true,
      },
    },
    apiSecret,
  );

  return json({
    token,
    url: livekitUrl,
    room: room.room_name,
    identity: uid,
    seat: member.seat,
    canPublish,
    micMuted: member.mic_muted,
    expiresIn: TOKEN_TTL_SECONDS,
  });
});
