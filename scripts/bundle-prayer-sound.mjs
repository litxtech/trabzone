// Ezan sesini uygulama paketine ekler: prayer_audio kaydındaki dosyayı
// Supabase deposundan indirir → assets/sounds/ altına yazar → app.config.ts
// `sounds` dizisine ekler → DB'de bundled_file işaretler.
//
// Özel bildirim sesleri OS tarafından yalnızca paket içi dosyalardan
// çalınabildiği için (Android res/raw, iOS bundle) bu adım yeni bir native
// build/sürüm gerektirir.
//
// Kullanım:
//   node scripts/bundle-prayer-sound.mjs <audio_id|default> [dosya_adi.wav]
//
// Örnek:
//   node scripts/bundle-prayer-sound.mjs default ezan_v1.wav
//   node scripts/bundle-prayer-sound.mjs 3f2c...-... adhan_mekke.mp3
//
// iOS bildirim sesleri yalnızca .wav/.caf/.aif destekler; mp3/m4a/ogg
// dosyaları Android'de çalışır ama iOS'ta sessiz kalır (uyarı basılır).

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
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

const supabaseUrl = env.EXPO_PUBLIC_SUPABASE_URL;
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
const accessToken = env.SUPABASE_ACCESS_TOKEN;
const projectRef = env.SUPABASE_PROJECT_REF;
if (!supabaseUrl || !serviceKey || !accessToken || !projectRef) {
  console.error('.env içinde SUPABASE_* değişkenleri eksik.');
  process.exit(1);
}

const arg = process.argv[2];
const nameArg = process.argv[3];
if (!arg) {
  console.error('Kullanım: node scripts/bundle-prayer-sound.mjs <audio_id|default> [dosya_adi]');
  process.exit(1);
}

const FILE_RE = /^[a-z0-9][a-z0-9_-]{0,60}\.(wav|caf|aif|aiff|mp3|ogg|m4a)$/;
const IOS_OK = new Set(['wav', 'caf', 'aif', 'aiff']);

// 1) Kaydı bul
const filter = arg === 'default' ? 'is_default=eq.true' : `id=eq.${arg}`;
const listRes = await fetch(
  `${supabaseUrl}/rest/v1/prayer_audio?${filter}&select=id,title,storage_path,bundled_file&limit=1`,
  { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } },
);
if (!listRes.ok) {
  console.error(`prayer_audio sorgusu başarısız: ${listRes.status} ${await listRes.text()}`);
  process.exit(1);
}
const rows = await listRes.json();
const row = rows?.[0];
if (!row) {
  console.error(arg === 'default'
    ? 'Varsayılan ses işaretli kayıt yok; önce admin panelinden varsayılan yapın.'
    : `audio_id=${arg} bulunamadı.`);
  process.exit(1);
}
console.log(`Ses: "${row.title}" (${row.id}) → ${row.storage_path}`);

// 2) Dosya adını belirle
let fileName = (nameArg ?? `ezan_${String(row.id).slice(0, 8)}`).toLowerCase();
if (!fileName.includes('.')) {
  const ext = row.storage_path.split('.').pop() ?? 'wav';
  fileName = `${fileName}.${ext}`;
}
fileName = fileName.replace(/\s+/g, '_');
if (!FILE_RE.test(fileName)) {
  console.error(`Geçersiz dosya adı: ${fileName}\nİzin verilen biçim: ^[a-z0-9][a-z0-9_-]{0,60}\\.(wav|caf|aif|aiff|mp3|ogg|m4a)$`);
  process.exit(1);
}
const ext = fileName.split('.').pop();
if (!IOS_OK.has(ext)) {
  console.warn(`⚠️  .${ext} iOS bildirim sesi olarak çalmaz (yalnızca wav/caf/aif). Android'de sorunsuz.`);
}

// 3) İndir
const publicUrl = `${supabaseUrl}/storage/v1/object/public/prayer-audio/${row.storage_path}`;
const dl = await fetch(publicUrl);
if (!dl.ok) {
  console.error(`Ses indirilemedi: ${dl.status} ${publicUrl}`);
  process.exit(1);
}
const buf = Buffer.from(await dl.arrayBuffer());
if (buf.length < 100) {
  console.error('İndirilen dosya çok küçük; depolama yolu yanlış olabilir.');
  process.exit(1);
}
const soundsDir = join(root, 'assets', 'sounds');
mkdirSync(soundsDir, { recursive: true });
const dest = join(soundsDir, fileName);
writeFileSync(dest, buf);
console.log(`✓ assets/sounds/${fileName} (${buf.length} bayt)`);

// 4) app.config.ts sounds dizisine ekle (yoksa)
const configPath = join(root, 'app.config.ts');
let config = readFileSync(configPath, 'utf8');
const entry = `'./assets/sounds/${fileName}'`;
if (config.includes(entry)) {
  console.log('• app.config.ts zaten içeriyor.');
} else {
  const soundsRe = /(sounds:\s*\[)([^\]]*)(\])/;
  const m = config.match(soundsRe);
  if (!m) {
    console.error('app.config.ts içinde sounds: [...] dizisi bulunamadı; elle ekleyin:', entry);
  } else {
    const items = m[2].trim();
    const sep = items.endsWith(',') || items === '' ? ' ' : ', ';
    config = config.replace(soundsRe, `$1${items}${sep}${entry},$3`);
    writeFileSync(configPath, config);
    console.log(`✓ app.config.ts sounds dizisine eklendi: ${entry}`);
  }
}

// 5) DB'de bundled_file işaretle
const esc = fileName.replace(/'/g, "''");
const sql = `update public.prayer_audio set bundled_file = '${esc}', updated_at = now() where id = '${row.id}';`;
const qRes = await fetch(
  `https://api.supabase.com/v1/projects/${projectRef}/database/query`,
  {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  },
);
if (!qRes.ok) {
  console.error(`DB güncellemesi başarısız: ${qRes.status} ${await qRes.text()}`);
  process.exit(1);
}
console.log(`✓ prayer_audio.bundled_file = '${fileName}'`);

console.log(`
Sonraki adımlar:
  1. Yeni native build gerekli (ses binary'ye girer):
       npx expo prebuild --clean   veya EAS build
     dev-client kullanıyorsan yeniden derlemen gerekir.
  2. Uygulama içi ses hemen çalışır (Supabase URL'den çalar); bildirim
     sesi yeni build'den sonra devreye girer.
  3. Varsayılan yaptıysan (${arg === 'default' ? 'evet' : 'hayır'}) tüm
     tercihsiz kullanıcılar bu sesi alır; kullanıcılar ayarlardan
     "Sistem sesi"ne dönebilir.
`);
