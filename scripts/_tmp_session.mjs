import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(join(process.cwd(), '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
);
const db = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const email = 'sonertoprak97@gmail.com';
const redirect = process.argv[2] ?? 'http://localhost:8081/konaklama';
const { data, error } = await db.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: redirect } });
if (error) throw error;
const res = await fetch(data.properties.action_link, { redirect: 'manual' });
const location = res.headers.get('location');
console.log('status', res.status, 'location', location?.slice(0, 80));
const hash = new URLSearchParams(new URL(location).hash.slice(1));
const accessToken = hash.get('access_token');
const refreshToken = hash.get('refresh_token');
const expiresAt = Number(hash.get('expires_at'));
const userRes = await fetch(`${env.EXPO_PUBLIC_SUPABASE_URL}/auth/v1/user`, {
  headers: { apikey: env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${accessToken}` },
});
const user = await userRes.json();
const session = { access_token: accessToken, refresh_token: refreshToken, expires_at: expiresAt, expires_in: 3600, token_type: 'bearer', user };
console.log(JSON.stringify(session));
writeFileSync(join(process.cwd(), '.tmp-session.json'), JSON.stringify(session));
