// konsey-token: KONSEY canlı topluluğu için LiveKit erişim anahtarı üretir.
//
// KONSEY tek bir genel LiveKit odasıdır (KONSEY_ROOM). Katılımcı mikrofon
// yayınlayabilmek için canPublish alır; "basılı tut & konuş" söz sırası
// veritabanındaki konsey_floor tablosuyla merkezi yönetilir. 'speak'
// banı olan kullanıcı toplulukta kalabilir ama token'ı canPublish=false
// döner — istemci tarafı bypass edilse bile mikrofon açamaz.
//
// Güvenlik:
// - Çağıranın JWT'si Supabase Auth ile doğrulanır.
// - 'join' banı aktifse token verilmez (403 konsey_banned).
// - Katılım kimliği her zaman çağıranın uid'sidir.
//
// Gizli değerler: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET
// (livekit-token / live-stream-token ile aynı).

type BanRow = { id?: string };

type ProfileRow = { first_name: string | null; last_name: string | null; username: string | null };

/** Topluluk oturumu uzun sürebilir; reconnect'lerde token tazelenir. */
const TOKEN_TTL_SECONDS = 60 * 60 * 12;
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

/** Kullanıcının aktif (expires_at boş/gelecek) banı var mı? kind: 'join' | 'speak' */
async function hasActiveBan(uid: string, kind: 'join' | 'speak'): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const now = new Date().toISOString();
  const query = new URLSearchParams({
    user_id: `eq.${uid}`,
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
    const rows = (await response.json()) as BanRow[];
    return rows.length > 0;
  } catch {
    return false;
  }
}

/** Üyelik satırı var mı? Token yalnızca topluluğa katılmış üyeye verilir. */
async function isMember(uid: string): Promise<boolean> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const query = new URLSearchParams({ user_id: `eq.${uid}`, select: 'user_id', limit: '1' });
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/konsey_members?${query.toString()}`, {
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

async function fetchDisplayName(uid: string): Promise<string> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const query = new URLSearchParams({
    id: `eq.${uid}`,
    select: 'first_name,last_name,username',
    limit: '1',
  });
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/profiles?${query.toString()}`, {
      headers: serviceHeaders(),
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

  const apiKey = (Deno.env.get('LIVEKIT_API_KEY') ?? '').trim();
  const apiSecret = (Deno.env.get('LIVEKIT_API_SECRET') ?? '').trim();
  const livekitUrl = (Deno.env.get('LIVEKIT_URL') ?? '').trim();
  if (!apiKey || !apiSecret || !livekitUrl) {
    return json({ error: 'livekit_not_configured' }, 503);
  }

  if (await hasActiveBan(uid, 'join')) {
    return json({ error: 'konsey_banned' }, 403);
  }
  // Token yalnızca üyelere: konsey_join RPC'si ban/upsert kontrollerini
  // yaptıktan sonra istemci buraya gelir.
  if (!(await isMember(uid))) {
    return json({ error: 'not_a_member' }, 403);
  }

  const canPublish = !(await hasActiveBan(uid, 'speak'));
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
      metadata: JSON.stringify({ scope: 'konsey' }),
      video: {
        room: KONSEY_ROOM,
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
    room: KONSEY_ROOM,
    identity: uid,
    canPublish,
    expiresIn: TOKEN_TTL_SECONDS,
  });
});
