import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';

const root = process.cwd();
const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.includes('=') && !line.trim().startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);
const db = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: props, error } = await db
  .from('acc_properties')
  .select('id,name,status,cover_path,acc_room_types(id,name,active,sort_order)')
  .eq('status', 'published')
  .limit(10);
if (error) throw error;
console.log('published props:', props?.length);
for (const p of props ?? []) {
  const { data: media } = await db
    .from('acc_property_media')
    .select('id,kind,category,room_type_id,storage_path,status,cover,sort_order')
    .eq('property_id', p.id);
  const byKind = (media ?? []).reduce((a, m) => ((a[m.kind] = (a[m.kind] ?? 0) + 1), a), {});
  const byStatus = (media ?? []).reduce((a, m) => ((a[m.status] = (a[m.status] ?? 0) + 1), a), {});
  console.log('\nPROPERTY', p.id, p.name, 'cover:', p.cover_path);
  console.log(' media kinds:', byKind, 'statuses:', byStatus);
  console.log(' room types:', (p.acc_room_types ?? []).length);
  for (const rt of p.acc_room_types ?? []) {
    const roomMedia = (media ?? []).filter((m) => m.room_type_id === rt.id);
    console.log(`  - ${rt.name} (${rt.id}) active=${rt.active} media=${roomMedia.length}`, roomMedia.map((m) => `${m.kind}/${m.status}/${m.storage_path?.slice(-28)}`));
  }
  console.log(' videos:', (media ?? []).filter((m) => m.kind === 'video').map((m) => ({ status: m.status, cat: m.category, room: m.room_type_id, path: m.storage_path?.slice(-40) })));
}
