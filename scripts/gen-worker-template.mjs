// dist/index.html -> worker/template.js üretir. SEO sunucu fonksiyonları
// (server/seo.js getTemplate) Workers'ta dosya sistemi okuyamadığı için
// şablonu bu modül üzerinden alır. `npm run build:web` sonrası çalıştır.
//
// Ayrıca dist/index.html üzerinde iki küçük düzeltme yapar (idempotent):
//   1) <meta charset> ilk 1024 bayt içine taşınır (Lighthouse charset denetimi).
//   2) media.trabzoneapp.com için preconnect eklenir (LCP kaynakları).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexPath = join(root, 'dist', 'index.html');
let html = readFileSync(indexPath, 'utf8');

// 1) charset'i <head> açılışının hemen ardına taşı
const charsetRe = /\s*<meta charset="utf-8"\s*\/?>/i;
const charsetMatch = html.match(charsetRe);
if (charsetMatch && html.indexOf(charsetMatch[0]) > 1024) {
  html = html.replace(charsetRe, '');
  html = html.replace(/<head([^>]*)>/i, `<head$1>\n    <meta charset="utf-8" />`);
}

// 2) R2 medya alanı için preconnect (yoksa ekle)
if (!html.includes('media.trabzoneapp.com') || !/rel="preconnect"[^>]*media\.trabzoneapp\.com/.test(html)) {
  const inject =
    '    <link rel="preconnect" href="https://media.trabzoneapp.com" crossorigin />\n' +
    '    <link rel="dns-prefetch" href="https://media.trabzoneapp.com" />\n';
  if (/<meta charset="utf-8"\s*\/?>/i.test(html)) {
    html = html.replace(/(<meta charset="utf-8"\s*\/?>)/i, `$1\n${inject.trimEnd()}`);
  }
}

writeFileSync(indexPath, html, 'utf8');

mkdirSync(join(root, 'worker'), { recursive: true });
writeFileSync(
  join(root, 'worker', 'template.js'),
  `// Otomatik üretildi: scripts/gen-worker-template.mjs — düzenlemeyin.\n` +
    `export const TZ_TEMPLATE_HTML = ${JSON.stringify(html)};\n`,
  'utf8',
);
console.log(`worker/template.js yazıldı (${html.length} karakter)`);
