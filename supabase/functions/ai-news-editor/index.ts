// ai-news-editor: Trabzone AI Haber Editörü — yetkili editörlerin
// DeepSeek destekli haber araştırma/yazım/revizyon fonksiyonu.
//
// Çağrı biçimleri:
//   1) İstemci → kullanıcı JWT'si: status, research_start, ai_edit,
//      job_retry, source_check. Yetki `ai_editor_access` RPC'si ile
//      veritabanında doğrulanır.
//   2) Kendi kendine → service key: action=process. Araştırma işleri
//      aşamalara bölünür (research → draft×N); her aşama işin
//      `stats._stage` / `stats._queue` alanlarından devam eder, böylece
//      edge fonksiyon zaman sınırında kesilse bile iş kaybolmaz.
//
// Kurallar:
//   * DeepSeek anahtarı yalnızca `_shared/deepseek-key.ts` üzerinden,
//     sunucu tarafında okunur; hiçbir yanıta girmez.
//   * Yalnızca `ai_news_sources` içinde `active + editor_enabled` olan
//     alan adları kullanılır; modelin döndürdüğü URL'ler beyaz listeye
//     karşı tekrar süzülür.
//   * Görsel indirilmez, saklanmaz; araştırma yalnızca metin üzerinden.
//   * AI hiçbir haberi kendiliğinden yayınlamaz; çıktılar taslak olarak
//     `ai_editor_articles`'a düşer ve editör onayı bekler.

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

import {
  NEWS_STYLE_RULES,
  isPageChromeHeavy,
  polishNewsText,
} from '../_shared/news-style.ts';
import { deepseekApiKey, deepseekKeyConfigured } from '../_shared/deepseek-key.ts';

type Json = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Küçük yardımcılar
// ---------------------------------------------------------------------------
function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function env(name: string): string {
  return (Deno.env.get(name) ?? '').trim();
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(Number.isFinite(value) ? value : min, min), max);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function preview(text: string, length = 400): string {
  return text.replace(/\s+/g, ' ').slice(0, length);
}

function parseJsonObject(raw: string): Json {
  let text = raw.trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Json;
    }
  } catch {
    // Onarım denemeleri.
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Json;
      }
    } catch {
      // Boş dön.
    }
  }
  return {};
}

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function normalizeDomain(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function domainMatches(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, '');
  const d = domain.toLowerCase().replace(/^www\./, '');
  return h === d || h.endsWith(`.${d}`);
}

// ---------------------------------------------------------------------------
// Supabase REST yardımcıları
// ---------------------------------------------------------------------------
function supabaseUrl(): string {
  return env('SUPABASE_URL');
}

function jsonKey(name: string): string {
  const raw = env(name);
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed.default || Object.values(parsed)[0] || '';
  } catch {
    return '';
  }
}

function serviceKey(): string {
  return (
    env('SUPABASE_SERVICE_ROLE_KEY') ||
    env('SUPABASE_SECRET_KEY') ||
    jsonKey('SUPABASE_SECRET_KEYS')
  );
}

function anonKey(): string {
  return (
    env('SUPABASE_ANON_KEY') ||
    jsonKey('SUPABASE_PUBLISHABLE_KEYS') ||
    env('SUPABASE_PUBLISHABLE_KEY')
  );
}

function looksLikeJwt(value: string): boolean {
  return value.split('.').length === 3 && value.length > 40;
}

function keyHeaders(key: string): Record<string, string> {
  return looksLikeJwt(key)
    ? { apikey: key, Authorization: `Bearer ${key}` }
    : { apikey: key };
}

