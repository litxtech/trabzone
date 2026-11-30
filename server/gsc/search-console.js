/**
 * Google Search Console API istemcisi (servis hesabı OAuth2 JWT akışı).
 *
 * Bu modül yalnızca altyapı hazırlar; hiçbir route'a bağlanmamıştır.
 * Kimlik bilgileri tanımlı değilse `configured()` false döner ve çağrılar
 * açık bir hatayla reddedilir — sahte veri üretilmez.
 *
 * Gereken ortam değişkenleri:
 *   GSC_CLIENT_EMAIL   — Google Cloud servis hesabı e-postası
 *   GSC_PRIVATE_KEY    — PEM private key (\n kaçışlı tek satır olabilir)
 *   GSC_SITE_URL       — property, ör. "sc-domain:trabzoneapp.com" veya
 *                        "https://www.trabzoneapp.com/"
 *
 * Kurulum adımları (özet):
 *   1) Google Cloud projesinde Search Console API etkinleştirilir.
 *   2) Bir servis hesabı oluşturulup JSON anahtarı indirilir.
 *   3) Search Console'da property'ye servis hesabı e-postası "Tam" yetkiyle
 *      kullanıcı olarak eklenir.
 *   4) Yukarıdaki üç env değişkeni Worker secret olarak tanımlanır
 *      (`wrangler secret put GSC_CLIENT_EMAIL` vb.).
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function unconfigured() {
  const error = new Error('search_console_not_configured');
  error.code = 'GSC_NOT_CONFIGURED';
  return error;
}

function credentials(env = process.env) {
  const clientEmail = env.GSC_CLIENT_EMAIL;
  const privateKey = env.GSC_PRIVATE_KEY;
  const siteUrl = env.GSC_SITE_URL;
  if (!clientEmail || !privateKey || !siteUrl) {
    return null;
  }
  return {
    clientEmail,
    privateKey: privateKey.replace(/\\n/g, '\n'),
    siteUrl,
  };
}

export function configured(env = process.env) {
  return credentials(env) !== null;
}

async function accessToken(creds) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    }),
  );
  const unsigned = `${header}.${claims}`;

  const { createSign } = await import('node:crypto');
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = signer.sign(creds.privateKey, 'base64url');
  const assertion = `${unsigned}.${signature}`;

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) {
    throw new Error(`gsc_token_${response.status}`);
  }
  const body = await response.json();
  return body.access_token;
}

/**
 * Search Analytics verisi çeker.
 *
 * @param {object} options
 * @param {string} [options.startDate]  YYYY-MM-DD (varsayılan: 28 gün önce)
 * @param {string} [options.endDate]    YYYY-MM-DD (varsayılan: dün)
 * @param {number} [options.rowLimit]   maksimum satır (varsayılan 5000)
 * @param {string} [options.dimension]  tek boyut veya virgüllü liste,
 *   ör. "query", "page", "query,page", "device"
 * @param {string} [options.type]       "web" | "image" | "video" | "news"
 *                                      (varsayılan "web")
 * @param {object} [env]                ortam değişkenleri (test için)
 * @returns {Promise<Array<object>>}    GSC satırları
 */
export async function querySearchAnalytics(options = {}, env = process.env) {
  const creds = credentials(env);
  if (!creds) {
    throw unconfigured();
  }

  const end = options.endDate ?? new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const start =
    options.startDate ??
    new Date(Date.now() - 28 * 86400000).toISOString().slice(0, 10);

  const token = await accessToken(creds);
  const siteUrl = encodeURIComponent(creds.siteUrl);
  const response = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${siteUrl}/searchAnalytics/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        startDate: start,
        endDate: end,
        dimensions: String(options.dimension ?? 'query').split(','),
        rowLimit: Math.min(Math.max(options.rowLimit ?? 5000, 1), 25000),
        type: options.type ?? 'web',
      }),
    },
  );
  if (!response.ok) {
    throw new Error(`gsc_searchanalytics_${response.status}`);
  }
  const body = await response.json();
  return body.rows ?? [];
}
