// vercel.json -> worker/routes.json üretir. Dağıtım öncesi çalıştırılır:
//   node scripts/gen-worker-routes.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vercel = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));

const routes = {
  redirects: vercel.redirects ?? [],
  rewrites: vercel.rewrites ?? [],
  headers: vercel.headers ?? [],
};

mkdirSync(join(root, 'worker'), { recursive: true });
writeFileSync(
  join(root, 'worker', 'routes.json'),
  JSON.stringify(routes, null, 2) + '\n',
  'utf8',
);
console.log(
  `worker/routes.json yazıldı: ${routes.redirects.length} redirect, ` +
    `${routes.rewrites.length} rewrite, ${routes.headers.length} header kuralı`,
);
