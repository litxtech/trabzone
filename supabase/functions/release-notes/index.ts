// release-notes: sürüm kartı (app.release) için AI yenilik notu taslağı üretir.
//
// Kaynak: istemci `commits` listesi gönderirse o (yerel git — push'suz
// çalışmalarda güncel); yoksa GitHub'daki public repo commit geçmişi
// (litxtech/trabzone). `version` da gönderilebilir; yoksa app.config.ts
// GitHub raw'dan okunur.
// Akış:
//   1. Yetki: `Authorization: Bearer <service_role>` (scripts/release-notes.mjs)
//      veya admin JWT → `admin_release_notes_check` RPC'si (settings.manage).
//   2. Sürüm numarası + commit listesi toplanır.
//   3. DeepSeek ile kullanıcıya dönük, modern Türkçe madde listesi üretir.
//   4. Sonucu YAZMAZ — taslak olarak döner. Yayın admin panelinden
//      admin_settings_set ile (denetimli) ya da script ile yapılır.
//
// Gizli değerler (Supabase secrets):
//   DEEPSEEK_API_KEY  (zorunlu — blog fonksiyonlarıyla aynı anahtar)
//   DEEPSEEK_BASE_URL (opsiyonel)
//   GITHUB_TOKEN      (opsiyonel — yoksa kimliksiz istek, 60 istek/saat)

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

import { deepseekApiKey } from '../_shared/deepseek-key.ts';

const GITHUB_REPO = 'litxtech/trabzone';
const GITHUB_BRANCH = 'main';
const USER_AGENT = 'TrabzoneReleaseNotes/1.0 (https://trabzone.app; contact@trabzone.app)';

// Commit özetlerinde gürültü sayılan kalıplar — bunlar not üretimine girmez.
// "checkpoint" bilerek dışarıda: bu repoda checkpoint commit'leri birikmiş
// gerçek çalışmaları özetlediği için kullanıcıya dönük bilgi taşır.
const NOISE_PATTERN = /^(merge\b|chore\b|wip\b|tmp\b|temp\b|debug\b|deneme|geçici)/i;

type RequestBody = {
  /** İstemcinin sağladığı commit özetleri (script yerel git'ten gönderir). */
  commits?: unknown;
  /** İstemcinin bildiği sürüm — verilirse GitHub'dan okunmaz. */
  version?: string;
  since_sha?: string;
  since_date?: string;
  limit?: number;
  extra_instructions?: string;
};

