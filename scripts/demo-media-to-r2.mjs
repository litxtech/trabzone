// Demo görsellerini Supabase Storage'dan R2'ye taşır.
//
// `tmp/demo-webp/*.webp` dosyalarını (önce `python` ile JPG→WebP dönüştürülmüş
// olmalı) R2'ye `<bucket>/demo/r2/<ad>.webp` anahtarıyla yükler ve immutable
// Cache-Control metadata'sı yazar. Ardından veritabanındaki `demo/*.jpg`
// yollarını `demo/r2/*.webp` olarak güncellemek için SQL önerir.
//
// Kullanım:
//   python -c "<PIL dönüştürme>"   # veya aşağıdaki not
//   node scripts/demo-media-to-r2.mjs [--dry-run]

import { readFileSync, readdirSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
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

const accountId = env.R2_ACCOUNT_ID;
const r2Bucket = env.R2_BUCKET_NAME;
const accessKey = env.R2_ACCESS_KEY_ID;
const secretKey = env.R2_SECRET_ACCESS_KEY;
const dryRun = process.argv.includes('--dry-run');
const dirArg = process.argv.indexOf('--dir');
const SRC_DIR = dirArg >= 0 ? process.argv[dirArg + 1] : join(root, 'tmp/demo-webp');

if (!accountId || !r2Bucket || !accessKey || !secretKey) {
  console.error('R2 kimlik bilgileri .env içinde gerekli.');
  process.exit(1);
}

const host = `${accountId}.r2.cloudflarestorage.com`;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

function signedPut(key, body, contentType) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const payloadHash = sha256(body);

  // Fiziksel nesne anahtarı r2-sign ile aynı biçimdedir:
  // /<R2 bucket>/<medya bucket>/<path>
  const canonicalUri = `/${[r2Bucket, ...key.split('/')].map(encodeURIComponent).join('/')}`;
  const headers = {
    host,
    'cache-control': CACHE_CONTROL,
    'content-type': contentType,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const sorted = Object.keys(headers).sort();
  const canonicalHeaders = sorted.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = sorted.join(';');
  const canonicalRequest = ['PUT', canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, dateStamp), 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    url: `https://${host}${canonicalUri}`,
    init: {
      method: 'PUT',
      headers: {
        Authorization:
          `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, ` +
          `SignedHeaders=${signedHeaders}, Signature=${signature}`,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        'Content-Type': contentType,
        'Cache-Control': CACHE_CONTROL,
      },
      body,
    },
  };
}

const bucketFor = (name) =>
  name.startsWith('estate-')
    ? 'real-estate-media'
    : name.startsWith('market-')
      ? 'listing-images'
      : 'ride-vehicle-photos';

const files = readdirSync(SRC_DIR).filter((f) => f.endsWith('.webp'));
if (files.length === 0) {
  console.error(`${SRC_DIR} içinde .webp dosyası yok. Önce JPG→WebP dönüştürme adımını çalıştır.`);
  process.exit(1);
}

let ok = 0;
for (const file of files) {
  const name = file.replace(/\.webp$/, '');
  const bucket = bucketFor(name);
  const key = `${bucket}/demo/r2/${file}`;
  if (dryRun) {
    console.log(`[dry-run] ${key}`);
    ok += 1;
    continue;
  }
  const body = readFileSync(join(SRC_DIR, file));
  const call = signedPut(key, body, 'image/webp');
  const res = await fetch(call.url, call.init);
  if (!res.ok) {
    console.error(`HATA ${key}: ${res.status} ${await res.text()}`);
    continue;
  }
  ok += 1;
  console.log(`${key} (${Math.round(body.length / 1024)} KB)`);
}

console.log(`\n${ok}/${files.length} dosya yüklendi.`);
console.log('Şimdi DB yollarını güncelle (aşağıdaki SQL):');
console.log(`  update real_estate_media set storage_path = 'demo/r2/' || regexp_replace(storage_path, '^demo/(.+)\\.jpg$', '\\1') || '.webp' where storage_path like 'demo/%.jpg';`);
console.log(`  update marketplace_listing_images set storage_path = 'demo/r2/' || regexp_replace(storage_path, '^demo/(.+)\\.jpg$', '\\1') || '.webp' where storage_path like 'demo/%.jpg';`);
console.log(`  update ride_vehicles set photo_paths = (select array_agg(case when p like 'demo/%.jpg' then 'demo/r2/' || regexp_replace(p, '^demo/(.+)\\.jpg$', '\\1') || '.webp' else p end) from unnest(photo_paths) p) where photo_paths::text like '%demo/%';`);
