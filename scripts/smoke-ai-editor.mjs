// Trabzone AI Haber Editörü uçtan uca duman testi.
// Kullanım: node scripts/smoke-ai-editor.mjs [--skip-research]
// --skip-research: DeepSeek araştırma işini başlatmaz (yalnızca yetki/RPC testleri).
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

const url = env.EXPO_PUBLIC_SUPABASE_URL;
const anon = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const service = env.SUPABASE_SERVICE_ROLE_KEY;
const managementToken = env.SUPABASE_ACCESS_TOKEN;
const projectRef = env.SUPABASE_PROJECT_REF;
const functionsUrl = `${url}/functions/v1/ai-news-editor`;

if (!url || !anon || !service || !managementToken || !projectRef) {
  console.error('missing env credentials');
  process.exit(1);
}

const skipResearch = process.argv.includes('--skip-research');

const results = [];
const record = (id, name, ok, detail = '') => {
  const status = ok ? 'PASS' : 'FAIL';
  results.push({ id, name, status, detail });
  console.log(`${status} ${String(id).padStart(2)} ${name}${detail ? ` — ${detail}` : ''}`);
};

async function sql(query) {
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${projectRef}/database/query`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${managementToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
    },
  );
  const text = await response.text();
  if (!response.ok) throw new Error(`sql ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const request = async (path, { method = 'GET', token, body, key = anon } = {}) => {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${url}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data;
  const text = await response.text();
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, ok: response.ok, data, text };
};

const rpc = (token, fn, args = {}) =>
  request(`/rest/v1/rpc/${fn}`, { method: 'POST', token, body: args });

const invoke = (token, body) =>
  request('/functions/v1/ai-news-editor', { method: 'POST', token, body });

const stamp = Date.now().toString(36);
const accounts = {
  editor: { email: `aie.edit.${stamp}@example.com`, password: `Ai!Edit-${stamp}-Pass9` },
  plain: { email: `aie.plain.${stamp}@example.com`, password: `Ai!Plain-${stamp}-Pass9` },
};

const createdUserIds = [];
const tokens = {};
let editorGrantId = null;
const articleIds = [];
const jobIds = [];

async function createUser(label) {
  const { status, data } = await request('/auth/v1/admin/users', {
    method: 'POST',
    token: service,
    key: service,
    body: {
      email: accounts[label].email,
      password: accounts[label].password,
      email_confirm: true,
    },
  });
  if (status >= 300) throw new Error(`create ${label}: ${JSON.stringify(data)}`);
  createdUserIds.push(data.id);
  const signIn = await request('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email: accounts[label].email, password: accounts[label].password },
  });
  if (!signIn.ok) throw new Error(`signin ${label}: ${JSON.stringify(signIn.data)}`);
  tokens[label] = signIn.data.access_token;
  return data.id;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function cleanup() {
  // Makaleleri sahibinin token'ı ile sil (RLS/RPC yolu da test edilmiş olur).
  for (const id of articleIds) {
    await rpc(tokens.editor, 'ai_editor_article_action', {
      p_article_id: id,
      p_action: 'delete',
    }).catch(() => null);
  }
  for (const id of jobIds) {
    await sql(`delete from public.ai_editor_jobs where id = '${id}'`).catch(() => null);
  }
  if (editorGrantId) {
    await sql(`delete from public.ai_editor_grants where user_id = '${editorGrantId}'`).catch(
      () => null,
    );
  }
  // Kalan ilişkisel kayıtları süpür.
  for (const id of createdUserIds) {
    await sql(`delete from public.ai_editor_actions where actor_id = '${id}'`).catch(() => null);
    await sql(`delete from public.ai_editor_revisions where article_id in (select id from public.ai_editor_articles where owner_id='${id}')`).catch(() => null);
    await sql(`delete from public.ai_editor_article_sources where article_id in (select id from public.ai_editor_articles where owner_id='${id}')`).catch(() => null);
    await sql(`delete from public.ai_editor_articles where owner_id='${id}'`).catch(() => null);
    await request(`/auth/v1/admin/users/${id}`, {
      method: 'DELETE',
      token: service,
      key: service,
    }).catch(() => null);
  }
}

