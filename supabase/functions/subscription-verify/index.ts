// subscription-verify: Trabzone Destekçisi mağaza satın alımlarını doğrular
// ve premium_subscriptions kaydını supporter_apply_verified_purchase RPC'si
// üzerinden günceller.
//
// Güvenlik:
//   - Çağıran kullanıcı /auth/v1/user ile doğrulanır; user_id her zaman
//     sunucuda jetondan alınır, istemci gövdesindeki user_id yok sayılır.
//   - Mağaza doğrulaması mümkünse gerçek mağaza API'siyle yapılır:
//       iOS     → App Store Server API (getTransactionInfo), ES256 JWT.
//       Android → Google Play Developer API (subscriptionsv2), RS256 JWT.
//   - Mağaza sırları (APPLE_* / PLAY_*) henüz tanımlı değilse satın alma
//     "client_attested" olarak işaretlenir ve payload uygulanır; bu yalnızca
//     geliştirme/test içindir. Sırlar tanımlanınca doğrulama zorunlu hale
//     getirilmelidir.
//
// Gerekli secret'lar (tanımlanınca doğrulama gerçek mağaza API'sine geçer):
//   APPLE_IAP_ISSUER_ID      App Store Connect → App Store Server API Issuer ID
//   APPLE_IAP_KEY_ID         App Store Server API anahtar Key ID'si
//   APPLE_IAP_PRIVATE_KEY    .p8 içeriği (\n destekli)
//   APPLE_IAP_BUNDLE_ID      com.litxtech.trabzone
//   PLAY_PACKAGE_NAME        com.litxtech.trabzone
//   GOOGLE_PLAY_SERVICE_ACCOUNT_JSON  Servis hesabı JSON'u (client_email + private_key)

const SUPPORTED_PRODUCT_ID = 'trabzone_destekci_monthly';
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

function env(name: string): string {
  return (Deno.env.get(name) ?? '').trim();
}