async function rpcAs<T = unknown>(
  name: string,
  args: Json,
  bearer: string,
  apiKey: string = anonKey(),
): Promise<{ data: T | null; error: string | null }> {
  const response = await fetch(`${supabaseUrl()}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      ...keyHeaders(apiKey),
      ...(looksLikeJwt(bearer) ? { Authorization: `Bearer ${bearer}` } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args ?? {}),
  });
  const text = await response.text();
  if (!response.ok) {
    let message = preview(text, 600);
    try {
      const parsed = JSON.parse(text);
      message = parsed.message ?? parsed.error ?? parsed.details ?? message;
    } catch {
      // Ham metin.
    }
    return { data: null, error: message };
  }
  return { data: text ? (JSON.parse(text) as T) : null, error: null };
}

async function svc<T = unknown>(
  name: string,
  args: Json = {},
): Promise<{ data: T | null; error: string | null }> {
  return rpcAs<T>(name, args, serviceKey(), serviceKey());
}

async function svcSelect<T = unknown>(table: string, query: string): Promise<T[]> {
  const response = await fetch(`${supabaseUrl()}/rest/v1/${table}?${query}`, {
    headers: { ...keyHeaders(serviceKey()), Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`db_select_${response.status}: ${preview(await response.text())}`);
  }
  return (await response.json()) as T[];
}

async function svcUpdate(table: string, values: Json, query: string): Promise<void> {
  const response = await fetch(`${supabaseUrl()}/rest/v1/${table}?${query}`, {
    method: 'PATCH',
    headers: {
      ...keyHeaders(serviceKey()),
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(values),
  });
  if (!response.ok) {
    throw new Error(`db_update_${response.status}: ${preview(await response.text())}`);
  }
}

// ---------------------------------------------------------------------------
// DeepSeek istemcisi
// ---------------------------------------------------------------------------
function deepseekBase(): string {
  return (env('DEEPSEEK_BASE_URL') || 'https://api.deepseek.com').replace(/\/+$/, '');
}

async function deepseek(
  path: string,
  payload: Json | null,
  method = 'POST',
): Promise<{ ok: boolean; status: number; data: Json; text: string }> {
  const apiKey = await deepseekApiKey();
  if (!apiKey) throw new Error('deepseek_key_missing');
  const response = await fetch(`${deepseekBase()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const text = await response.text();
  let data: Json = {};
  try {
    const parsed = JSON.parse(text);
    data = parsed && typeof parsed === 'object' ? (parsed as Json) : {};
  } catch {
    data = {};
  }
  return { ok: response.ok, status: response.status, data, text };
}

type CostCtx = {
  stats: { cost_usd: number };
};

async function logCost(
  ctx: CostCtx,
  kind: 'search' | 'fetch' | 'model',
  options: { model?: string; calls?: number; tokensIn?: number; tokensOut?: number; note?: string },
): Promise<void> {
  const calls = Math.max(options.calls ?? 1, 1);
  let cost = 0;
  if (kind === 'search') cost = calls * PRICES.search_per_call;
  else if (kind === 'fetch') cost = calls * PRICES.fetch_per_call;
  else {
    cost =
      (Math.max(options.tokensIn ?? 0, 0) / 1_000_000) * PRICES.input_per_m +
      (Math.max(options.tokensOut ?? 0, 0) / 1_000_000) * PRICES.output_per_m;
  }
  ctx.stats.cost_usd += cost;
  try {
    await svc('ai_news_cost_log', {
      p_run_id: null,
      p_kind: kind,
      p_model: options.model ?? null,
      p_calls: calls,
      p_tokens_in: Math.max(options.tokensIn ?? 0, 0),
      p_tokens_out: Math.max(options.tokensOut ?? 0, 0),
      p_cost_usd: Number(cost.toFixed(6)),
      p_note: `ai_editor${options.note ? `: ${options.note.slice(0, 240)}` : ''}`,
    });
  } catch {
    // Maliyet kaydı akışı durdurmaz.
  }
}

const PRICES = {
  input_per_m: 0.3,
  output_per_m: 1.2,
  search_per_call: 0.00075,
  fetch_per_call: 0.00075,
};

async function chat(
  ctx: CostCtx,
  options: { model: string; system: string; user: string; maxTokens: number; json?: boolean },
): Promise<string> {
  const body: Json = {
    model: options.model,
    messages: [
      { role: 'system', content: options.system },
      { role: 'user', content: options.user },
    ],
    temperature: 0.2,
    max_tokens: options.maxTokens,
    stream: false,
    thinking: { type: 'disabled' },
  };
  if (options.json !== false) body.response_format = { type: 'json_object' };

  let response = await deepseek('/chat/completions', body);
  if (!response.ok && response.status === 400 && body.response_format) {
    delete body.response_format;
    response = await deepseek('/chat/completions', body);
  }
  if (!response.ok) {
    throw new Error(`deepseek_chat_${response.status}: ${preview(response.text, 300)}`);
  }

  const usage = (response.data.usage ?? {}) as Json;
  await logCost(ctx, 'model', {
    model: options.model,
    tokensIn: asNumber(usage.prompt_tokens ?? usage.input_tokens),
    tokensOut: asNumber(usage.completion_tokens ?? usage.output_tokens),
  });

  const choices = asArray(response.data.choices);
  const first = (choices[0] ?? {}) as Json;
  const message = (first.message ?? {}) as Json;
  let content = asString(message.content);

  if (!content && first.finish_reason === 'length') {
    const retry = await deepseek('/chat/completions', {
      ...body,
      max_tokens: Math.min(options.maxTokens * 2, 8000),
      temperature: 0,
    });
    if (retry.ok) {
      const retryChoice = (asArray(retry.data.choices)[0] ?? {}) as Json;
      const retryUsage = (retry.data.usage ?? {}) as Json;
      await logCost(ctx, 'model', {
        model: options.model,
        tokensIn: asNumber(retryUsage.prompt_tokens ?? retryUsage.input_tokens),
        tokensOut: asNumber(retryUsage.completion_tokens ?? retryUsage.output_tokens),
      });
      content = asString(((retryChoice.message ?? {}) as Json).content);
    }
  }
  return content;
}

type SearchResult = {
  title: string;
  url: string;
  summary: string;
  content: string;
  date: string | null;
  site_name: string;
};

function extractSearchResults(payload: Json): SearchResult[] {
  let container: unknown = payload;
  for (const key of ['results', 'data', 'items', 'web_results', 'search_results', 'output']) {
    const value = payload[key];
    if (Array.isArray(value)) {
      container = value;
      break;
    }
  }
  if (!Array.isArray(container)) {
    const choices = asArray(payload.choices);
    const message = ((choices[0] ?? {}) as Json).message as Json | undefined;
    const content = asString(message?.content);
    if (content) {
      const parsed = parseJsonObject(content);
      const inner = parsed.results ?? parsed.data ?? parsed.items;
      if (Array.isArray(inner)) container = inner;
    }
  }
  const results: SearchResult[] = [];
  if (Array.isArray(container)) {
    for (const entry of container) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Json;
      const url = asString(item.url) || asString(item.link) || asString(item.href);
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const summary = asString(item.summary) || asString(item.snippet) || asString(item.description);
      const content = asString(item.content) || asString(item.markdown) || asString(item.text);
      results.push({
        title: asString(item.title) || asString(item.name) || url,
        url,
        summary: summary.slice(0, 3000),
        content: (content || summary).slice(0, 20000),
        date:
          asString(item.date) ||
          asString(item.published_at) ||
          asString(item.published) ||
          null,
        site_name: asString(item.site_name) || asString(item.source) || asString(item.domain),
      });
    }
  }
  return results;
}

async function searchWeb(
  ctx: CostCtx,
  query: string,
  count = 8,
): Promise<SearchResult[]> {
  const safeQuery = query.trim().slice(0, 128);
  const response = await deepseek('/v1/tools/search', {
    query: safeQuery,
    count: clamp(count, 1, 20),
    need_content: true,
  });
  await logCost(ctx, 'search', { note: safeQuery });
  if (!response.ok) {
    throw new Error(`deepseek_search_${response.status}: ${preview(response.text, 300)}`);
  }
  return extractSearchResults(response.data);
}

async function fetchPage(ctx: CostCtx, url: string): Promise<string> {
  const response = await deepseek('/v1/tools/fetch', { url });
  await logCost(ctx, 'fetch', { note: url.slice(0, 200) });
  if (!response.ok) {
    throw new Error(`deepseek_fetch_${response.status}: ${preview(response.text, 300)}`);
  }
  const data = response.data;
  const direct =
    asString(data.content) || asString(data.markdown) || asString(data.text) || asString(data.output);
  if (direct) return direct.slice(0, 40000);
  const nested = (data.data ?? {}) as Json;
  return (asString(nested.content) || asString(nested.markdown) || asString(nested.text)).slice(0, 40000);
}

// ---------------------------------------------------------------------------
// Ayarlar ve kaynaklar
// ---------------------------------------------------------------------------
type EditorSettings = {
  enabled: boolean;
  default_instruction: string;
  writing_style: string;
  default_body_format: string;
  default_language: string;
  source_display_mode: string;
  min_sources_per_article: number;
  max_sources_per_article: number;
  max_articles_per_job: number;
  max_searches_per_job: number;
  research_categories: string[];
  quick_instructions: string[];
};

type NewsModels = {
  fast_model: string;
  reasoning_model: string;
  price_input_per_m: number;
  price_output_per_m: number;
  price_search_per_call: number;
  price_fetch_per_call: number;
};

type EditorialSettings = {
  body_format_default: string;
  short_min_words: number;
  short_max_words: number;
  standard_min_words: number;
  standard_max_words: number;
  extended_min_words: number;
  extended_max_words: number;
  title_min_chars: number;
  title_max_chars: number;
  spot_min_chars: number;
  spot_max_chars: number;
  auto_subheads: boolean;
};

const DEFAULT_EDITORIAL: EditorialSettings = {
  body_format_default: 'auto',
  short_min_words: 150,
  short_max_words: 280,
  standard_min_words: 380,
  standard_max_words: 700,
  extended_min_words: 700,
  extended_max_words: 1200,
  title_min_chars: 40,
  title_max_chars: 120,
  spot_min_chars: 90,
  spot_max_chars: 300,
  auto_subheads: true,
};

function num(v: unknown, fallback: number, min: number, max: number): number {
  return clamp(asNumber(v, fallback), min, max);
}

async function loadEditorSettings(): Promise<EditorSettings> {
  try {
    const rows = await svcSelect<Json>('ai_editor_settings', 'select=*&id=eq.true&limit=1');
    const row = rows[0] ?? {};
    return {
      enabled: row.enabled !== false,
      default_instruction: asString(row.default_instruction),
      writing_style: asString(row.writing_style),
      default_body_format: asString(row.default_body_format, 'auto'),
      default_language: asString(row.default_language, 'tr'),
      source_display_mode: asString(row.source_display_mode, 'card'),
      min_sources_per_article: num(row.min_sources_per_article, 2, 0, 10),
      max_sources_per_article: num(row.max_sources_per_article, 6, 1, 12),
      max_articles_per_job: num(row.max_articles_per_job, 3, 1, 5),
      max_searches_per_job: num(row.max_searches_per_job, 4, 1, 8),
      research_categories: asArray(row.research_categories)
        .map((v) => asString(v))
        .filter(Boolean),
      quick_instructions: asArray(row.quick_instructions)
        .map((v) => asString(v))
        .filter(Boolean)
        .slice(0, 20),
    };
  } catch {
    return {
      enabled: true,
      default_instruction: '',
      writing_style: '',
      default_body_format: 'auto',
      default_language: 'tr',
      source_display_mode: 'card',
      min_sources_per_article: 2,
      max_sources_per_article: 6,
      max_articles_per_job: 3,
      max_searches_per_job: 4,
      research_categories: [],
      quick_instructions: [],
    };
  }
}

async function loadNewsSettings(): Promise<NewsModels> {
  try {
    const rows = await svcSelect<Json>('ai_news_settings', 'select=*&id=eq.true&limit=1');
    const row = rows[0] ?? {};
    PRICES.input_per_m = asNumber(row.price_input_per_m, 0.3);
    PRICES.output_per_m = asNumber(row.price_output_per_m, 1.2);
    PRICES.search_per_call = asNumber(row.price_search_per_call, 0.00075);
    PRICES.fetch_per_call = asNumber(row.price_fetch_per_call, 0.00075);
    return {
      fast_model: asString(row.fast_model, 'deepseek-flash'),
      reasoning_model: asString(row.reasoning_model, 'deepseek-v4-pro'),
      price_input_per_m: PRICES.input_per_m,
      price_output_per_m: PRICES.output_per_m,
      price_search_per_call: PRICES.search_per_call,
      price_fetch_per_call: PRICES.fetch_per_call,
    };
  } catch {
    return {
      fast_model: 'deepseek-flash',
      reasoning_model: 'deepseek-v4-pro',
      price_input_per_m: PRICES.input_per_m,
      price_output_per_m: PRICES.output_per_m,
      price_search_per_call: PRICES.search_per_call,
      price_fetch_per_call: PRICES.fetch_per_call,
    };
  }
}

async function loadEditorial(): Promise<EditorialSettings> {
  try {
    const rows = await svcSelect<Json>(
      'ai_news_settings',
      'select=body_format_default,short_min_words,short_max_words,standard_min_words,' +
        'standard_max_words,extended_min_words,extended_max_words,title_min_chars,title_max_chars,' +
        'spot_min_chars,spot_max_chars,auto_subheads&id=eq.true&limit=1',
    );
    const raw = rows[0] ?? {};
    const format = asString(raw.body_format_default, 'auto');
    const editorial: EditorialSettings = {
      body_format_default:
        format === 'short' || format === 'standard' || format === 'extended' ? format : 'auto',
      short_min_words: num(raw.short_min_words, 150, 40, 400),
      short_max_words: num(raw.short_max_words, 280, 80, 600),
      standard_min_words: num(raw.standard_min_words, 380, 100, 900),
      standard_max_words: num(raw.standard_max_words, 700, 150, 1200),
      extended_min_words: num(raw.extended_min_words, 700, 200, 1600),
      extended_max_words: num(raw.extended_max_words, 1200, 300, 2000),
      title_min_chars: num(raw.title_min_chars, 40, 10, 160),
      title_max_chars: num(raw.title_max_chars, 120, 20, 180),
      spot_min_chars: num(raw.spot_min_chars, 90, 20, 380),
      spot_max_chars: num(raw.spot_max_chars, 300, 60, 400),
      auto_subheads: raw.auto_subheads !== false,
    };
    editorial.standard_max_words = Math.max(
      editorial.standard_max_words,
      editorial.standard_min_words + 50,
    );
    editorial.short_max_words = Math.max(editorial.short_max_words, editorial.short_min_words + 20);
    editorial.extended_max_words = Math.max(
      editorial.extended_max_words,
      editorial.extended_min_words + 100,
    );
    editorial.title_max_chars = Math.max(
      editorial.title_max_chars,
      editorial.title_min_chars + 10,
    );
    editorial.spot_max_chars = Math.max(editorial.spot_max_chars, editorial.spot_min_chars + 20);
    return editorial;
  } catch {
    return { ...DEFAULT_EDITORIAL };
  }
}

type SourceRow = {
  id: string;
  name: string;
  domain: string;
  kind: string;
  reliability: number;
  editor_category: string | null;
  feed_url: string | null;
  last_checked_at: string | null;
  last_error: string | null;
};

async function loadEditorSources(): Promise<SourceRow[]> {
  return svcSelect<SourceRow>(
    'ai_news_sources',
    'select=id,name,domain,kind,reliability,editor_category,feed_url,last_checked_at,last_error' +
      '&active=eq.true&editor_enabled=eq.true&order=reliability.desc',
  );
}

// ---------------------------------------------------------------------------
// Benzerlik / kümeleme / parmak izi
// ---------------------------------------------------------------------------
function tokenSet(value: string): Set<string> {
  return new Set(
    value
      .toLocaleLowerCase('tr-TR')
      .replace(/[^a-z0-9çğıöşü]+/g, ' ')
      .split(' ')
      .filter((token) => token.length > 2),
  );
}

function textSimilarity(a: string, b: string): number {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

const NEWS_STOPWORDS = new Set([
  'trabzon', 'trabzonun', 'trabzonda', 'rize', 'giresun', 'ordu', 'artvin',
  'gümüşhane', 'gumushane', 'haber', 'haberi', 'haberleri', 'son', 'dakika',
  'yeni', 'için', 'olan', 'ilgili', 'hakkında', 'açıklama', 'açıkladı',
  'duyurdu', 'duyuru', 'gündem', 'gelişme', 'gelişmeler', 'büyük', 'küçük',
  'karadeniz',
]);

function significantTokens(value: string): Set<string> {
  return new Set([...tokenSet(value)].filter((t) => !NEWS_STOPWORDS.has(t)));
}

function clusterSimilarity(a: string, b: string): number {
  const left = significantTokens(a);
  const right = significantTokens(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

function fingerprintTitle(title: string): string {
  return title
    .toLocaleLowerCase('tr-TR')
    .replace(/[^a-z0-9çğıöşü\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !NEWS_STOPWORDS.has(t))
    .slice(0, 8)
    .join(' ');
}

type ClusterItem = {
  url: string;
  domain: string;
  title: string;
  summary: string;
  content: string;
  date: string | null;
  site_name: string;
  source_id: string | null;
  source_name: string;
  source_kind: string;
  fetched_ok: boolean;
  fetch_error: string | null;
};

type Cluster = {
  key: string;
  title: string;
  items: ClusterItem[];
};

function clusterResults(results: SearchResult[], sources: SourceRow[]): Cluster[] {
  const items: ClusterItem[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    const domain = normalizeDomain(r.url);
    if (!domain) continue;
    const matched = sources.find((s) => domainMatches(domain, s.domain));
    if (!matched) continue; // beyaz liste dışı
    const normUrl = r.url.split('#')[0].replace(/\/+$/, '');
    if (seen.has(normUrl)) continue;
    seen.add(normUrl);
    items.push({
      url: normUrl,
      domain,
      title: r.title,
      summary: r.summary,
      content: r.content,
      date: r.date,
      site_name: r.site_name,
      source_id: matched.id,
      source_name: matched.name,
      source_kind: matched.kind,
      fetched_ok: false,
      fetch_error: null,
    });
  }

  // Aynı olayı anlatanları birleştir: başlık benzerliği >= 0.5.
  const clusters: Cluster[] = [];
  for (const item of items) {
    let best: Cluster | null = null;
    let bestScore = 0;
    for (const cluster of clusters) {
      const score = clusterSimilarity(cluster.title, item.title);
      if (score > bestScore) {
        bestScore = score;
        best = cluster;
      }
    }
    if (best && bestScore >= 0.5) {
      best.items.push(item);
      // Temsili başlık: en bilgilendirici (en uzun) başlık.
      if (item.title.length > best.title.length) best.title = item.title;
    } else {
      clusters.push({ key: fingerprintTitle(item.title), title: item.title, items: [item] });
    }
  }

  // Sıralama: bağımsız domain sayısı ↓, resmî kaynak varlığı ↓, öğe sayısı ↓.
  const domainCount = (c: Cluster) => new Set(c.items.map((i) => i.domain)).size;
  const officialCount = (c: Cluster) =>
    c.items.filter((i) => i.source_kind === 'official').length;
  clusters.sort(
    (a, b) =>
      domainCount(b) - domainCount(a) ||
      officialCount(b) - officialCount(a) ||
      b.items.length - a.items.length,
  );
  return clusters;
}

// ---------------------------------------------------------------------------
// İş hattı
// ---------------------------------------------------------------------------
type JobRow = {
  id: string;
  requested_by: string;
  kind: string;
  category_slug: string | null;
  query: string | null;
  instruction: string | null;
  article_id: string | null;
  status: string;
  stats: Json;
};

type PipelineCtx = {
  jobId: string;
  job: JobRow;
  editor: EditorSettings;
  models: NewsModels;
  editorial: EditorialSettings;
  sources: SourceRow[];
  categories: Array<{ slug: string; name: string }>;
  refreshTitle: string;
  queue: Json[];
  stats: {
    searches: number;
    results: number;
    filtered_out: number;
    clusters: number;
    duplicates: number;
    skipped: number;
    articles_created: number;
    articles_updated: number;
    sources_used: number;
    errors: number;
    cost_usd: number;
  };
};

async function progress(ctx: PipelineCtx, extra: Json = {}): Promise<void> {
  const stats = { ...ctx.stats, ...extra };
  await svc('ai_editor_job_progress', { p_job_id: ctx.jobId, p_stats: stats });
}

const CATEGORY_QUERIES: Record<string, string[]> = {
  'son-dakika': ['Trabzon son dakika', 'Trabzon gündem son dakika'],
  'trabzon-gundem': ['Trabzon haberleri bugün', 'Trabzon gündemi son gelişmeler'],
  'ilce-haberleri': ['Trabzon ilçe haberleri', 'Trabzon ilçelerinde son gelişmeler'],
  'trabzonspor': ['Trabzonspor son gelişmeler', 'Trabzonspor maç sonucu'],
  spor: ['Trabzon spor haberleri', 'Karadeniz bölgesi spor gündemi'],
  belediye: ['Trabzon Büyükşehir Belediyesi açıklama duyuru', 'Trabzon belediye kararları'],
  'valilik-kamu': ['Trabzon Valiliği açıklama', 'Trabzon kamu kurumları duyuru'],
  ekonomi: ['Trabzon ekonomi haberleri', 'Trabzon iş dünyası gelişmeleri'],
  'is-dunyasi': ['Trabzon esnaf iş dünyası', 'Trabzon sanayi ticaret haberleri'],
  'emlak-sehircilik': ['Trabzon emlak konut haberleri', 'Trabzon şehir planlama imar'],
  ulasim: ['Trabzon ulaşım trafik haberleri', 'Trabzon toplu taşıma metro'],
  trafik: ['Trabzon trafik kazası yol', 'Trabzon trafik yoğunluk haber'],
  egitim: ['Trabzon eğitim okul haberleri', 'Trabzon üniversite gündem'],
  saglik: ['Trabzon sağlık hastane haberleri', 'Trabzon sağlık Bakanlığı duyuru'],
  turizm: ['Trabzon turizm haberleri', 'Uzungöl turizm sezonu'],
  'kultur-sanat': ['Trabzon kültür sanat haberleri', 'Trabzon konser sergi tiyatro'],
  etkinlikler: ['Trabzon etkinlikler festival', 'Trabzon hafta sonu etkinlik'],
  'cevre-doga': ['Trabzon çevre doğa haberleri', 'Trabzon orman yangın ihbar'],
  tarim: ['Trabzon tarım fındık çay haberleri', 'Trabzon çiftçi tarım destek'],
  'findik-cay': ['Trabzon fındık hasat fiyat', 'Trabzon çay hasat haber'],
  altyapi: ['Trabzon altyapı yol çalışması', 'Trabzon içme su kanalizasyon'],
  'elektrik-su-kesintisi': ['Trabzon elektrik su kesintisi', 'Trabzon doğalgaz arıza'],
  'hava-doga-olaylari': ['Trabzon hava durumu fırtına sel', 'Trabzon heyelan kar yağışı'],
  'yerel-yasam': ['Trabzon mahalle yerel haber', 'Trabzon esnaf pazar gündem'],
  'sehir-gundem': ['Trabzon şehir gündemi', 'Trabzon son gelişmeler'],
  diger: ['Trabzon gündem haberleri'],
};

function categoryName(slug: string | null, categories: Array<{ slug: string; name: string }>): string | null {
  if (!slug) return null;
  return categories.find((c) => c.slug === slug)?.name ?? slug;
}

function buildQueries(ctx: PipelineCtx): string[] {
  const maxQ = ctx.editor.max_searches_per_job;
  const queries: string[] = [];
  if (ctx.job.kind === 'category' && ctx.job.category_slug) {
    queries.push(...(CATEGORY_QUERIES[ctx.job.category_slug] ?? CATEGORY_QUERIES.diger));
  } else if (ctx.job.kind === 'article_refresh' && ctx.job.article_id) {
    // Yenileme: mevcut başlık etrafında yeni gelişme ara.
    if (ctx.refreshTitle) {
      queries.push(ctx.refreshTitle, `${ctx.refreshTitle} son gelişme`);
    }
  } else {
    const q = asString(ctx.job.query);
    if (q) queries.push(q);
  }
  return [...new Set(queries.map((q) => q.trim()).filter((q) => q.length >= 3))].slice(0, maxQ);
}

async function runResearchStage(ctx: PipelineCtx): Promise<void> {
  const queries = buildQueries(ctx);
  if (queries.length === 0) {
    await finishJob(ctx, 'completed', { reason: 'no_queries' });
    return;
  }

  const allResults: SearchResult[] = [];
  for (const query of queries) {
    try {
      const results = await searchWeb({ stats: ctx.stats }, query, 8);
      ctx.stats.searches += 1;
      ctx.stats.results += results.length;
      for (const r of results) {
        const domain = normalizeDomain(r.url);
        const allowed = ctx.sources.some((s) => domainMatches(domain, s.domain));
        if (allowed) allResults.push(r);
        else ctx.stats.filtered_out += 1;
      }
    } catch (error) {
      ctx.stats.errors += 1;
      await logJobError(ctx, 'research', 'search_failed', String(error), { query });
    }
    await progress(ctx);
  }

  if (allResults.length === 0) {
    // Tüm aramalar başarısız olduysa (örn. DeepSeek bakiyesi/servis hatası)
    // iş "tamamlandı" değil "başarısız" kapanır; editör net bir hata görür.
    if (ctx.stats.searches === 0 && ctx.stats.errors > 0) {
      await finishJob(ctx, 'failed', {
        reason: 'search_unavailable',
        error: 'Haber arama servisine ulaşılamadı. Biraz sonra tekrar deneyebilirsin.',
      });
      return;
    }
    await finishJob(ctx, 'completed', { reason: 'no_whitelisted_results' });
    return;
  }

  const clusters = clusterResults(allResults, ctx.sources).slice(0, 8);
  ctx.stats.clusters = clusters.length;
  await progress(ctx);

  // Kanıt zenginleştirme: kısa içerikli sayfaları fetch ile tamamla.
  // Paralel ama sınırlı: küme başına en fazla 3 öğe, iş başına toplam 8 fetch.
  let fetchBudget = 8;
  const fetchJobs: Promise<void>[] = [];
  for (const cluster of clusters) {
    const sorted = [...cluster.items].sort(
      (a, b) =>
        Number(b.source_kind === 'official') - Number(a.source_kind === 'official') ||
        b.content.length - a.content.length,
    );
    for (const item of sorted.slice(0, 3)) {
      if (item.content.replace(/\s+/g, ' ').trim().length >= 600) continue;
      if (fetchBudget <= 0) break;
      fetchBudget -= 1;
      fetchJobs.push(
        (async () => {
          try {
            const text = await fetchPage({ stats: ctx.stats }, item.url);
            if (text && !isPageChromeHeavy(text)) {
              item.content = text.slice(0, 16000);
              item.fetched_ok = true;
            } else {
              item.fetch_error = 'page_chrome_or_empty';
            }
          } catch (error) {
            item.fetch_error = preview(String(error), 200);
          }
        })(),
      );
    }
  }
  await Promise.allSettled(fetchJobs);
  await progress(ctx);

  // Analiz: her küme için tek model çağrısı.
  const analyzed: Array<{ cluster: Cluster; analysis: Json }> = [];
  for (const cluster of clusters) {
    try {
      const analysis = await analyzeCluster(ctx, cluster);
      if (analysis && analysis.news_worthy !== false) {
        analyzed.push({ cluster, analysis });
      } else {
        ctx.stats.skipped += 1;
      }
    } catch (error) {
      ctx.stats.errors += 1;
      await logJobError(ctx, 'analyze', 'analyze_failed', String(error), {
        title: cluster.title,
      });
    }
    await progress(ctx);
  }

  // Kuyruk: yazım aşamasına aktarılacak analizler. `_researched` işareti
  // araştırmanın bittiğini, `_queue` kalan taslak işlerini belirtir;
  // kesinti olursa bir sonraki process çağrısı buradan devam eder.
  const queue = analyzed.slice(0, ctx.editor.max_articles_per_job);
  ctx.queue = queue.map(({ cluster, analysis }) => ({
    cluster: {
      key: cluster.key,
      title: cluster.title,
      items: cluster.items.map((i) => ({
        url: i.url,
        domain: i.domain,
        title: i.title,
        summary: i.summary,
        content: i.content.slice(0, 6000),
        date: i.date,
        source_id: i.source_id,
        source_name: i.source_name,
        source_kind: i.source_kind,
        fetched_ok: i.fetched_ok,
        fetch_error: i.fetch_error,
      })),
    },
    analysis,
  }));

  await svc('ai_editor_job_progress', {
    p_job_id: ctx.jobId,
    p_stats: {
      ...ctx.stats,
      _researched: '1',
      _queue: ctx.queue,
      _refresh_title: ctx.refreshTitle || null,
    },
  });

  if (ctx.queue.length === 0) {
    await finishJob(ctx, 'completed', { reason: 'no_worthy_clusters' });
  }
}

async function analyzeCluster(ctx: PipelineCtx, cluster: Cluster): Promise<Json | null> {
  const excerpts = cluster.items
    .slice(0, 6)
    .map(
      (item, index) =>
        `[${index + 1}] ${item.source_name} (${item.domain}) — ${item.title}\n` +
        `${item.date ?? 'tarih yok'}\n${(item.content || item.summary).slice(0, 3500)}`,
    )
    .join('\n\n---\n\n');

  const categorySlugs = ctx.categories.map((c) => c.slug).join(', ');
  const prompt = `Sen Trabzone Haber için çalışan titiz bir haber araştırma editörüsün.
Aşağıda aynı konu hakkında farklı kaynaklardan toplanmış haber parçalarını görüyorsun.

ARAŞTIRMA KONUCU: ${asString(ctx.job.query) || ctx.job.category_slug || ''}
EDİTÖR TALİMATI: ${asString(ctx.job.instruction) || '(yok)'}
BUGÜNKÜ TARİH: ${new Date().toISOString().slice(0, 10)}

PARÇALAR:
${excerpts.slice(0, 24000)}

Görev:
- Aynı olayı/konuyu anlatan parçaları TEK haber dosyasında birleştir.
- Yalnızca parçalarda geçen bilgileri kullan; uydurma.
- merged_title: olayın özünü anlatan 8-14 kelimelik başlık.
- category_slug şunlardan biri olmalı: ${categorySlugs}
- district: yalnızca metinden doğrulanabiliyorsa ilçe adı; yoksa null.
- event_date: olayın gerçekleştiği tarih (YYYY-MM-DD). Yayın tarihinden ayır;
  "bugün/dün" ifadelerini yayın tarihine göre çöz. Belirsizse null.
- facts: doğrulanabilir somut bilgiler (en fazla 8 kısa madde).
- contradictions: kaynaklar arasındaki çelişkiler (yoksa boş dizi).
- unverified: tek kaynağa dayanan veya doğrulanamayan iddialar (yoksa boş dizi).
- official_statements: resmî kurum/kişi açıklamaları (yoksa boş dizi).
- summary: 2-3 cümlelik özet.
- news_worthy: ilan/reklam/alışveriş içeriği ise false; duyuru ve haber ise true.
- content_kind: "news" | "announcement" | "listing" | "other".
- confidence: 0-1 arası güven.

Yanıtı yalnızca şu JSON olarak ver:
{"merged_title":"...","category_slug":"...","district":null,"event_date":null,"facts":["..."],"contradictions":["..."],"unverified":["..."],"official_statements":["..."],"summary":"...","news_worthy":true,"content_kind":"news","confidence":0.8}`;

  const raw = await chat({ stats: ctx.stats }, {
    model: ctx.models.fast_model,
    system:
      'Sen Trabzone Haber için çalışan titiz bir araştırma editörüsün. ' +
      'Kaynakta olmayan hiçbir bilgiyi yazmazsın. Yanıtların yalnızca geçerli JSON olur.',
    user: prompt,
    maxTokens: 2200,
  });
  const parsed = parseJsonObject(raw);
  if (asString(parsed.merged_title).length < 8) return null;
  return parsed;
}

async function runDraftStage(ctx: PipelineCtx): Promise<void> {
  const queue = ctx.queue;
  if (!Array.isArray(queue) || queue.length === 0) {
    await finishJob(ctx, 'completed', {});
    return;
  }

  // Bu aşamada en fazla 2 taslak üretilir; kalanlar sonraki self-invoke'a kalır.
  const batch = queue.slice(0, 2);
  const remaining = queue.slice(2);

  for (const entry of batch) {
    const cluster = (entry.cluster ?? {}) as Json;
    const analysis = ((entry.analysis ?? {}) as Json);
    const items = asArray(cluster.items) as Json[];
    try {
      const result = await draftFromCluster(ctx, cluster, analysis, items);
      if (result === 'duplicate') {
        ctx.stats.duplicates += 1;
      } else if (result === 'created') {
        ctx.stats.articles_created += 1;
      } else if (result === 'updated') {
        ctx.stats.articles_updated += 1;
      }
    } catch (error) {
      ctx.stats.errors += 1;
      await logJobError(ctx, 'draft', 'draft_failed', String(error), {
        title: asString(cluster.title),
      });
    }
    await progress(ctx);
  }

  if (remaining.length > 0) {
    ctx.queue = remaining;
    await svc('ai_editor_job_progress', {
      p_job_id: ctx.jobId,
      p_stats: { ...ctx.stats, _researched: '1', _queue: remaining, _refresh_title: ctx.refreshTitle || null },
    });
    kickProcess(ctx.jobId);
  } else {
    await finishJob(ctx, 'completed', {});
  }
}

async function draftFromCluster(
  ctx: PipelineCtx,
  cluster: Json,
  analysis: Json,
  items: Json[],
): Promise<'created' | 'updated' | 'duplicate' | 'skipped'> {
  const mergedTitle = asString(analysis.merged_title);
  const dedupeKey = fingerprintTitle(mergedTitle);
  const isRefresh = ctx.job.kind === 'article_refresh' && Boolean(ctx.job.article_id);

  // Yenileme işinde mevcut makalenin kendisi dedupe sayılmaz.
  if (!isRefresh && dedupeKey) {
    const existing = await svcSelect<{ id: string }>(
      'ai_editor_articles',
      `select=id&dedupe_key=eq.${encodeURIComponent(dedupeKey)}&limit=1`,
    );
    if (existing.length > 0) return 'duplicate';
  }

  // Son 60 gündeki aktif taslaklarla benzerlik kontrolü.
  if (!isRefresh) {
    try {
      const recent = await svcSelect<{ title: string }>(
        'ai_editor_articles',
        'select=title&created_at=gte.' +
          encodeURIComponent(new Date(Date.now() - 60 * 86400_000).toISOString()) +
          '&order=created_at.desc&limit=150',
      );
      for (const row of recent) {
        if (textSimilarity(mergedTitle, row.title) >= 0.82) return 'duplicate';
      }
    } catch {
      // Benzerlik kontrolü yapılamazsa unique index yine de korur.
    }
  }

  const bodyFormat = chooseBodyFormat(ctx, analysis);
  const target = formatTarget(ctx, bodyFormat);
  const sourcesPayload = buildSourcesPayload(items, ctx.editor.max_sources_per_article);

  const evidenceText = items
    .slice(0, 6)
    .map(
      (item, index) =>
        `[${index + 1}] ${asString(item.source_name)} (${asString(item.domain)}) — ${asString(item.title)}\n` +
        `${asString(item.date) || 'tarih yok'}\n${(asString(item.content) || asString(item.summary)).slice(0, 4000)}`,
    )
    .join('\n\n---\n\n');

  const facts = asArray(analysis.facts).map(asString).filter(Boolean);
  const contradictions = asArray(analysis.contradictions).map(asString).filter(Boolean);
  const unverified = asArray(analysis.unverified).map(asString).filter(Boolean);
  const official = asArray(analysis.official_statements).map(asString).filter(Boolean);

  const instructionParts = [
    ctx.editor.default_instruction,
    ctx.editor.writing_style ? `YAZIM TARZI: ${ctx.editor.writing_style}` : '',
    asString(ctx.job.instruction) ? `EDİTÖR TALİMATI: ${asString(ctx.job.instruction)}` : '',
  ].filter(Boolean);

  const subheadRule = ctx.editorial.auto_subheads
    ? '- Gövde 3+ paragraf ise en az bir kısa alt başlık kullan; alt başlıkları "## Başlık" satırı olarak yaz.'
    : '- Alt başlık kullanma; gövdeyi düz paragraflar halinde yaz.';

  const prompt = `Aşağıdaki doğrulanmış araştırma verilerinden Trabzone için özgün, profesyonel bir Türkçe haber metni yaz.

KONU: ${mergedTitle}
ARAŞTIRMA ÖZETİ: ${asString(analysis.summary)}
OLAY TARİHİ: ${asString(analysis.event_date) || 'belirtilmemiş'}
KATEGORİ: ${categoryName(asString(analysis.category_slug) || ctx.job.category_slug, ctx.categories) ?? asString(analysis.category_slug)}
İLÇE: ${asString(analysis.district) || 'belirtilmemiş'}
İÇERİK TÜRÜ: ${asString(analysis.content_kind) || 'news'}
BUGÜNKÜ TARİH: ${new Date().toISOString().slice(0, 10)}

DOĞRULANMIŞ BİLGİLER:
${facts.length ? facts.map((f) => `- ${f}`).join('\n') : '(yok)'}
${contradictions.length ? `\nÇELİŞKİLER:\n${contradictions.map((f) => `- ${f}`).join('\n')}` : ''}
${unverified.length ? `\nDOĞRULANAMAYAN/TEK KAYNAKLI BİLGİLER (bunları kesin gerçek gibi yazma):\n${unverified.map((f) => `- ${f}`).join('\n')}` : ''}
${official.length ? `\nRESMÎ AÇIKLAMALAR:\n${official.map((f) => `- ${f}`).join('\n')}` : ''}

HABER BİÇİMİ: ${bodyFormat === 'short' ? 'Kısa haber' : bodyFormat === 'extended' ? 'Kapsamlı haber' : 'Standart haber'}
HEDEF UZUNLUK: ${target.min}-${target.max} kelime. Yeterli ayrıntı varsa üst sınıra yaklaş;
kaynak yetersizse alt sınıra yakın kal ve ASLA bilgi uydurarak uzatma.

EDİTORYAL YAPI:
- title: güçlü, anlaşılır haber başlığı (${ctx.editorial.title_min_chars}-${ctx.editorial.title_max_chars} karakter).
- subtitle: başlığı tamamlayan bir cümle veya boş.
- spot: en önemli gelişmeyi 1-2 cümlede anlatır (${ctx.editorial.spot_min_chars}-${ctx.editorial.spot_max_chars} karakter).
- lead: ne oldu, nerede, ne zaman, kimleri ilgilendiriyor sorularını yanıtlayan giriş paragrafı.
- body: paragraflar \n\n ile ayrılmış. Her paragraf tek bilgiyi geliştirsin.
  Kim, ne, nerede, ne zaman, nasıl, neden sorularına cevap ver.
  İddialar, resmî açıklamalar ve doğrulanmış bilgiler birbirinden ayrılmalı.
  Doğrulanamayan bilgiler kesin gerçekmiş gibi YAZILMAMALI.
- social_copy: 1-2 cümlelik sosyal paylaşım metni.
- seo_title: en fazla 60 karakter. seo_description: 140-160 karakter.
- category_slug: ${asString(analysis.category_slug) || ctx.job.category_slug || 'diger'}
- district: ${asString(analysis.district) || 'null'}
- event_date: ${asString(analysis.event_date) || 'null'}
- body_format: "${bodyFormat}"
- word_count: body'nin yaklaşık kelime sayısı.
- quality_score: 0-1 arası kendi kalite değerlendirmen.
- risk_level: A (düşük risk) | B (orta) | C (yüksek risk: ölüm, suç, siyaset, sağlık iddiası vb.)
- verification: {"checks":{"names_ok":true,"facts_ok":true,"freshness_ok":true,"clickbait_ok":true},"unsupported_claims":[],"conflicts":[],"notes":"kısa not"}

KAYNAK METİNLERİ (yalnızca bunlardan yaz; başka bilgi ekleme):
${evidenceText.slice(0, 26000)}

${instructionParts.length ? `EK TALİMATLAR:\n${instructionParts.join('\n')}\n` : ''}
${NEWS_STYLE_RULES}

Yanıtı yalnızca şu JSON olarak ver:
{"title":"...","subtitle":"... veya boş","spot":"...","lead":"...","body":"paragraflar \\n\\n ile ayrılmış","social_copy":"...","seo_title":"...","seo_description":"...","category_slug":"...","district":null,"event_date":null,"body_format":"standard","word_count":500,"quality_score":0.8,"risk_level":"B","verification":{"checks":{"names_ok":true,"facts_ok":true,"freshness_ok":true,"clickbait_ok":true},"unsupported_claims":[],"conflicts":[],"notes":""}}`;

  let parsed: Json = {};
  let modelUsed = ctx.models.reasoning_model;
  for (const attemptModel of [ctx.models.reasoning_model, ctx.models.fast_model]) {
    try {
      const raw = await chat({ stats: ctx.stats }, {
        model: attemptModel,
        system:
          'Sen Trabzone Haber için çalışan deneyimli bir Türkçe haber editörüsün. ' +
          'Doğrulanmamış tek bir cümle bile yazmazsın. Kaynak yetmediğinde metni uzatmazsın. ' +
          'Yalnızca JSON yanıt verirsin.',
        user: prompt,
        maxTokens: bodyFormat === 'short' ? 2000 : bodyFormat === 'extended' ? 4500 : 3200,
      });
      parsed = parseJsonObject(raw);
      modelUsed = attemptModel;
      if (asString(parsed.body).length > 350) break;
    } catch (error) {
      await logJobError(ctx, 'draft', 'model_failed', String(error), {
        title: mergedTitle,
      });
    }
  }

  const title = polishNewsText(asString(parsed.title)).slice(
    0,
    ctx.editorial.title_max_chars,
  );
  let body = polishNewsText(asString(parsed.body)).slice(0, 11900);
  const spot = polishNewsText(asString(parsed.spot)).slice(0, 1200);
  const lead = polishNewsText(asString(parsed.lead)).slice(0, 2000);
  const subtitle = polishNewsText(asString(parsed.subtitle)).slice(0, 300);

  if (!title || !spot || body.length < 300) {
    await logJobError(ctx, 'draft', 'incomplete', 'Model yeterli metin üretmedi', {
      title,
      body_length: body.length,
    });
    return 'skipped';
  }
  if (isPageChromeHeavy(body)) {
    await logJobError(ctx, 'draft', 'page_chrome', 'Taslak sayfa arayüzü anlatıyor', {
      title,
    });
    return 'skipped';
  }

  // Yenileme işi: mevcut makaleye AI güncellemesi olarak uygula.
  if (ctx.job.kind === 'article_refresh' && ctx.job.article_id) {
    const { error } = await svc('ai_editor_article_apply_ai', {
      p_article_id: ctx.job.article_id,
      p_payload: articlePayload(parsed, {
        title,
        subtitle,
        spot,
        lead,
        body,
        sourcesPayload,
        bodyFormat,
        dedupeKey,
        modelUsed,
      }),
      p_instruction: asString(ctx.job.instruction) || 'Yenileme araştırması',
      p_source: 'ai',
    });
    if (error) throw new Error(error);
    return 'updated';
  }

  const { data, error } = await svc<{ id: string; duplicate: boolean }>(
    'ai_editor_article_create',
    {
      p_job_id: ctx.jobId,
      p_payload: articlePayload(parsed, {
        title,
        subtitle,
        spot,
        lead,
        body,
        sourcesPayload,
        bodyFormat,
        dedupeKey,
        modelUsed,
      }),
    },
  );
  if (error) throw new Error(error);
  if (data?.duplicate) return 'duplicate';
  ctx.stats.sources_used += sourcesPayload.length;
  return 'created';
}

function articlePayload(
  parsed: Json,
  fixed: {
    title: string;
    subtitle: string;
    spot: string;
    lead: string;
    body: string;
    sourcesPayload: Json[];
    bodyFormat: string;
    dedupeKey: string;
    modelUsed: string;
  },
): Json {
  const verification = (parsed.verification ?? {}) as Json;
  const checks = (verification.checks ?? {}) as Json;
  return {
    title: fixed.title,
    subtitle: fixed.subtitle || null,
    spot: fixed.spot,
    lead: fixed.lead || null,
    body: fixed.body,
    social_copy: polishNewsText(asString(parsed.social_copy)).slice(0, 600) || null,
    seo_title: polishNewsText(asString(parsed.seo_title)).slice(0, 120) || null,
    seo_description: polishNewsText(asString(parsed.seo_description)).slice(0, 300) || null,
    category_slug: asString(parsed.category_slug) || null,
    category_name: null,
    district: asString(parsed.district) || null,
    event_date: asString(parsed.event_date) || null,
    body_format: fixed.bodyFormat,
    language: 'tr',
    quality_score: clamp(asNumber(parsed.quality_score, 0.7), 0, 1),
    risk_level: ['A', 'B', 'C'].includes(asString(parsed.risk_level))
      ? asString(parsed.risk_level)
      : 'B',
    verification: {
      checks: {
        names_ok: checks.names_ok === true,
        facts_ok: checks.facts_ok === true,
        freshness_ok: checks.freshness_ok === true,
        clickbait_ok: checks.clickbait_ok === true,
      },
      unsupported_claims: asArray(verification.unsupported_claims).map(asString).slice(0, 10),
      conflicts: asArray(verification.conflicts).map(asString).slice(0, 10),
      notes: asString(verification.notes).slice(0, 400),
      model: fixed.modelUsed,
      checked_at: new Date().toISOString(),
    },
    independent_sources: new Set(
      fixed.sourcesPayload.map((s) => asString(s.domain)),
    ).size,
    source_count: fixed.sourcesPayload.length,
    word_count: countWords(fixed.body),
    dedupe_key: fixed.dedupeKey,
    sources: fixed.sourcesPayload,
  };
}

function buildSourcesPayload(items: Json[], maxSources: number): Json[] {
  const official = items.filter((i) => asString(i.source_kind) === 'official');
  const rest = items.filter((i) => asString(i.source_kind) !== 'official');
  const ordered = [...official, ...rest].slice(0, maxSources);
  return ordered.map((item, index) => ({
    url: asString(item.url),
    domain: asString(item.domain),
    title: asString(item.title).slice(0, 400),
    role: index === 0 && asString(item.source_kind) === 'official'
      ? 'official'
      : index === 0
        ? 'primary'
        : asString(item.source_kind) === 'official'
          ? 'official'
          : 'supporting',
    kind: asString(item.source_kind) || 'trusted_media',
    excerpt: (asString(item.content) || asString(item.summary)).slice(0, 1200),
    published_at: asString(item.date) || null,
    fetched_ok: item.fetched_ok === true,
    fetch_error: asString(item.fetch_error) || null,
    position: index,
  }));
}

function chooseBodyFormat(ctx: PipelineCtx, analysis: Json): 'short' | 'standard' | 'extended' {
  const configured = ctx.editor.default_body_format || ctx.editorial.body_format_default;
  if (configured === 'short' || configured === 'standard' || configured === 'extended') {
    return configured;
  }
  const facts = asArray(analysis.facts).length;
  if (facts >= 6) return 'extended';
  if (facts <= 2) return 'short';
  return 'standard';
}

function formatTarget(
  ctx: PipelineCtx,
  format: 'short' | 'standard' | 'extended',
): { min: number; max: number } {
  const e = ctx.editorial;
  if (format === 'short') return { min: e.short_min_words, max: e.short_max_words };
  if (format === 'extended') return { min: e.extended_min_words, max: e.extended_max_words };
  return { min: e.standard_min_words, max: e.standard_max_words };
}

async function finishJob(
  ctx: PipelineCtx,
  status: 'completed' | 'failed' | 'cancelled',
  extra: Json,
): Promise<void> {
  const stats: Json = { ...ctx.stats, ...extra };
  // İç aşama alanlarını temizle: job_progress merge ettiği için
  // açıkça boşaltmak gerekir.
  stats._queue = [];
  stats._researched = 'done';
  delete stats._refresh_title;
  await svc('ai_editor_job_finish', {
    p_job_id: ctx.jobId,
    p_status: status,
    p_stats: stats,
    p_error: asString(extra.error) || null,
  });
}

async function logJobError(
  ctx: PipelineCtx,
  stage: string,
  code: string,
  message: string,
  detail: Json = {},
): Promise<void> {
  try {
    await svc('ai_news_log_error', {
      p_run_id: null,
      p_stage: `editor_${stage}`,
      p_code: code.slice(0, 80),
      p_message: preview(message, 600),
      p_detail: { job_id: ctx.jobId, ...detail },
    });
  } catch {
    // Hata kaydı akışı durdurmaz.
  }
}

async function processJob(jobId: string): Promise<Json> {
  const rows = await svcSelect<JobRow>(
    'ai_editor_jobs',
    `select=id,requested_by,kind,category_slug,query,instruction,article_id,status,stats&id=eq.${jobId}&limit=1`,
  );
  const job = rows[0];
  if (!job) return { ok: false, error: 'job_not_found' };
  if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
    return { ok: true, skipped: true, status: job.status };
  }

  // Bayat kalmış işleri yeniden kuyruğa al (önceki aşama kesildiyse).
  await svcUpdate(
    'ai_editor_jobs',
    { status: 'queued' },
    `id=eq.${jobId}&status=eq.running&heartbeat_at=lt.${encodeURIComponent(new Date(Date.now() - 8 * 60_000).toISOString())}`,
  );

  const begin = await svc<Json>('ai_editor_job_begin', { p_job_id: jobId });
  if (begin.error) return { ok: false, error: begin.error };
  if ((begin.data as Json | null)?.already === true) {
    // Zaten çalışıyor; paralel aşama başlatma.
    return { ok: true, skipped: true, status: 'already_running' };
  }

  const [editor, models, editorial, sources, categories] = await Promise.all([
    loadEditorSettings(),
    loadNewsSettings(),
    loadEditorial(),
    loadEditorSources(),
    svcSelect<{ slug: string; name_tr: string }>(
      'ai_news_categories',
      'select=slug,name_tr&order=sort_order',
    ).then((rows) => rows.map((r) => ({ slug: r.slug, name: r.name_tr ?? r.slug }))),
  ]);

  const existingStats = (job.stats ?? {}) as Json;
  const persistedStats = { ...existingStats };

  const ctx: PipelineCtx = {
    jobId,
    job,
    editor,
    models,
    editorial,
    sources,
    categories,
    refreshTitle: asString(existingStats._refresh_title),
    queue: asArray(existingStats._queue) as Json[],
    stats: {
      searches: asNumber(persistedStats.searches, 0),
      results: asNumber(persistedStats.results, 0),
      filtered_out: asNumber(persistedStats.filtered_out, 0),
      clusters: asNumber(persistedStats.clusters, 0),
      duplicates: asNumber(persistedStats.duplicates, 0),
      skipped: asNumber(persistedStats.skipped, 0),
      articles_created: asNumber(persistedStats.articles_created, 0),
      articles_updated: asNumber(persistedStats.articles_updated, 0),
      sources_used: asNumber(persistedStats.sources_used, 0),
      errors: asNumber(persistedStats.errors, 0),
      cost_usd: asNumber(persistedStats.cost_usd, 0),
    },
  };

  try {
    const researched = asString(existingStats._researched) === '1';

    if (ctx.queue.length > 0) {
      // Devam eden yazım aşaması.
      await runDraftStage(ctx);
    } else if (!researched) {
      // Yenileme işinde araştırma sorgusu için makale başlığı gerekir.
      if (job.kind === 'article_refresh' && job.article_id && !ctx.refreshTitle) {
        const article = await svc<Json>('ai_editor_article_context', {
          p_article_id: job.article_id,
        });
        const title = asString((article.data as Json)?.title);
        if (title) {
          ctx.refreshTitle = title;
          await svc('ai_editor_job_progress', {
            p_job_id: jobId,
            p_stats: { _refresh_title: title },
          });
        }
      }
      await runResearchStage(ctx);
      // runResearchStage kuyruğu ctx.queue'ya yazdı; kuyruk doluysa
      // aynı çağrıda ilk yazım aşamasını da başlat.
      if (ctx.queue.length > 0) {
        await runDraftStage(ctx);
      }
    } else {
      // Araştırma bitmiş, kuyruk boş: iş zaten tamamlanmış sayılır.
      await finishJob(ctx, 'completed', {});
    }
    return { ok: true, job_id: jobId };
  } catch (error) {
    await finishJob(ctx, 'failed', { error: preview(String(error), 400) });
    return { ok: false, error: preview(String(error), 400) };
  }
}

// Self-invoke: bir sonraki pipeline aşamasını service key ile tetikler.
function kickProcess(jobId: string): void {
  const url = `${supabaseUrl()}/functions/v1/ai-news-editor`;
  const svc = serviceKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: anonKey(),
    'x-ai-editor-service': svc,
  };
  if (looksLikeJwt(svc)) headers.Authorization = `Bearer ${svc}`;
  const promise = fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'process', job_id: jobId }),
  }).catch(() => {});
  const edgeRuntime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (edgeRuntime?.waitUntil) edgeRuntime.waitUntil(promise);
}

