// release-notes: app.release (hamburger menüdeki sürüm kartı) için AI yenilik
// notlarını otomatik üretip doğrudan yazar.
//
// Akış:
//   1. app_settings['app.release'] değerini okur (commit_sha, generated_at gibi
//      üretim izi alanlarını korur).
//   2. Yerel git geçmişinden commit özetlerini toplar (push'suz çalışmalar
//      dahil) ve release-notes edge function'ını service-role anahtarıyla
//      çağırır; fonksiyon DeepSeek ile not taslağı üretir.
//   3. Sonucu app.release'e yazar: { version, notes, commit_sha: HEAD,
//      generated_at, generator: 'ai' }.
//
// Kullanım:
//   npm run release:notes              # üret ve canlıya yaz
//   npm run release:notes -- --dry-run # yalnızca taslağı yazdır
//   node scripts/release-notes.mjs --since <sha|ISO-tarih>
//
// Not: HEAD'in GitHub'a itilmiş olması gerekir; compare API yalnızca
// push'lanmış commit'leri görür.

import { execSync } from 'node:child_process';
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

const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('EXPO_PUBLIC_SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY gerekli (.env).');
  process.exit(1);
}

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const sinceIndex = args.indexOf('--since');
const sinceOverride = sinceIndex >= 0 ? args[sinceIndex + 1] : null;

const headers = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  'Content-Type': 'application/json',
};

async function rest(path, options = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers ?? {}) },
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`REST ${response.status}: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

// 1) Mevcut app.release değeri
const rows = await rest('/app_settings?key=eq.app.release&select=value,updated_at');
const row = Array.isArray(rows) ? rows[0] : null;
if (!row) {
  console.error("app_settings['app.release'] bulunamadı (0398 migration'ı uygulanmamış olabilir).");
  process.exit(1);
}
const current = typeof row.value === 'object' && row.value !== null ? row.value : {};
console.log(`Mevcut sürüm: ${current.version ?? '(yok)'} · ${current.notes?.length ?? 0} not`);

// 2) Üretim aralığı: önceki commit_sha → updated_at → override
//    Commit'ler YEREL git'ten okunur — GitHub'a itilmemiş çalışmalar da
//    notlara girer (edge function'a liste olarak gönderilir).
const headSha = execSync('git rev-parse HEAD', { cwd: root }).toString().trim();
const sinceSha = sinceOverride && /^[0-9a-f]{7,40}$/i.test(sinceOverride)
  ? sinceOverride
  : current.commit_sha ?? null;
const sinceDate = !sinceSha && sinceOverride
  ? sinceOverride
  : !sinceSha
    ? (current.generated_at ?? row.updated_at ?? null)
    : null;

const rangeArgs = sinceSha
  ? [`${sinceSha}..HEAD`]
  : sinceDate
    ? [`--since=${sinceDate}`]
    : ['-n', '80'];
const subjects = execSync(`git log ${rangeArgs.join(' ')} --pretty=tformat:%s`, {
  cwd: root,
  maxBuffer: 4 * 1024 * 1024,
})
  .toString()
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

// Yerel app.config.ts sürümü (GitHub'daki kopya push'suz eski kalabilir)
const appConfig = readFileSync(join(root, 'app.config.ts'), 'utf8');
const localVersion = appConfig.match(/\bversion:\s*['"`]([^'"`]+)['"`]/)?.[1] ?? '';

console.log(
  `Aralık: ${sinceSha ? `sha ${sinceSha}` : sinceDate ? `tarih ${sinceDate}` : 'son 80 commit'} → HEAD (${headSha.slice(0, 7)}) · ${subjects.length} commit`,
);

// 3) Edge function taslağı — commit listesi + sürüm istemciden gider
const response = await fetch(`${SUPABASE_URL}/functions/v1/release-notes`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    commits: subjects.slice(0, 150),
    version: localVersion || undefined,
    limit: 120,
  }),
});
const payload = await response.json().catch(() => null);
if (!response.ok || !payload?.ok) {
  console.error(`Taslak üretilemedi (${response.status}):`, payload?.detail ?? payload?.error ?? response.statusText);
  process.exit(1);
}

const { version, notes, commits_count: commitsCount, range } = payload;
console.log(`\nÜretilen taslak (v${version}, ${commitsCount} çalışma, ${range}):`);
notes.forEach((note, i) => console.log(`  ${i + 1}. ${note}`));

if (dryRun) {
  console.log('\n--dry-run: yazılmadı.');
  process.exit(0);
}

// 4) app.release'e yaz — eski üretim izi alanlarını koru
const next = {
  ...current,
  version,
  notes,
  commit_sha: headSha,
  generated_at: new Date().toISOString(),
  generator: 'ai',
};
await rest('/app_settings?key=eq.app.release', {
  method: 'PATCH',
  headers: { Prefer: 'return=minimal' },
  body: JSON.stringify({ value: next }),
});

console.log(`\napp.release güncellendi → v${version}, ${notes.length} not. Kartta anında görünür.`);