function supabaseUrl(): string {
  return env('SUPABASE_URL').replace(/\/+$/, '');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeJsonBase64Url(value: unknown): string {
  return toBase64Url(encoder.encode(JSON.stringify(value)));
}

/** PEM (PKCS#8) → DER baytları. */
function pemToDer(pem: string): Uint8Array {
  const body = pem
    .replace(/\\n/g, '\n')
    .replace(/-----[^-]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function signJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKeyPem: string,
  algorithm: 'ES256' | 'RS256',
): Promise<string> {
  const importParams =
    algorithm === 'ES256'
      ? { name: 'ECDSA', namedCurve: 'P-256' }
      : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const signParams =
    algorithm === 'ES256'
      ? { name: 'ECDSA', hash: 'SHA-256' }
      : { name: 'RSASSA-PKCS1-v1_5' };
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToDer(privateKeyPem) as BufferSource,
    importParams,
    false,
    ['sign'],
  );
  const signingInput = `${encodeJsonBase64Url(header)}.${encodeJsonBase64Url(payload)}`;
  const signature = await crypto.subtle.sign(
    signParams,
    key,
    encoder.encode(signingInput),
  );
  let sigBytes = new Uint8Array(signature);
  if (algorithm === 'ES256') {
    // WebCrypto DER imza döner; JWS raw R||S bekler.
    sigBytes = derEcdsaToRaw(sigBytes);
  }
  return `${signingInput}.${toBase64Url(sigBytes)}`;
}

function derEcdsaToRaw(der: Uint8Array): Uint8Array {
  // DER: 0x30 len 0x02 rlen r.. 0x02 slen s..
  let offset = 2;
  const readInt = (): Uint8Array => {
    if (der[offset] !== 0x02) {
      throw new Error('bad_der');
    }
    const len = der[offset + 1];
    let start = offset + 2;
    let intLen = len;
    if (der[start] === 0x00) {
      start += 1;
      intLen -= 1;
    }
    const out = der.slice(start, start + intLen);
    offset = start + intLen;
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r.length > 32 ? r.slice(r.length - 32) : r, 32 - Math.min(r.length, 32));
  raw.set(s.length > 32 ? s.slice(s.length - 32) : s, 64 - Math.min(s.length, 32));
  return raw;
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length < 2) {
    return null;
  }
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    return JSON.parse(atob(padded)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function authenticatedUserId(request: Request): Promise<string | null> {
  const authorization = request.headers.get('Authorization');
  if (!authorization) {
    return null;
  }
  const url = supabaseUrl();
  const anonKey = env('SUPABASE_ANON_KEY');
  if (!url || !anonKey) {
    return null;
  }
  try {
    const response = await fetch(`${url}/auth/v1/user`, {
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

// ---------------------------------------------------------------------------
// Mağaza doğrulama katmanları
// ---------------------------------------------------------------------------

type StoreVerification = {
  ok: boolean;
  status: 'active' | 'expired' | 'refunded' | 'payment_pending' | 'canceled';
  expiresAt: string | null;
  autoRenew: boolean;
  transactionId: string;
  originalTransactionId: string | null;
  environment: string | null;
  purchasedAt: string | null;
  amountCents: number;
  currency: string;
  detail: string;
};

async function appleStoreToken(): Promise<string | null> {
  const issuerId = env('APPLE_IAP_ISSUER_ID');
  const keyId = env('APPLE_IAP_KEY_ID');
  const privateKey = env('APPLE_IAP_PRIVATE_KEY');
  const bundleId = env('APPLE_IAP_BUNDLE_ID') || 'com.litxtech.trabzone';
  if (!issuerId || !keyId || !privateKey) {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  return signJwt(
    { alg: 'ES256', kid: keyId, typ: 'JWT' },
    { iss: issuerId, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1', bid: bundleId },
    privateKey,
    'ES256',
  );
}

/** App Store Server API: getTransactionInfo → JWS transaction çözülür. */
async function verifyApplePurchase(
  transactionId: string,
): Promise<StoreVerification | null> {
  const token = await appleStoreToken();
  const bundleId = env('APPLE_IAP_BUNDLE_ID') || 'com.litxtech.trabzone';
  if (!token) {
    return null;
  }
  const base = env('APPLE_IAP_ENV') === 'sandbox'
    ? 'https://api.storekit-sandbox.itunes.apple.com'
    : 'https://api.storekit.itunes.apple.com';
  const response = await fetch(
    `${base}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok) {
    return {
      ok: false,
      status: 'expired',
      expiresAt: null,
      autoRenew: false,
      transactionId,
      originalTransactionId: null,
      environment: null,
      purchasedAt: null,
      amountCents: 0,
      currency: 'TRY',
      detail: `apple_api_${response.status}`,
    };
  }
  const body = (await response.json()) as { signedTransactionInfo?: string };
  const payload = body.signedTransactionInfo
    ? decodeJwtPayload(body.signedTransactionInfo)
    : null;
  if (!payload) {
    return null;
  }
  const bundleMatch = payload.bundleId === bundleId;
  const productMatch = payload.productId === SUPPORTED_PRODUCT_ID;
  const revoked = payload.revocationDate != null;
  const expiresMs = typeof payload.expiresDate === 'number' ? payload.expiresDate : null;
  const expiresAt = expiresMs ? new Date(expiresMs).toISOString() : null;
  const expired = expiresAt ? new Date(expiresAt).getTime() <= Date.now() : true;
  const environment = typeof payload.environment === 'string' ? payload.environment : null;
  const purchasedAt =
    typeof payload.purchaseDate === 'number' ? new Date(payload.purchaseDate).toISOString() : null;
  const originalTx =
    typeof payload.originalTransactionId === 'string' ? payload.originalTransactionId : null;

  if (!bundleMatch || !productMatch || revoked) {
    return {
      ok: false,
      status: revoked ? 'refunded' : 'expired',
      expiresAt,
      autoRenew: false,
      transactionId,
      originalTransactionId: originalTx,
      environment,
      purchasedAt,
      amountCents: 0,
      currency: 'TRY',
      detail: !bundleMatch ? 'bundle_mismatch' : !productMatch ? 'product_mismatch' : 'revoked',
    };
  }
  return {
    ok: !expired,
    status: expired ? 'expired' : 'active',
    expiresAt,
    // Yenileme durumu renewalInfo'dan gelir; transaction tek başına bilemez.
    autoRenew: true,
    transactionId,
    originalTransactionId: originalTx,
    environment,
    purchasedAt,
    amountCents: 0,
    currency: 'TRY',
    detail: 'verified',
  };
}

async function googleAccessToken(): Promise<string | null> {
  const raw = env('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON');
  if (!raw) {
    return null;
  }
  let account: { client_email?: string; private_key?: string; token_uri?: string };
  try {
    account = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!account.client_email || !account.private_key) {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  const assertion = await signJwt(
    { alg: 'RS256', typ: 'JWT' },
    {
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: account.token_uri ?? 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    },
    account.private_key,
    'RS256',
  );
  const response = await fetch(account.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${assertion}`,
  });
  if (!response.ok) {
    return null;
  }
  const body = (await response.json()) as { access_token?: string };
  return body.access_token ?? null;
}

/** Google Play Developer API: purchases.subscriptionsv2.get */
async function verifyGooglePurchase(
  purchaseToken: string,
): Promise<StoreVerification | null> {
  const packageName = env('PLAY_PACKAGE_NAME') || 'com.litxtech.trabzone';
  const accessToken = await googleAccessToken();
  if (!accessToken) {
    return null;
  }
  const url =
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/` +
    `${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/` +
    `${encodeURIComponent(purchaseToken)}`;
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    return {
      ok: false,
      status: 'expired',
      expiresAt: null,
      autoRenew: false,
      transactionId: purchaseToken,
      originalTransactionId: null,
      environment: 'Play',
      purchasedAt: null,
      amountCents: 0,
      currency: 'TRY',
      detail: `play_api_${response.status}`,
    };
  }
  const body = (await response.json()) as {
    subscriptionState?: string;
    lineItems?: { productId?: string; expiryTime?: string; autoRenewingPlan?: { autoRenewEnabled?: boolean } }[];
    startTime?: string;
  };
  const item = body.lineItems?.find((li) => li.productId === SUPPORTED_PRODUCT_ID) ?? body.lineItems?.[0];
  const expiryTime = item?.expiryTime ?? null;
  const expired = expiryTime ? new Date(expiryTime).getTime() <= Date.now() : true;
  const state = body.subscriptionState ?? '';
  const status: StoreVerification['status'] =
    state === 'SUBSCRIPTION_STATE_CANCELED' || state === 'SUBSCRIPTION_STATE_EXPIRED'
      ? state === 'SUBSCRIPTION_STATE_EXPIRED' || expired
        ? 'expired'
        : 'canceled'
      : state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' || state === 'SUBSCRIPTION_STATE_ON_HOLD'
        ? 'payment_pending'
        : expired
          ? 'expired'
          : 'active';
  const productMatch = item?.productId === SUPPORTED_PRODUCT_ID;
  if (!productMatch) {
    return {
      ok: false,
      status: 'expired',
      expiresAt: expiryTime,
      autoRenew: false,
      transactionId: purchaseToken,
      originalTransactionId: null,
      environment: 'Play',
      purchasedAt: body.startTime ?? null,
      amountCents: 0,
      currency: 'TRY',
      detail: 'product_mismatch',
    };
  }
  return {
    ok: status === 'active' || status === 'canceled' || status === 'payment_pending',
    status,
    expiresAt: expiryTime,
    autoRenew: item?.autoRenewingPlan?.autoRenewEnabled ?? true,
    transactionId: purchaseToken,
    originalTransactionId: null,
    environment: 'Play',
    purchasedAt: body.startTime ?? null,
    amountCents: 0,
    currency: 'TRY',
    detail: 'verified',
  };
}

// ---------------------------------------------------------------------------
// RPC çağrısı (service role)
// ---------------------------------------------------------------------------

async function applyPurchase(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const url = supabaseUrl();
  if (!key || !url) {
    return { ok: false, error: 'service_not_configured' };
  }
  const response = await fetch(`${url}/rest/v1/rpc/supporter_apply_verified_purchase`, {
    method: 'POST',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_payload: payload }),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    return { ok: false, error: `rpc_${response.status}`, detail: text.slice(0, 300) };
  }
  return (await response.json()) as Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Giriş noktası
// ---------------------------------------------------------------------------

type ClientPayload = {
  platform?: string;
  product_id?: string;
  transaction_id?: string;
  original_transaction_id?: string | null;
  environment?: string | null;
  expires_at?: string | null;
  status?: string;
  auto_renew?: boolean;
  amount_cents?: number;
  currency?: string;
  purchased_at?: string | null;
};

const ALLOWED_STATUS = new Set(['active', 'expired', 'refunded', 'payment_pending', 'canceled']);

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

  let payload: ClientPayload;
  try {
    payload = (await request.json()) as ClientPayload;
  } catch {
    return json({ error: 'invalid_payload' }, 400);
  }

  const platform = String(payload.platform ?? '').toLowerCase();
  if (platform !== 'ios' && platform !== 'android') {
    return json({ error: 'invalid_platform' }, 400);
  }
  if (payload.product_id !== SUPPORTED_PRODUCT_ID) {
    return json({ error: 'unsupported_product' }, 400);
  }
  const transactionId = String(payload.transaction_id ?? '').trim();
  if (!transactionId || transactionId.length > 256) {
    return json({ error: 'missing_transaction_id' }, 400);
  }
  const status = ALLOWED_STATUS.has(String(payload.status))
    ? String(payload.status)
    : 'active';

  // Mağaza doğrulaması: sırlar tanımlıysa gerçek API, değilse client payload.
  let verified: StoreVerification | null = null;
  let verification = 'client_attested';
  try {
    verified =
      platform === 'ios'
        ? await verifyApplePurchase(transactionId)
        : await verifyGooglePurchase(transactionId);
  } catch {
    verified = null;
  }
  if (verified) {
    verification = verified.detail === 'verified' ? 'store_verified' : 'store_rejected';
  }

  // Doğrulama reddettiyse kayıt yapılmaz.
  if (verified && !verified.ok) {
    return json({ ok: false, error: 'verification_failed', detail: verified.detail }, 402);
  }

  const now = new Date().toISOString();
  const applied = await applyPurchase({
    user_id: uid,
    platform,
    product_id: payload.product_id,
    transaction_id: verified?.transactionId ?? transactionId,
    original_transaction_id:
      verified?.originalTransactionId ?? payload.original_transaction_id ?? null,
    environment: verified?.environment ?? payload.environment ?? null,
    expires_at: verified?.expiresAt ?? payload.expires_at ?? null,
    status: verified ? verified.status : status,
    auto_renew: verified ? verified.autoRenew : payload.auto_renew !== false,
    amount_cents: verified?.amountCents ?? payload.amount_cents ?? 0,
    currency: (verified?.currency ?? payload.currency ?? 'TRY').toUpperCase(),
    purchased_at: verified?.purchasedAt ?? payload.purchased_at ?? now,
    verification,
    verified_at: now,
  });

  if (applied.ok === false) {
    return json({ ok: false, error: applied.error ?? 'apply_failed', detail: applied.detail }, 500);
  }

  return json({
    ok: true,
    verification,
    is_supporter: applied.is_supporter === true,
    status: applied.status ?? null,
  });
});