// ---------------------------------------------------------------------------
// ai_edit: mevcut makaleye AI revizyonu (rewrite / expand / custom)
// ---------------------------------------------------------------------------
async function aiEdit(
  jwt: string,
  body: Json,
): Promise<{ ok: boolean; article?: Json; error?: string }> {
  const articleId = asString(body.article_id);
  const mode = asString(body.mode, 'custom');
  const instruction = asString(body.instruction).slice(0, 600);
  if (!articleId) return { ok: false, error: 'article_required' };
  if (mode === 'custom' && instruction.length < 3) {
    return { ok: false, error: 'instruction_required' };
  }

  // Sahiplik/yetki: kullanıcı JWT'si ile makaleyi okumayı dene.
  const accessCheck = await rpcAs<Json>('ai_editor_article_get', { p_article_id: articleId }, jwt);
  if (accessCheck.error || !accessCheck.data) {
    return { ok: false, error: accessCheck.error ?? 'article_forbidden' };
  }

  const ctxRow = await svc<Json>('ai_editor_article_context', { p_article_id: articleId });
  const article = (ctxRow.data ?? {}) as Json;
  if (Object.keys(article).length === 0) return { ok: false, error: 'article_not_found' };

  const [models, editorial, editor] = await Promise.all([
    loadNewsSettings(),
    loadEditorial(),
    loadEditorSettings(),
  ]);
  const costCtx: CostCtx = { stats: { cost_usd: 0 } };

  const sourcesText = asArray(article.sources)
    .slice(0, 8)
    .map((s, i) => {
      const item = s as Json;
      return `[${i + 1}] ${asString(item.domain)} — ${asString(item.title)}\n${asString(item.excerpt).slice(0, 1500)}`;
    })
    .join('\n\n');

  let extraEvidence = '';
  let newSources: Json[] = [];
  let usedSearch = false;

  if (mode === 'expand' || mode === 'rewrite') {
    // Taze kanıt topla: başlık + "son gelişme" sorgusu.
    try {
      const sources = await loadEditorSources();
      const query = `${asString(article.title)} son gelişme`.slice(0, 128);
      const results = await searchWeb(costCtx, query, 6);
      usedSearch = true;
      const seen = new Set(asArray(article.sources).map((s) => asString((s as Json).url)));
      const fresh = results
        .filter((r) => {
          const d = normalizeDomain(r.url);
          return sources.some((s) => domainMatches(d, s.domain)) && !seen.has(r.url);
        })
        .slice(0, 4);
      if (fresh.length > 0) {
        extraEvidence = fresh
          .map(
            (r, i) =>
              `[Y${i + 1}] ${normalizeDomain(r.url)} — ${r.title}\n${(r.content || r.summary).slice(0, 2500)}`,
          )
          .join('\n\n');
        newSources = fresh.map((r, i) => ({
          url: r.url,
          domain: normalizeDomain(r.url),
          title: r.title.slice(0, 400),
          role: 'supporting',
          kind: 'trusted_media',
          excerpt: (r.content || r.summary).slice(0, 1200),
          published_at: r.date || null,
          fetched_ok: true,
          position: 90 + i,
        }));
      }
    } catch {
      // Arama başarısızsa mevcut kanıtla devam et.
    }
  }

  const modeInstruction =
    mode === 'rewrite'
      ? 'Haber metnini mevcut kaynaklara dayanarak yeniden yaz: daha akıcı, daha profesyonel, daha tarafsız bir dil kullan. Bilgileri değiştirme, yalnızca anlatımı güçlendir.'
      : mode === 'expand'
        ? 'Haber metnini daha ayrıntılı hazırla: kaynaklardaki doğrulanmış ayrıntıları ekle, mevcut yapıyı koru, gereksiz uzatma.'
        : instruction;

  const prompt = `Aşağıdaki Trabzone haber taslağını editör talimatına göre düzenle.

MEVCUT HABER:
Başlık: ${asString(article.title)}
Spot: ${asString(article.spot)}
Giriş: ${asString(article.lead)}
Gövde:
${asString(article.body).slice(0, 10000)}

KAYNAKLAR:
${sourcesText || '(kayıtlı kaynak yok)'}
${extraEvidence ? `\nEK KAYNAKLAR (yeni bulunan):\n${extraEvidence}` : ''}

EDİTÖR TALİMATI: ${modeInstruction}
${editor.default_instruction ? `GENEL KURALLAR: ${editor.default_instruction}` : ''}
${editor.writing_style ? `YAZIM TARZI: ${editor.writing_style}` : ''}

Kurallar:
- Yalnızca kaynak metinlerde geçen bilgileri kullan; yeni bilgi uydurma.
- Başlık talimatla çelişmiyorsa güçlü kalmalı; ${editorial.title_min_chars}-${editorial.title_max_chars} karakter.
- spot: ${editorial.spot_min_chars}-${editorial.spot_max_chars} karakter.
- body paragrafları \n\n ile ayrılmış; alt başlıklar "## Başlık" satırı.
- Doğrulanamayan bilgileri kesin gerçek gibi yazma.
- "Kaynakta belirtilmemiştir" gibi süreç açıklamaları YAZMA.

${NEWS_STYLE_RULES}

Yanıtı yalnızca şu JSON olarak ver:
{"title":"...","subtitle":"...","spot":"...","lead":"...","body":"...","social_copy":"...","seo_title":"...","seo_description":"...","category_slug":"${asString(article.category_slug) || ''}","district":${article.district ? `"${asString(article.district)}"` : 'null'},"event_date":${article.event_date ? `"${asString(article.event_date)}"` : 'null'},"body_format":"${asString(article.body_format) || 'standard'}","word_count":500,"quality_score":0.8,"risk_level":"${asString(article.risk_level) || 'B'}","verification":{"checks":{"names_ok":true,"facts_ok":true,"freshness_ok":true,"clickbait_ok":true},"unsupported_claims":[],"conflicts":[],"notes":""}}`;

  let parsed: Json = {};
  for (const attemptModel of [models.reasoning_model, models.fast_model]) {
    try {
      const raw = await chat(costCtx, {
        model: attemptModel,
        system:
          'Sen Trabzone Haber için çalışan deneyimli bir Türkçe haber editörüsün. ' +
          'Editör talimatını kaynak sınırları içinde uygularsın. Yalnızca JSON yanıt verirsin.',
        user: prompt,
        maxTokens: 4000,
      });
      parsed = parseJsonObject(raw);
      if (asString(parsed.body).length > 300) break;
    } catch (error) {
      return { ok: false, error: preview(String(error), 300) };
    }
  }

  const title = polishNewsText(asString(parsed.title)).slice(0, editorial.title_max_chars);
  const newBody = polishNewsText(asString(parsed.body)).slice(0, 11900);
  const spot = polishNewsText(asString(parsed.spot)).slice(0, 1200);
  if (!title || !spot || newBody.length < 250) {
    return { ok: false, error: 'empty_revision' };
  }

  const mergedSources = [...newSources];
  const { error } = await svc('ai_editor_article_apply_ai', {
    p_article_id: articleId,
    p_payload: {
      title,
      subtitle: polishNewsText(asString(parsed.subtitle)).slice(0, 300) || null,
      spot,
      lead: polishNewsText(asString(parsed.lead)).slice(0, 2000) || null,
      body: newBody,
      social_copy: polishNewsText(asString(parsed.social_copy)).slice(0, 600) || null,
      seo_title: polishNewsText(asString(parsed.seo_title)).slice(0, 120) || null,
      seo_description: polishNewsText(asString(parsed.seo_description)).slice(0, 300) || null,
      category_slug: asString(parsed.category_slug) || asString(article.category_slug),
      district: asString(parsed.district) || asString(article.district) || null,
      event_date: asString(parsed.event_date) || asString(article.event_date) || null,
      body_format: asString(parsed.body_format) || asString(article.body_format),
      word_count: countWords(newBody),
      quality_score: clamp(asNumber(parsed.quality_score, 0.7), 0, 1),
      risk_level: ['A', 'B', 'C'].includes(asString(parsed.risk_level))
        ? asString(parsed.risk_level)
        : asString(article.risk_level) || 'B',
      sources: mergedSources,
      verification: parsed.verification ?? article.verification,
    },
    p_instruction: modeInstruction,
    p_source: 'ai',
  });
  if (error) return { ok: false, error };

  if (costCtx.stats.cost_usd > 0 && usedSearch) {
    // Maliyet zaten logCost ile ai_news_cost_logs'a yazıldı.
  }

  const fresh = await svc<Json>('ai_editor_article_context', { p_article_id: articleId });
  return { ok: true, article: (fresh.data ?? {}) as Json };
}

