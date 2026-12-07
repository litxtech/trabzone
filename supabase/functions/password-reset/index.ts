// password-reset: kullanıcı adı veya e-posta ile şifre sıfırlama.
//
// Supabase Auth yalnızca e-posta ile recovery akışı başlatır; kullanıcı adı
// girildiğinde e-posta adresi burada çözülür ve istemciye HİÇ döndürülmez:
//
//   action = "request" : { identifier } → e-posta bulunur, GoTrue /recover
//                        çağrılır (Supabase'in kendi recovery maili, 6 haneli
//                        OTP şablonu). Hesap var/yok fark etmeksizin her zaman
//                        { ok: true } döner — varlık bilgisi sızmaz.
//   action = "verify"  : { identifier, code } → e-posta çözülür, GoTrue
//                        /verify (type=recovery) çağrılır; başarılıysa oturum
//                        token'ları döner, istemci setSession ile devam eder.
//                        Yanlış kod ve bilinmeyen hesap aynı hatayı verir.
//
// İstekler herkese açık olduğu için password_reset_throttle RPC'si ile
// tanımlayıcı/IP başına hız sınırı uygulanır (service_role gerekir).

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

function env(name: string): string {
  return (Deno.env.get(name) ?? '').trim();
}

function supabaseUrl(): string {
  return env('SUPABASE_URL').replace(/\/+$/, '');
}

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

function publicHeaders(): Record<string, string> {
  const key = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY') || '';
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

/** Tanımlayıcıyı (kullanıcı adı veya e-posta) hesap e-postasına çözer. */
async function resolveEmail(baseUrl: string, identifier: string): Promise<string | null> {
  if (identifier.includes('@')) {
    return identifier.toLowerCase();
  }

  const profileRes = await fetch(
    `${baseUrl}/rest/v1/profiles?username=eq.${encodeURIComponent(identifier)}&select=id&limit=1`,
    { headers: serviceHeaders() },
  );
  if (!profileRes.ok) {
    return null;
  }
  const profiles = (await profileRes.json()) as { id?: string }[];
  const userId = profiles[0]?.id;
  if (!userId) {
    return null;
  }

  const userRes = await fetch(`${baseUrl}/auth/v1/admin/users/${userId}`, {
    headers: serviceHeaders(),
  });
  if (!userRes.ok) {
    return null;
  }
  const user = (await userRes.json()) as { email?: string | null };
  return user.email ?? null;
}

/** Throttle RPC'si; hata durumunda fail-open (GoTrue'un kendi limitleri var). */
async function throttleAllowed(baseUrl: string, identifier: string, ip: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/rest/v1/rpc/password_reset_throttle`, {
      method: 'POST',
      headers: serviceHeaders(),
      body: JSON.stringify({ p_identifier: identifier, p_ip: ip }),
    });
    if (!res.ok) {
      return true;
    }
    return (await res.json()) === true;
  } catch {
    return true;
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (request.method !== 'POST') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }

  const baseUrl = supabaseUrl();
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!baseUrl || !serviceKey || !env('SUPABASE_ANON_KEY')) {
    return json({ ok: false, error: 'not_configured' }, 500);
  }

  let body: { action?: string; identifier?: string; code?: string };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }

  const identifier = (body.identifier ?? '').trim().slice(0, 200);
  const action = body.action ?? '';
  if (!identifier || (action !== 'request' && action !== 'verify')) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }

  const ip =
    (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() ||
    request.headers.get('cf-connecting-ip') ||
    '';

  if (!(await throttleAllowed(baseUrl, identifier, ip))) {
    // Sessizce yut: sınır aşımı da varlık bilgisi sızdırmamalı.
    return json(action === 'request' ? { ok: true } : { ok: false, error: 'rate_limited' });
  }

  const email = await resolveEmail(baseUrl, identifier);

  if (action === 'request') {
    if (email) {
      await fetch(`${baseUrl}/auth/v1/recover`, {
        method: 'POST',
        headers: publicHeaders(),
        body: JSON.stringify({ email }),
      }).catch(() => null);
    }
    return json({ ok: true });
  }

  const code = (body.code ?? '').trim();
  if (!email || !code) {
    return json({ ok: false, error: 'invalid_code' });
  }

  const verifyRes = await fetch(`${baseUrl}/auth/v1/verify`, {
    method: 'POST',
    headers: publicHeaders(),
    body: JSON.stringify({ type: 'recovery', token: code, email }),
  }).catch(() => null);

  if (!verifyRes || !verifyRes.ok) {
    return json({ ok: false, error: 'invalid_code' });
  }

  const session = await verifyRes.json();
  if (!session?.access_token || !session?.refresh_token) {
    return json({ ok: false, error: 'invalid_code' });
  }

  return json({ ok: true, session });
});