const main = async () => {
  console.log('AI Haber Editörü smoke test —', new Date().toISOString());

  // --- Kullanıcılar -------------------------------------------------------
  const editorId = await createUser('editor');
  const plainId = await createUser('plain');
  editorGrantId = editorId;
  console.log(`editor=${editorId} plain=${plainId}`);

  // --- 1) Yetkisiz kullanıcı ----------------------------------------------
  const plainAccess = await rpc(tokens.plain, 'ai_editor_access');
  record(
    1,
    'Yetkisiz erişim reddedilir (RPC)',
    plainAccess.ok && plainAccess.data?.allowed === false,
    JSON.stringify(plainAccess.data ?? plainAccess.text).slice(0, 160),
  );

  const plainStatus = await invoke(tokens.plain, { action: 'status' });
  record(
    1,
    'Yetkisiz status allowed=false',
    plainStatus.ok && plainStatus.data?.allowed === false,
    `http=${plainStatus.status}`,
  );

  const plainResearch = await invoke(tokens.plain, {
    action: 'research_start',
    kind: 'custom',
    query: 'test',
  });
  record(
    1,
    'Yetkisiz araştırma başlatılamaz',
    plainResearch.status === 403,
    `http=${plainResearch.status} ${String(plainResearch.text).slice(0, 120)}`,
  );

  const plainArticles = await rpc(tokens.plain, 'ai_editor_articles_list', {
    p_section: 'drafts',
  });
  record(
    1,
    'Yetkisiz makale listesi reddedilir',
    !plainArticles.ok,
    String(plainArticles.text).slice(0, 120),
  );

  // --- 2) Yetki verme ------------------------------------------------------
  await sql(
    `insert into public.ai_editor_grants (user_id, can_use, note, granted_by)
     values ('${editorId}', true, 'smoke test', null)
     on conflict (user_id) do update set can_use = true, revoked_at = null`,
  );

  const editorAccess = await rpc(tokens.editor, 'ai_editor_access');
  record(
    2,
    'Grant sonrası erişim verilir',
    editorAccess.ok &&
      editorAccess.data?.allowed === true &&
      editorAccess.data?.via_grant === true,
    JSON.stringify(editorAccess.data).slice(0, 200),
  );
  record(
    2,
    'Composer simgesi yetkiliye açık',
    editorAccess.data?.composer_icon === true,
  );

  const editorStatus = await invoke(tokens.editor, { action: 'status' });
  record(
    2,
    'Durum: DeepSeek bağlı',
    editorStatus.ok && editorStatus.data?.deepseek_configured === true,
    JSON.stringify(editorStatus.data).slice(0, 200),
  );

  // --- 3) Kaynak listesi ----------------------------------------------------
  const sources = await rpc(tokens.editor, 'ai_editor_sources');
  record(
    3,
    'Editör kaynakları listelenir',
    sources.ok && Array.isArray(sources.data?.items) && sources.data.items.length > 0,
    `toplam_aktif=${sources.data?.total_active}`,
  );

  const settings = await rpc(tokens.editor, 'ai_editor_public_settings');
  record(
    3,
    'Herkese açık editör ayarları',
    settings.ok && Array.isArray(settings.data?.categories),
    `kategoriler=${settings.data?.categories?.length ?? 0}`,
  );

  if (skipResearch) {
    console.log('SKIP araştırma testi (--skip-research)');
  } else {
    // --- 4) Araştırma --------------------------------------------------------
    const start = await invoke(tokens.editor, {
      action: 'research_start',
      kind: 'custom',
      query: 'Trabzon\'da bugün önemli gelişmeler',
      instruction: 'Kısa ve tarafsız hazırla.',
    });
    const jobId = start.data?.job?.id;
    record(
      4,
      'Araştırma işi başlatılır',
      start.ok && start.status === 200 && typeof jobId === 'string',
      `http=${start.status} ${String(start.text).slice(0, 160)}`,
    );
    if (jobId) jobIds.push(jobId);

    if (jobId) {
      let finalJob = null;
      const deadline = Date.now() + 8 * 60 * 1000;
      while (Date.now() < deadline) {
        await sleep(10_000);
        const got = await rpc(tokens.editor, 'ai_editor_job_get', { p_job_id: jobId });
        finalJob = got.data;
        const status = finalJob?.status;
        process.stdout.write(`\r  job=${status} `);
        if (status === 'completed' || status === 'failed' || status === 'cancelled') break;
      }
      console.log();
      record(
        4,
        'Araştırma tamamlanır',
        finalJob?.status === 'completed',
        `status=${finalJob?.status} error=${String(finalJob?.error ?? '').slice(0, 160)}`,
      );
      const stats = finalJob?.stats ?? {};
      record(
        4,
        'Araştırma istatistikleri anlamlı',
        (stats.searches ?? 0) > 0 && (stats.articles_created ?? 0) > 0,
        JSON.stringify(stats).slice(0, 240),
      );

      // --- 5) Makaleler ------------------------------------------------------
      const list = await rpc(tokens.editor, 'ai_editor_articles_list', {
        p_section: 'drafts',
        p_limit: 10,
      });
      const items = list.data?.items ?? [];
      record(
        5,
        'Taslak listesi haber içerir',
        list.ok && items.length > 0,
        `adet=${items.length}`,
      );

      const articleId = items.find((a) => a.job_id === jobId)?.id ?? items[0]?.id;
      if (articleId) {
        articleIds.push(articleId);
        const detail = await rpc(tokens.editor, 'ai_editor_article_get', {
          p_article_id: articleId,
        });
        const article = detail.data;
        record(
          5,
          'Makale detayı + kaynaklar',
          detail.ok &&
            typeof article?.title === 'string' &&
            article.title.length > 10 &&
            (article.sources ?? []).length > 0,
          `kaynak=${(article?.sources ?? []).length} durum=${article?.status}`,
        );
        record(
          5,
          'Doğrulama verisi mevcut',
          detail.ok && typeof article?.verification === 'object',
          `bağımsız=${article?.independent_sources} risk=${article?.risk_level}`,
        );

        // --- 6) Editör aksiyonları ------------------------------------------
        const like = await rpc(tokens.editor, 'ai_editor_article_action', {
          p_article_id: articleId,
          p_action: 'like',
        });
        record(6, 'Beğen', like.ok && like.data?.status === 'liked', JSON.stringify(like.data));

        const save = await rpc(tokens.editor, 'ai_editor_article_save', {
          p_article_id: articleId,
          p_payload: { spot: `${article.spot ?? ''} (smoke)` },
        });
        record(
          6,
          'Elle düzenleme revizyon oluşturur',
          save.ok && (save.data?.version ?? 0) >= 2,
          JSON.stringify(save.data),
        );

        const revs = await rpc(tokens.editor, 'ai_editor_revisions_list', {
          p_article_id: articleId,
        });
        record(
          6,
          'Revizyon listesi',
          revs.ok && (revs.data?.items ?? []).length >= 2,
          `adet=${revs.data?.items?.length}`,
        );

        const firstRev = (revs.data?.items ?? []).slice(-1)[0];
        if (firstRev) {
          const restore = await rpc(tokens.editor, 'ai_editor_revision_restore', {
            p_article_id: articleId,
            p_revision_id: firstRev.id,
          });
          record(6, 'Revizyon geri yükleme', restore.ok, JSON.stringify(restore.data));
        }

        const share = await rpc(tokens.editor, 'ai_editor_article_share_mark', {
          p_article_id: articleId,
        });
        record(6, 'Paylaşım işareti', share.ok, JSON.stringify(share.data).slice(0, 120));

        const ready = await rpc(tokens.editor, 'ai_editor_article_action', {
          p_article_id: articleId,
          p_action: 'ready',
        });
        record(
          6,
          'Yayına hazırla',
          ready.ok && ready.data?.status === 'publish_ready',
          JSON.stringify(ready.data),
        );

        const readyList = await rpc(tokens.editor, 'ai_editor_articles_list', {
          p_section: 'ready',
          p_limit: 10,
        });
        record(
          6,
          'Yayına hazır listesinde görünür',
          readyList.ok && (readyList.data?.items ?? []).some((a) => a.id === articleId),
        );
      }
    }
  }

  const failed = results.filter((r) => r.status === 'FAIL');
  console.log(`\n${results.length - failed.length}/${results.length} PASS`);
  if (failed.length) {
    console.log('FAILURES:', failed.map((f) => `${f.id}:${f.name}`).join(' | '));
    process.exitCode = 1;
  }
};

try {
  await main();
} finally {
  await cleanup();
}
