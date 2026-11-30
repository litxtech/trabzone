const fs = require('node:fs');
const path = 'supabase/migrations/0207_place_search_real_businesses.sql';
const env = fs.readFileSync('.env', 'utf8');
const token = env.split(/\r?\n/).find((l) => l.startsWith('SUPABASE_ACCESS_TOKEN=')).split('=').slice(1).join('=').trim().replace(/^"|"$/g, '');
const sql = fs.readFileSync(path, 'utf8');
(async () => {
  const res = await fetch('https://api.supabase.com/v1/projects/nzvoufcywppavaioirac/database/query', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  console.log(res.status, text.slice(0, 800));
})();
