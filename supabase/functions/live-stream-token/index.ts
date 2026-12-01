// live-stream-token: bir canlı yayın (live_streams) için LiveKit erişim
// anahtarı üretir.
//
// Neden ayrı function: `livekit-token` arama katılımcılarına her zaman
// publish yetkisi verir; canlı yayında izleyiciler yalnızca abone olmalı.
// Burada rol veritabanındaki `host_id` alanından türetilir — istemci
// "ben yayıncıyım" diyemez.
//
// Güvenlik:
// - Çağıranın JWT'si Supabase Auth ile doğrulanır.
// - Yayın `live` durumunda olmalı; bitmiş yayına token verilmez.
// - Yayıncı (host_id) publish+subscribe alır; diğer herkes yalnızca
//   subscribe + data (ilerideki reaksiyon/yorum kanalı) alır.
// - Katılım kimliği her zaman çağıranın uid'sidir.
//
// Gizli değerler (Supabase secrets): LIVEKIT_URL, LIVEKIT_API_KEY,
// LIVEKIT_API_SECRET — `livekit-token` ile aynı değerler.

type TokenRequest = { stream_id?: string };

type StreamRow = {
  id: string;
  host_id: string;
  status: string;
  room_name: string;
};

type ProfileRow = { first_name: string | null; last_name: string | null; username: string | null };

/** Yayınlar uzun sürebilir; token'ın oda girişinde ve reconnect'lerde
 *  yeterli ömrü olmalı. Client token'ı yenilemediği için kısa TTL
 *  uzun yayında kalıcı kopmaya yol açar. */
const TOKEN_TTL_SECONDS = 60 * 60 * 24;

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

/** HS256 imzalı JWT üretir (LiveKit erişim anahtarı biçimi). */
async function signJwt(
  payload: Record<string, unknown>,
  secret: string,
): Promise<string> {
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

/** Service role ile tek yayını okur (RLS'i atlar, rol ayrıca doğrulanır). */
async function fetchStream(streamId: string): Promise<StreamRow | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return null;
  }
  const query = new URLSearchParams({
    id: `eq.${streamId}`,
    select: 'id,host_id,status,room_name',
    limit: '1',
  });
  const response = await fetch(`${supabaseUrl}/rest/v1/live_streams?${query.toString()}`, {
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  if (!response.ok) {
    return null;
  }
  const rows = (await response.json()) as StreamRow[];
  return rows[0] ?? null;
}

/** Bu yayında `kind='stream'` aktif banı var mı? (Aşama 3 moderasyonu) */
async function hasStreamBan(streamId: string, uid: string): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return false;
  }
  const now = new Date().toISOString();
  const query = new URLSearchParams({
    stream_id: `eq.${streamId}`,
    user_id: `eq.${uid}`,
    kind: 'eq.stream',
    select: 'id',
    limit: '1',
    or: `(expires_at.is.null,expires_at.gt.${now})`,
  });
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/live_stream_bans?${query.toString()}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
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

/** Kullanıcının bu yayındaki konuk durumu: 'joined' → publish haklı guest. */
async function fetchGuestStatus(streamId: string, uid: string): Promise<string | null> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return null;
  }
  const query = new URLSearchParams({
    stream_id: `eq.${streamId}`,
    user_id: `eq.${uid}`,
    select: 'status',
    limit: '1',
    order: 'created_at.desc',
  });
  try {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/live_stream_participants?${query.toString()}`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
    );
    if (!response.ok) {
      return null;
    }
    const rows = (await response.json()) as { status?: string }[];
    // En güncel aktif satır: invited/requested → viewer, joined → guest.
    return rows[0]?.status ?? null;
  } catch {
    return null;
  }
}

async function fetchDisplayName(uid: string): Promise<string> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return '';
  }
  const query = new URLSearchParams({
    id: `eq.${uid}`,
    select: 'first_name,last_name,username',
    limit: '1',
  });
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/profiles?${query.toString()}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    });
    if (!response.ok) {
      return '';
    }
    const rows = (await response.json()) as ProfileRow[];
    const profile = rows[0];
    if (!profile) {
      return '';
    }
    const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim();
    return fullName || profile.username || '';
  } catch {
    return '';
  }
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

  const streamId = (payload.stream_id ?? '').trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(streamId)) {
    return json({ error: 'invalid_stream_id' }, 400);
  }

  const apiKey = (Deno.env.get('LIVEKIT_API_KEY') ?? '').trim();
  const apiSecret = (Deno.env.get('LIVEKIT_API_SECRET') ?? '').trim();
  const livekitUrl = (Deno.env.get('LIVEKIT_URL') ?? '').trim();
  if (!apiKey || !apiSecret || !livekitUrl) {
    return json({ error: 'livekit_not_configured' }, 503);
  }

  const stream = await fetchStream(streamId);
  // Var olmayan yayın ile başkasının kapalı yayını aynı yanıtı verir.
  if (!stream) {
    return json({ error: 'stream_not_found' }, 404);
  }
  if (stream.status !== 'live') {
    return json({ error: 'stream_not_active' }, 409);
  }

  const isHost = stream.host_id === uid;
  // Yayıncı kendi yayınından ban yiyemez; izleyici aktif stream banı varsa
  // odaya hiç alınmaz (istemci tarafı kontrolü bypass edilemez).
  if (!isHost && (await hasStreamBan(stream.id, uid))) {
    return json({ error: 'stream_banned' }, 403);
  }

  // Konuk: participants tablosunda 'joined' olan kullanıcı publish eder.
  // 'invited'/'requested' henüz kabul edilmemiş sayılır → viewer.
  const participantStatus = isHost ? null : await fetchGuestStatus(stream.id, uid);
  const isGuest = participantStatus === 'joined';
  const canPublish = isHost || isGuest;
  const role = isHost ? 'host' : isGuest ? 'guest' : 'viewer';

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
      // LiveKit katılımcı meta verisi: ortak yayında rol ayrımı için.
      metadata: JSON.stringify({ stream_id: stream.id, role }),
      video: {
        room: stream.room_name,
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
    room: stream.room_name,
    identity: uid,
    role,
    expiresIn: TOKEN_TTL_SECONDS,
  });
});
