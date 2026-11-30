// R2 nesnelerine `Cache-Control: public, max-age=31536000, immutable` ekler.
//
// Yeni yüklemeler PUT başlığında bu değeri gönderir (src/features/media/
// r2-service.ts); bu script daha önce yüklenmiş nesnelerin üstüne aynı
// metadata'yı CopyObject (REPLACE) ile yazar. Content-Type korunur.
//
// Kullanım: node scripts/r2-cache-backfill.mjs [--dry-run] [--prefix demo/]

import { createHash, createHmac } from 'node:crypto';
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

const accountId = env.R2_ACCOUNT_ID;
const bucket = env.R2_BUCKET_NAME;
const accessKey = env.R2_ACCESS_KEY_ID;
const secretKey = env.R2_SECRET_ACCESS_KEY;
const dryRun = process.argv.includes('--dry-run');
const prefixArg = process.argv.indexOf('--prefix');
const prefix = prefixArg >= 0 ? process.argv[prefixArg + 1] : '';

if (!accountId || !bucket || !accessKey || !secretKey) {
  console.error('R2_ACCOUNT_ID / R2_BUCKET_NAME / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY gerekli.');
  process.exit(1);
}

const host = `${accountId}.r2.cloudflarestorage.com`;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
const CACHE_CONTROL = 'public, max-age=31536000, immutable';

function signedRequest(method, path, { query = {}, headers = {}, body = '' } = {}) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const payloadHash = sha256(body);

  const canonicalUri = path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const canonicalQuery = Object.entries(query)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');

  const allHeaders = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
  };
  const sortedHeaders = Object.keys(allHeaders).sort();
  const canonicalHeaders = sortedHeaders.map((key) => `${key}:${allHeaders[key]}\n`).join('');
  const signedHeaders = sortedHeaders.join(';');

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonicalRequest)].join('\n');

  const kSigning = hmac(hmac(hmac(hmac(`AWS4${secretKey}`, dateStamp), 'auto'), 's3'), 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const outgoing = {
    Authorization:
      `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...headers,
  };

  const url = `https://${host}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
  return { url, init: { method, headers: outgoing, ...(body ? { body } : {}) } };
}

async function listKeys() {
  const keys = [];
  let token;
  do {
    const query = { 'list-type': '2', 'max-keys': '1000' };
    if (prefix) query.prefix = prefix;
    if (token) query['continuation-token'] = token;
    const call = signedRequest('GET', `/${bucket}`, { query });
    const res = await fetch(call.url, call.init);
    if (!res.ok) throw new Error(`ListObjects ${res.status}: ${await res.text()}`);
    const xml = await res.text();
    for (const match of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) {
      keys.push(match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
    const next = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/);
    token = truncated && next ? next[1] : undefined;
  } while (token);
  return keys;
}

async function head(key) {
  const call = signedRequest('HEAD', `/${bucket}/${key}`);
  const res = await fetch(call.url, { method: 'HEAD', headers: call.init.headers });
  return {
    ok: res.ok,
    contentType: res.headers.get('content-type') ?? 'application/octet-stream',
    cacheControl: res.headers.get('cache-control'),
  };
}

async function setCacheControl(key, contentType) {
  const call = signedRequest('PUT', `/${bucket}/${key}`, {
    headers: {
      'x-amz-copy-source': `/${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`,
      'x-amz-metadata-directive': 'REPLACE',
      'Cache-Control': CACHE_CONTROL,
      'Content-Type': contentType,
    },
  });
  const res = await fetch(call.url, call.init);
  if (!res.ok) throw new Error(`CopyObject ${key}: ${res.status} ${await res.text()}`);
}

const keys = await listKeys();
console.log(`${keys.length} nesne listelendi${prefix ? ` (prefix: ${prefix})` : ''}.`);

let updated = 0;
let skipped = 0;
let failed = 0;
const CONCURRENCY = 8;

for (let i = 0; i < keys.length; i += CONCURRENCY) {
  await Promise.all(
    keys.slice(i, i + CONCURRENCY).map(async (key) => {
      try {
        const meta = await head(key);
        if (!meta.ok) {
          failed += 1;
          return;
        }
        if (meta.cacheControl === CACHE_CONTROL) {
          skipped += 1;
          return;
        }
        if (dryRun) {
          updated += 1;
          return;
        }
        await setCacheControl(key, meta.contentType);
        updated += 1;
      } catch (error) {
        failed += 1;
        console.error(`HATA ${key}: ${error.message}`);
      }
    }),
  );
  process.stdout.write(`\r${Math.min(i + CONCURRENCY, keys.length)}/${keys.length}`);
}

console.log(`\nBitti: ${updated} güncellendi, ${skipped} zaten doğru, ${failed} hata${dryRun ? ' (dry-run)' : ''}.`);
