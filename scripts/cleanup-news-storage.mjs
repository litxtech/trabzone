// posts bucket'ındaki sahipsiz news/ nesnelerini siler.
// news_source_items.image_storage_path tarafından referanslananlar korunur.
// Kullanım: node scripts/cleanup-news-storage.mjs [--dry-run]

import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
);
const BASE = `https://${env.SUPABASE_PROJECT_REF}.supabase.co`;
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
const DRY = process.argv.includes('--dry-run');
const PAGE = 1000;
const BATCH = 500;

// Referanslı path'ler
const refs = new Set();
for (let offset = 0; ; offset += PAGE) {
  const r = await fetch(
    `${BASE}/rest/v1/news_source_items?select=image_storage_path&image_storage_path=not.is.null&offset=${offset}&limit=${PAGE}`,
    { headers: H },
  );
  const rows = await r.json();
  if (!Array.isArray(rows) || rows.length === 0) break;
  for (const row of rows) refs.add(row.image_storage_path);
  if (rows.length < PAGE) break;
}
console.log(`referanslı path: ${refs.size}`);

async function fetchJson(url, opts, tries = 5) {
  for (let i = 0; i < tries; i += 1) {
    try {
      return await fetch(url, opts).then((r) => r.json());
    } catch (e) {
      if (i === tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
    }
  }
  return [];
}

// posts bucket nesneleri — Storage API list (news/ öneki altında, alt klasörler dahil)
async function listObjects(prefix) {
  const names = [];
  for (let offset = 0; ; offset += PAGE) {
    const rows = await fetchJson(`${BASE}/storage/v1/object/list/posts`, {
      method: 'POST',
      headers: H,
      body: JSON.stringify({
        prefix,
        limit: PAGE,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      }),
    });
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) {
      // klasör kayıtları id'siz gelir → recursive listele
      if (row.id === null || row.id === undefined) {
        names.push(...(await listObjects(`${prefix}${row.name}/`)));
      } else {
        names.push(`${prefix}${row.name}`);
      }
    }
    if (rows.length < PAGE) break;
  }
  return names;
}

const allNames = await listObjects('news/');
const orphans = [];
let kept = 0;
for (const name of allNames) {
  if (refs.has(name)) kept += 1;
  else orphans.push(name);
}
console.log(`toplam nesne: ${orphans.length + kept}, korunan: ${kept}, silinecek: ${orphans.length}`);
if (DRY) {
  console.log('dry-run, silme yok. örnek:', orphans.slice(0, 3));
  process.exit(0);
}

let deleted = 0;
for (let i = 0; i < orphans.length; i += BATCH) {
  const batch = orphans.slice(i, i + BATCH);
  const r = await fetch(`${BASE}/storage/v1/object/posts`, {
    method: 'DELETE',
    headers: H,
    body: JSON.stringify({ prefixes: batch }),
  });
  if (!r.ok) {
    const t = await r.text();
    console.error(`batch ${i} hata ${r.status}: ${t.slice(0, 300)}`);
    // Tek tek dene
    for (const name of batch) {
      const d = await fetch(`${BASE}/storage/v1/object/posts/${encodeURIComponent(name)}`, {
        method: 'DELETE',
        headers: H,
      });
      if (d.ok) deleted += 1;
    }
  } else {
    deleted += batch.length;
  }
  if (i % 5000 === 0) console.log(`${deleted}/${orphans.length} silindi`);
}
console.log(`TAMAM: ${deleted} nesne silindi`);
