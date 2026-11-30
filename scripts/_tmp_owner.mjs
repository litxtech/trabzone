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

const { data: prop } = await db.from('acc_properties').select('id,name,owner_id,status').eq('status','published').limit(1).maybeSingle();
console.log('prop', prop);
if (prop) {
  const { data: staff } = await db.from('acc_staff').select('user_id,role,status').eq('property_id', prop.id);
  console.log('staff', staff);
  const ids = new Set([prop.owner_id, ...(staff ?? []).map((s) => s.user_id)]);
  for (const id of ids) {
    const { data } = await db.auth.admin.getUserById(id);
    console.log('user', id, data?.user?.email);
  }
}
const { data: list } = await db.auth.admin.listUsers({ page: 1, perPage: 10 });
console.log('users', list?.users?.map((u) => u.email));