// ---------------------------------------------------------------------------
// source_check: admin kaynak erişim testi
// ---------------------------------------------------------------------------
async function sourceCheck(jwt: string, body: Json): Promise<{ ok: boolean; error?: string }> {
  const sourceId = asString(body.source_id);
  if (!sourceId) return { ok: false, error: 'source_required' };

  // Yetki: news.manage gerekir.
  const access = await rpcAs<Json>('admin_ai_editor_sources_list', {}, jwt);
  if (access.error) return { ok: false, error: access.error };

  const rows = await svcSelect<SourceRow>(
    'ai_news_sources',
    `select=id,name,domain,kind,reliability,editor_category,feed_url,last_checked_at,last_error&id=eq.${sourceId}&limit=1`,
  );
  const source = rows[0];
  if (!source) return { ok: false, error: 'source_not_found' };

  const target = asString(source.feed_url) || `https://${source.domain}`;
  const costCtx: CostCtx = { stats: { cost_usd: 0 } };
  try {
    const text = await fetchPage(costCtx, target.slice(0, 500));
    const ok = text.replace(/\s+/g, ' ').trim().length > 200;
    await svc('ai_editor_source_mark_checked', {
      p_source_id: sourceId,
      p_ok: ok,
      p_error: ok ? null : 'içerik çok kısa',
    });
    return { ok: true, reachable: ok };
  } catch (error) {
    await svc('ai_editor_source_mark_checked', {
      p_source_id: sourceId,
      p_ok: false,
      p_error: preview(String(error), 300),
    });
    return { ok: false, error: preview(String(error), 300) };
  }
}