type CommitItem = { sha: string; subject: string };

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function env(name: string): string {
  return (Deno.env.get(name) ?? '').trim();
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

async function rpc(
  name: string,
  args: Record<string, unknown>,
  token: string,
): Promise<{ data: unknown; error: string | null }> {
  const base = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  const response = await fetch(`${base}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: anon,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args ?? {}),
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text);
      message = parsed.message ?? parsed.error ?? message;
    } catch {
      // Ham metin yeterli.
    }
    return { data: null, error: message };
  }
  return { data: text ? JSON.parse(text) : null, error: null };
}

function githubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/vnd.github+json',
  };
  const token = env('GITHUB_TOKEN') || env('GH_TOKEN');
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function githubGet(path: string): Promise<{ ok: boolean; status: number; data: unknown }> {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: githubHeaders(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return { ok: false, status: response.status, data: null };
  return { ok: true, status: response.status, data: await response.json() };
}

/** app.config.ts içinden `version: 'x.y.z'` değerini çeker. */
async function fetchAppVersion(): Promise<string> {
  try {
    const response = await fetch(
      `https://raw.githubusercontent.com/${GITHUB_REPO}/${GITHUB_BRANCH}/app.config.ts`,
      { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15_000) },
    );
    if (!response.ok) return '';
    const text = await response.text();
    const match = text.match(/\bversion:\s*['"`]([^'"`]+)['"`]/);
    return match?.[1]?.trim() ?? '';
  } catch {
    return '';
  }
}

type GithubCommit = {
  sha?: string;
  commit?: { message?: string };
};

function cleanSubject(subject: string): string {
  return subject
    .replace(/^checkpoint\([^)]*\):\s*/i, '')
    .trim();
}

function toCommitItem(raw: GithubCommit): CommitItem | null {
  const subject = cleanSubject(asString(raw.commit?.message).split('\n')[0] ?? '');
  if (subject.length < 8 || NOISE_PATTERN.test(subject)) return null;
  return { sha: asString(raw.sha).slice(0, 7), subject: subject.slice(0, 160) };
}

/** İstemciden gelen ham commit özeti listesini aynı temizleme süzgecinden geçirir. */
function cleanProvidedCommits(value: unknown, limit: number): CommitItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const items: CommitItem[] = [];
  for (const entry of value) {
    const subject = cleanSubject(asString(entry)).slice(0, 160);
    if (subject.length < 8 || NOISE_PATTERN.test(subject) || seen.has(subject)) continue;
    seen.add(subject);
    items.push({ sha: '', subject });
    if (items.length >= limit) break;
  }
  return items;
}

/**
 * Commit listesini çeker. Sıra: since_sha compare → since_date filtreli liste
 * → son commit'ler. GitHub erişilemezse boş liste döner (fonksiyon yine de
 * el yazısı notlar için "rewrite" modunda çalışabilir).
 */
async function fetchCommits(input: {
  sinceSha: string;
  sinceDate: string;
  limit: number;
}): Promise<{ commits: CommitItem[]; range: string }> {
  const perPage = Math.min(Math.max(input.limit, 10), 100);

  if (input.sinceSha) {
    const compare = await githubGet(
      `/repos/${GITHUB_REPO}/compare/${encodeURIComponent(input.sinceSha)}...${GITHUB_BRANCH}`,
    );
    if (compare.ok && Array.isArray((compare.data as { commits?: unknown }).commits)) {
      const items = ((compare.data as { commits: GithubCommit[] }).commits ?? [])
        .map(toCommitItem)
        .filter((item): item is CommitItem => item !== null)
        .slice(-perPage);
      if (items.length > 0) {
        return { commits: items, range: `${input.sinceSha}...${GITHUB_BRANCH}` };
      }
    }
    // Compare başarısızsa (sha itilmiş/force-push vb.) tarih filtresine düş.
  }

  const params = new URLSearchParams({ sha: GITHUB_BRANCH, per_page: String(perPage) });
  if (input.sinceDate) params.set('since', input.sinceDate);
  const list = await githubGet(`/repos/${GITHUB_REPO}/commits?${params}`);
  if (!list.ok || !Array.isArray(list.data)) return { commits: [], range: '' };
  const commits = (list.data as GithubCommit[])
    .map(toCommitItem)
    .filter((item): item is CommitItem => item !== null)
    .reverse(); // API yeniden eskiye döner; eskiden yeniye çevir.
  return {
    commits,
    range: input.sinceDate ? `since ${input.sinceDate}` : `son ${perPage} commit`,
  };
}

function parseJsonObject(raw: string): Record<string, unknown> {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Yeni deneme aşağıda.
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Boş nesne.
    }
  }
  return {};
}

async function callDeepSeek(messages: { role: string; content: string }[]): Promise<{
  content: string;
}> {
  const apiKey = await deepseekApiKey();
  if (!apiKey) throw new Error('deepseek_key_missing');
  const base = (env('DEEPSEEK_BASE_URL') || 'https://api.deepseek.com').replace(/\/+$/, '');
  const response = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'deepseek-chat',
      messages,
      temperature: 0.4,
      max_tokens: 1600,
      stream: false,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  const text = await response.text();
  if (!response.ok) {
    let detail = text.slice(0, 300);
    try {
      const parsed = JSON.parse(text);
      detail = parsed.error?.message ?? parsed.message ?? detail;
    } catch {
      // Ham metin.
    }
    throw new Error(`deepseek_${response.status}: ${detail}`);
  }
  const payload = JSON.parse(text);
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('deepseek_empty_response');
  }
  if (asString(payload?.choices?.[0]?.finish_reason) === 'length') {
    throw new Error('deepseek_truncated');
  }
  return { content };
}

function buildPrompt(input: {
  version: string;
  commits: CommitItem[];
  extraInstructions: string;
}): string {
  const commitLines = input.commits.map((c) => `- ${c.subject}`).join('\n');
  return `Uygulama sürümü: ${input.version || 'belirtilmedi'}

Aşağıdaki liste, son yayınlanan sürüm notundan bu yana depoya giren çalışma özetlerini (commit mesajları) gösteriyor. Bunlardan SON KULLANICIYA anlatılabilir yenilik ve iyileştirmeleri seçip her biri için tek cümlelik, sade Türkçe bir madde üret.

Kurallar:
- 4-10 madde üret; gerçekten az değişiklik varsa daha az madde yeterli, uydurma madde ekleme.
- Önce yeni özellikler, sonra iyileştirmeler ve hata düzeltmeleri.
- "feat:", "fix:", "checkpoint" gibi ön ek ve etiketleri yazma; commit metnini birebir kopyalama, yeniden ifade et.
- Teknik detay yazma: dosya adı, kütüphane, RPC, migration, branch, hash gibi iç çalışma bilgileri kullanıcıya gösterilmez. Kullanıcıya faydayı anlat ("Akış performansı artırıldı" gibi).
- İç/test/debug çalışmaları, bağımlılık güncellemeleri ve yalnızca yönetim panelini ilgilendiren değişiklikleri ele.
- Her madde en fazla ~120 karakter olsun; emoji, başlık, numara, tire işareti kullanma.
- Türkçe yaz; doğal, sıcak ama abartısız bir ton kullan.
${input.extraInstructions ? `\nEditörün ek talimatı (önceliklidir): ${input.extraInstructions}\n` : ''}
Commit özetleri:
${commitLines || '(liste boş — yine de genel bir sürüm notu seti üret)'}

Yanıtı yalnızca şu JSON nesnesi olarak ver:
{"notes":["...","..."]}`;
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (request.method !== 'POST') {
    return json(405, { ok: false, error: 'method_not_allowed' });
  }

  const authHeader = request.headers.get('Authorization') ?? '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!token) {
    return json(401, { ok: false, error: 'auth_required' });
  }

  let body: RequestBody;
  try {
    body = (await request.json()) as RequestBody;
  } catch {
    return json(400, { ok: false, error: 'invalid_json' });
  }

  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  const isServiceCall = serviceKey.length > 0 && token === serviceKey;
  if (!isServiceCall) {
    const check = await rpc('admin_release_notes_check', {}, token);
    if (check.error) {
      return json(403, { ok: false, error: 'forbidden', detail: check.error.slice(0, 200) });
    }
  }

  const sinceSha = asString(body.since_sha).slice(0, 64);
  const sinceDate = asString(body.since_date).slice(0, 40);
  const providedVersion = asString(body.version).slice(0, 20);
  const limit = Math.min(Math.max(Number(body.limit) || 60, 10), 120);
  const extraInstructions = asString(body.extra_instructions).slice(0, 800);

  // İstemci commit listesi gönderdiyse (yerel git — push'suz çalışmalarda
  // GitHub'dan daha güncel) onu kullan; yoksa GitHub'dan çek.
  const providedCommits = cleanProvidedCommits(body.commits, limit);

  try {
    const [version, commitsResult] = await Promise.all([
      providedVersion || fetchAppVersion(),
      providedCommits.length > 0
        ? Promise.resolve({ commits: providedCommits, range: 'istemci listesi' })
        : fetchCommits({ sinceSha, sinceDate, limit }),
    ]);

    if (commitsResult.commits.length === 0 && !extraInstructions) {
      return json(409, {
        ok: false,
        error: 'no_commits',
        detail: 'Kapsam dahilinde commit bulunamadı; extra_instructions ile yeniden deneyin.',
      });
    }

    const { content } = await callDeepSeek([
      {
        role: 'system',
        content:
          'Sen Trabzone mobil uygulamasının sürüm notları editörüsün. Kullanıcıya dönük, modern ve temiz Türkçe madde listeleri yazarsın. Teknik jargon ve iç çalışma detayları kullanmazsın.',
      },
      {
        role: 'user',
        content: buildPrompt({
          version,
          commits: commitsResult.commits.slice(-limit),
          extraInstructions,
        }),
      },
    ]);

    const parsed = parseJsonObject(content);
    const notes = (Array.isArray(parsed.notes) ? parsed.notes : [])
      .map((note) => asString(note).replace(/^[-*•\d.)\s]+/, '').trim())
      .filter((note) => note.length >= 4)
      .slice(0, 12)
      .map((note) => note.slice(0, 220));

    if (notes.length === 0) {
      return json(502, { ok: false, error: 'empty_notes' });
    }

    return json(200, {
      ok: true,
      version,
      notes,
      commits_count: commitsResult.commits.length,
      range: commitsResult.range,
      sources: commitsResult.commits.slice(-30).map((c) => ({ sha: c.sha, subject: c.subject })),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'release_notes_failed';
    const status = message.includes('deepseek_key_missing')
      ? 503
      : message.startsWith('deepseek_')
        ? 502
        : 500;
    return json(status, {
      ok: false,
      error: message.includes('deepseek_key_missing') ? 'deepseek_key_missing' : 'ai_failed',
      detail: message.slice(0, 300),
    });
  }
});
