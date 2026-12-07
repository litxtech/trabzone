// place_nearby çeşitlilik + place_search kategori eşleşmesi smoke testi (0411).
//
//   node scripts/smoke-nearby.mjs
//
// Geçici hesap açar; Trabzon merkezde place_nearby çağırıp eczane/sağlık
// kayıtlarının listenin sonuna itildiğini ve kategori round-robin ile
// karıştırıldığını sınar. place_search('kafe') kategori eşleşmesini doğrular.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    }),
);

const url = env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
const anon = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const service = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anon || !service) {
  console.error('Missing Supabase environment variables.');
  process.exit(1);
}

let failures = 0;
const check = (name, condition, detail) => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures += 1;
};

const request = async (path, { method, token, body, key = anon } = {}) => {
  const response = await fetch(`${url}${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      apikey: key,
      Authorization: `Bearer ${token ?? key}`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: response.status, ok: response.ok, data };
};

const rpc = (token, fn, args = {}) =>
  request(`/rest/v1/rpc/${fn}`, { method: 'POST', token, body: args });

const stamp = Date.now().toString(36);
const email = `smoke-nearby-${stamp}@test.trabzoneapp.com`;
const password = `Aa9-${stamp}-${stamp}xQ`;

const created = await request('/auth/v1/admin/users', {
  method: 'POST',
  token: service,
  key: service,
  body: { email, password, email_confirm: true },
});
const uid = created.data?.id;
let token = null;
if (uid) {
  const signIn = await request('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password },
  });
  token = signIn.data?.access_token ?? null;
}
check('signup', Boolean(token && uid), token ? '' : JSON.stringify(created.data).slice(0, 200));

const LOW = new Set(['saglik', 'eczane']);
const isLow = (item) => LOW.has(item.category_slug) || /eczane|saglik|sağlık|hastane|medikal/i.test(item.category_name ?? '');

try {
  if (token) {
    // Trabzon merkez — eczane yoğun bölge
    const nearby = await rpc(token, 'place_nearby', {
      p_lat: 41.0027,
      p_lng: 39.7168,
      p_radius_m: 2000,
      p_categories: null,
      p_limit: 30,
    });
    const items = nearby.data?.items ?? [];
    check('place_nearby ok', nearby.ok && items.length > 0, `${items.length} öğe`);
    console.log('   ilk 10:', items.slice(0, 10).map((i) => `${i.category_slug ?? '?'}:${i.name}`).join(' | '));

    const firstLow = items.findIndex(isLow);
    const firstNormal = items.findIndex((i) => !isLow(i));
    check(
      'sağlık kayıtları sonda',
      firstNormal !== -1 && (firstLow === -1 || firstLow > firstNormal),
      firstLow === -1 ? 'sağlık kaydı yok' : `ilk sağlık @${firstLow}, ilk normal @${firstNormal}`,
    );

    // Round-robin: ilk 8 öğede en az 3 farklı kategori olmalı (varsa)
    const distinct = new Set(items.slice(0, 8).map((i) => i.category_slug ?? 'diger'));
    check('kategori çeşitliliği', distinct.size >= Math.min(3, items.length), `${distinct.size} kategori/ilk8`);

    // Sağlık chip'i: yalnız 'saglik' filtresi hâlâ sonuç döndürüyor mu
    const health = await rpc(token, 'place_nearby', {
      p_lat: 41.0027,
      p_lng: 39.7168,
      p_radius_m: 3000,
      p_categories: ['saglik'],
      p_limit: 10,
    });
    const healthItems = health.data?.items ?? [];
    check('saglik filtresi çalışıyor', health.ok, `${healthItems.length} öğe`);

    // place_search: kategori adı eşleşmesi — "kafe" araması kafeleri getirmeli
    const search = await rpc(token, 'place_search', { p_query: 'kafe', p_limit: 12 });
    const found = search.data?.items ?? [];
    check('place_search kategori eşleşmesi', search.ok && found.length > 0, `${found.length} sonuç`);
  }
} finally {
  if (uid) {
    await request(`/auth/v1/admin/users/${uid}`, { method: 'DELETE', token: service, key: service });
  }
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