// ---------------------------------------------------------------------------
// HTTP giriş noktası
// ---------------------------------------------------------------------------
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json(405, { error: 'method_not_allowed' });
  }

  let body: Json = {};
  try {
    body = (await req.json()) as Json;
  } catch {
    body = {};
  }

  const action = asString(body.action, 'status');

  if (action === 'health') {
    return json(200, {
      ok: true,
      service_key: serviceKey().length > 0,
      anon_key: anonKey().length > 0,
      deepseek_key: await deepseekKeyConfigured(),
      supabase_url: supabaseUrl().length > 0,
    });
  }

  const authorization = req.headers.get('authorization') ?? '';
  const jwt = authorization.replace(/^Bearer\s+/i, '').trim();
  const apikeyHeader = req.headers.get('apikey') ?? '';
  const serviceHeader = req.headers.get('x-ai-editor-service') ?? '';
  const svcKey = serviceKey();

  // Service çağrısı: yalnızca process action'ı kabul eder. Service anahtarı
  // JWT olmayan yeni tip anahtarlar da olabilir; özel başlık ile doğrulanır.
  const serviceAuthorized =
    svcKey.length > 0 &&
    (jwt === svcKey || apikeyHeader === svcKey || serviceHeader === svcKey);

  if (serviceAuthorized) {
    if (action === 'process') {
      const jobId = asString(body.job_id);
      if (!jobId) return json(400, { error: 'job_id_required' });
      try {
        const result = await processJob(jobId);
        return json(200, result);
      } catch (error) {
        return json(500, { ok: false, error: preview(String(error), 400) });
      }
    }
    return json(403, { error: 'service_action_forbidden' });
  }

  // Kullanıcı çağrıları: JWT zorunlu.
  if (!jwt || jwt === anonKey()) {
    return json(401, { error: 'unauthorized' });
  }

  const access = await rpcAs<Json>('ai_editor_access', {}, jwt);
  const accessData = (access.data ?? {}) as Json;
  const allowed = accessData.allowed === true;

  if (action === 'status') {
    const settings = await loadEditorSettings().catch(() => null);
    // Bakiye kontrolü: anahtar var ama kredi bitmiş olabilir; editör
    // ekranı bunu önceden göstersin diye ucuz bir GET yapılır.
    let deepseekAvailable: boolean | null = null;
    try {
      const balance = await deepseek('/user/balance', null, 'GET');
      if (balance.ok) {
        deepseekAvailable = balance.data.is_available === true;
      }
    } catch {
      // Bakiye ucu opsiyonel; erişilemezse null kalır.
    }
    return json(200, {
      ok: true,
      allowed,
      can_manage: accessData.can_manage === true,
      feature_enabled: accessData.feature_enabled !== false,
      composer_icon: accessData.composer_icon === true,
      deepseek_configured: await deepseekKeyConfigured(),
      deepseek_available: deepseekAvailable,
      settings: settings
        ? {
            max_articles_per_job: settings.max_articles_per_job,
            source_display_mode: settings.source_display_mode,
          }
        : null,
    });
  }

  if (!allowed) {
    return json(403, { error: 'ai_editor_forbidden' });
  }

  if (action === 'research_start') {
    const kind = asString(body.kind, 'custom');
    const created = await rpcAs<Json>(
      'ai_editor_job_create',
      {
        p_kind: kind,
        p_category_slug: asString(body.category_slug) || null,
        p_query: asString(body.query).slice(0, 400) || null,
        p_instruction: asString(body.instruction).slice(0, 600) || null,
        p_article_id: asString(body.article_id) || null,
      },
      jwt,
    );
    if (created.error || !created.data) {
      return json(400, { ok: false, error: created.error ?? 'job_create_failed' });
    }
    const jobId = asString((created.data as Json).id);
    kickProcess(jobId);
    return json(200, { ok: true, job: created.data });
  }

  if (action === 'job_retry') {
    const jobId = asString(body.job_id);
    if (!jobId) return json(400, { error: 'job_id_required' });
    // Sahiplik doğrulaması kullanıcı RPC'si ile.
    const jobCheck = await rpcAs<Json>('ai_editor_job_get', { p_job_id: jobId }, jwt);
    if (jobCheck.error || !jobCheck.data) {
      return json(400, { ok: false, error: jobCheck.error ?? 'job_not_found' });
    }
    const jobStatus = asString((jobCheck.data as Json).status);
    if (jobStatus === 'running' || jobStatus === 'queued') {
      return json(200, { ok: true, job: jobCheck.data, note: 'already_active' });
    }
    await svcUpdate(
      'ai_editor_jobs',
      { status: 'queued', error: null, finished_at: null },
      `id=eq.${jobId}`,
    );
    await svc('ai_editor_job_progress', {
      p_job_id: jobId,
      p_stats: {},
    });
    kickProcess(jobId);
    return json(200, { ok: true, job_id: jobId, status: 'queued' });
  }

  if (action === 'ai_edit') {
    try {
      const result = await aiEdit(jwt, body);
      return json(result.ok ? 200 : 400, result);
    } catch (error) {
      return json(500, { ok: false, error: preview(String(error), 400) });
    }
  }

  if (action === 'source_check') {
    // source_check admin yetkisi ister; access.can_manage kontrolü.
    if (accessData.can_manage !== true) {
      return json(403, { error: 'manage_required' });
    }
    try {
      const result = await sourceCheck(jwt, body);
      return json(result.ok ? 200 : 400, result);
    } catch (error) {
      return json(500, { ok: false, error: preview(String(error), 400) });
    }
  }

  return json(400, { error: 'unknown_action' });
});
