import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(join(process.cwd(), '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const db = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const email = process.argv[2] ?? 'sonertoprak97@gmail.com';
const { data, error } = await db.auth.admin.generateLink({
  type: 'magiclink',
  email,
  options: { redirectTo: process.argv[3] ?? 'http://localhost:8081/' },
});
if (error) throw error;
console.log(data.properties.action_link);
