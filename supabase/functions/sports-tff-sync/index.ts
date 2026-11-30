// sports-tff-sync — TFF Süper Lig API (tff.kkerem.com) merkezi senkronu.
//
// İlkeler:
//   • API anahtarı yalnızca bu fonksiyonun ortamındadır
//     (TFF_SUPERLIG_API_KEY secret'ı). İstemciye, panele, loglara veya hata
//     mesajlarına asla yazılmaz; URL de loglanmaz.
//   • Sağlayıcı yalnızca fikstür ve puan cetveli verir. Canlı dakika, olay,
//     kadro, istatistik veya oyuncu verisi varmış gibi gösterilmez.
//   • Haftalık kota (sorgu_limiti / kalan_kullanim) her yanıttan okunur;
//     kritik seviyeye düşünce otomatik sorgular durur, son başarılı veri
//     veritabanında korunur.
//   • Başarısız istekler sınırsız tekrarlanmaz (en fazla 2 deneme).
//   • Normalizasyon/tekilleştirme SQL tarafındadır (sports_tff_ingest_*).
import type { QuotaSnapshot } from '../_shared/api-football.ts';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sports-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DEFAULT_BASE = 'https://tff.kkerem.com/';
const FETCH_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 2;
const WORK_BUDGET_MS = 42_000;

const env = (key: string) => Deno.env.get(key) ?? '';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  });

const backoffMs = (attempt: number) => Math.min(1000 * 2 ** Math.max(attempt - 1, 0), 4000);

const baseUrl = () => (env('SUPABASE_URL') || '').replace(/\/$/, '');

function serviceHeaders(): Record<string, string> {
  const key = env('SUPABASE_SERVICE_ROLE_KEY') || env('SUPABASE_SECRET_KEY');
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

async function rpc<T>(name: string, params: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(`${baseUrl()}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: serviceHeaders(),
    body: JSON.stringify(params),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`rpc_${name}_${response.status}:${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

type Permission = 'sports.view' | 'sports.manage' | 'sports.data' | 'sports.notify';
type AdminAuth = { ok: true } | { ok: false; status: number; error: string };

async function adminAuthorize(
  authorization: string,
  permission: Permission,
  action: string,
  reason: unknown,
  detail: Record<string, unknown>,
): Promise<AdminAuth> {
  const jwt = authorization.replace(/^Bearer\s+/i, '').trim();
  const anon = env('SUPABASE_ANON_KEY') || env('SUPABASE_PUBLISHABLE_KEY') || '';
  if (!jwt || !anon || jwt === anon) return { ok: false, status: 401, error: 'unauthorized' };
  try {
    const response = await fetch(`${baseUrl()}/rest/v1/rpc/sports_admin_worker_authorize`, {
      method: 'POST',
      headers: { apikey: anon, Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        p_permission: permission,
        p_action: action,
        p_reason: typeof reason === 'string' ? reason.slice(0, 500) : null,
        p_detail: detail,
      }),
    });
    if (response.ok) return (await response.json()) === true ? { ok: true } : { ok: false, status: 401, error: 'unauthorized' };
    const text = await response.text();
    if (/sports_reason_required/.test(text)) return { ok: false, status: 400, error: 'reason_required' };
    if (/rate_limited/.test(text)) return { ok: false, status: 429, error: 'rate_limited' };
    if (/invalid_action/.test(text)) return { ok: false, status: 400, error: 'invalid_action' };
    return { ok: false, status: 401, error: 'unauthorized' };
  } catch {
    return { ok: false, status: 401, error: 'unauthorized' };
  }
}

type TffPlan = {
  provider?: string;
  base_url?: string;
  week?: number | null;
  season?: number | null;
  league_id?: number | null;
  fixtures?: boolean;
  next_week?: boolean;
  standings?: boolean;
  quota_blocked?: boolean;
  quota_remaining?: number | null;
  quota_limit?: number | null;
  quota_reserve?: number | null;
  dispatch?: boolean;
  sync_enabled?: boolean;
};

type SyncLog = {
  job: string;
  endpoint: string | null;
  params: Record<string, unknown>;
  status: 'ok' | 'error' | 'skipped' | 'quota';
  http_status: number | null;
  results: number | null;
  duration_ms: number | null;
  remaining: number | null;
  error: string | null;
  api_errors: unknown;
  counted: boolean;
};

type TffPayload = {
  durum?: unknown;
  tip?: unknown;
  sorgu_limiti?: unknown;
  kalan_kullanim?: unknown;
  hafta?: unknown;
  mac_sayisi?: unknown;
  maclar?: unknown;
  takim_sayisi?: unknown;
  puan_cetveli?: unknown;
  guncellendi?: unknown;
};

function asInt(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? Math.trunc(number) : null;
}

function sanitizeError(text: string): string {
  // Sağlayıcı hata gövdesinde anahtar sızmış olsa bile yazma.
  return text.replace(/apikey=[^&\s"']+/gi, 'apikey=***').slice(0, 300);
}

class Run {
  readonly id = crypto.randomUUID();
  readonly logs: SyncLog[] = [];
  readonly quota: QuotaSnapshot & { limit?: number | null; remaining?: number | null } = {};
  quotaExhausted = false;
  authFailed = false;
  reserve = 100;
  lastWeek: number | null = null;
  readonly key = env('TFF_SUPERLIG_API_KEY').trim();
  constructor(readonly trigger: string, readonly deadline: number, readonly base: string) {}

  get keyMissing() {
    return this.key === '';
  }

  canCall() {
    return !this.keyMissing && !this.quotaExhausted && !this.authFailed && Date.now() < this.deadline
      && (this.quota.remaining == null || this.quota.remaining > this.reserve);
  }

  skip(job: string, endpoint: string | null, reason: string) {
    this.logs.push({
      job, endpoint, params: {}, status: 'skipped', http_status: null, results: null, duration_ms: null,
      remaining: this.quota.remaining ?? null, error: reason, api_errors: null, counted: false,
    });
  }

  /** Tek TFF isteği. Anahtar URL'de gider; URL hiçbir yere yazılmaz. */
  async get(job: string, tip: 'fiktur' | 'puan', week?: number | null): Promise<TffPayload | null> {
    if (!this.canCall()) {
      this.skip(job, `tff:${tip}`, this.keyMissing ? 'api_key_missing'
        : this.quotaExhausted ? 'quota_exhausted'
        : this.authFailed ? 'auth_failed'
        : Date.now() >= this.deadline ? 'time_budget' : 'quota_low');
      return null;
    }
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      let httpStatus: number | null = null;
      try {
        const url = new URL(this.base || DEFAULT_BASE);
        url.searchParams.set('apikey', this.key);
        url.searchParams.set('tip', tip);
        if (week != null && Number.isInteger(week) && week >= 1 && week <= 34) {
          url.searchParams.set('hafta', String(week));
        }
        const response = await fetch(url.toString(), { headers: { Accept: 'application/json' }, signal: controller.signal });
        httpStatus = response.status;
        const text = await response.text();
        let body: TffPayload | null = null;
        try {
          body = text ? (JSON.parse(text) as TffPayload) : null;
        } catch {
          body = null;
        }
        const limit = asInt(body?.sorgu_limiti);
        const remaining = asInt(body?.kalan_kullanim);
        if (limit != null) this.quota.limit = limit;
        if (remaining != null) this.quota.remaining = remaining;

        if (response.status === 401 || response.status === 403) {
          this.logs.push({
            job, endpoint: `tff:${tip}`, params: week != null ? { hafta: week } : {},
            status: 'error', http_status: response.status, results: null, duration_ms: Date.now() - started,
            remaining: this.quota.remaining ?? null, error: 'auth_failed', api_errors: null, counted: true,
          });
          this.authFailed = true;
          return null;
        }
        if (response.status === 429) {
          this.logs.push({
            job, endpoint: `tff:${tip}`, params: week != null ? { hafta: week } : {},
            status: 'quota', http_status: response.status, results: null, duration_ms: Date.now() - started,
            remaining: this.quota.remaining ?? null, error: 'rate_limited', api_errors: null, counted: true,
          });
          this.quotaExhausted = true;
          return null;
        }
        if (!response.ok) {
          this.logs.push({
            job, endpoint: `tff:${tip}`, params: week != null ? { hafta: week } : {},
            status: 'error', http_status: response.status, results: null, duration_ms: Date.now() - started,
            remaining: this.quota.remaining ?? null, error: `http_${response.status}`, api_errors: null, counted: true,
          });
          if (response.status >= 500 && attempt < MAX_ATTEMPTS) {
            await new Promise((resolve) => setTimeout(resolve, backoffMs(attempt)));
            continue;
          }
          return null;
        }
        if (!body || typeof body !== 'object') {
          this.logs.push({
            job, endpoint: `tff:${tip}`, params: week != null ? { hafta: week } : {},
            status: 'error', http_status: response.status, results: null, duration_ms: Date.now() - started,
            remaining: this.quota.remaining ?? null, error: 'invalid_json', api_errors: null, counted: true,
          });
          return null;
        }
        const statusText = String(body.durum ?? '').toLowerCase();
        if (statusText !== 'basarili') {
          this.logs.push({
            job, endpoint: `tff:${tip}`, params: week != null ? { hafta: week } : {},
            status: 'error', http_status: response.status, results: null, duration_ms: Date.now() - started,
            remaining: this.quota.remaining ?? null,
            error: sanitizeError(String(body.durum ?? 'provider_error')),
            api_errors: null, counted: true,
          });
          if (remaining != null && remaining <= 0) this.quotaExhausted = true;
          return null;
        }
        const results = tip === 'fiktur'
          ? (Array.isArray(body.maclar) ? body.maclar.length : asInt(body.mac_sayisi) ?? 0)
          : (Array.isArray(body.puan_cetveli) ? body.puan_cetveli.length : asInt(body.takim_sayisi) ?? 0);
        this.logs.push({
          job, endpoint: `tff:${tip}`, params: week != null ? { hafta: week } : {},
          status: 'ok', http_status: response.status, results, duration_ms: Date.now() - started,
          remaining: this.quota.remaining ?? null, error: null, api_errors: null, counted: true,
        });
        if (remaining != null && remaining <= 0) this.quotaExhausted = true;
        return body;
      } catch (error) {
        const aborted = error instanceof DOMException && error.name === 'AbortError';
        this.logs.push({
          job, endpoint: `tff:${tip}`, params: week != null ? { hafta: week } : {},
          status: 'error', http_status: httpStatus, results: null, duration_ms: Date.now() - started,
          remaining: this.quota.remaining ?? null,
          error: aborted ? 'timeout' : `network: ${sanitizeError(String(error))}`,
          api_errors: null, counted: true,
        });
        if (attempt >= MAX_ATTEMPTS) return null;
        await new Promise((resolve) => setTimeout(resolve, backoffMs(attempt)));
      } finally {
        clearTimeout(timer);
      }
    }
    return null;
  }

  ingestFailure(job: string, error: unknown) {
    this.logs.push({
      job, endpoint: null, params: {}, status: 'error', http_status: null, results: null, duration_ms: null,
      remaining: this.quota.remaining ?? null, error: `ingest: ${sanitizeError(String(error))}`,
      api_errors: null, counted: false,
    });
  }
}

async function runCurrentFixtures(run: Run) {
  const payload = await run.get('fixtures', 'fiktur', null);
  if (!payload) return null;
  const week = weekFromPayload(payload);
  if (week != null) run.lastWeek = week;
  try {
    const result = await rpc('sports_tff_ingest_fixtures', {
      p_payload: payload,
      p_run: { kind: 'schedule', run_id: run.id },
    });
    return result;
  } catch (error) {
    run.ingestFailure('fixtures', error);
    return null;
  }
}

async function runWeek(run: Run, week: number, kind: 'next_week' | 'backfill' | 'schedule') {
  const payload = await run.get(kind, 'fiktur', week);
  if (!payload) return null;
  try {
    return await rpc('sports_tff_ingest_fixtures', {
      p_payload: payload,
      p_run: { kind, run_id: run.id },
    });
  } catch (error) {
    run.ingestFailure(kind, error);
    return null;
  }
}

async function runStandings(run: Run) {
  const payload = await run.get('standings', 'puan', null);
  if (!payload) return null;
  try {
    return await rpc('sports_tff_ingest_standings', {
      p_payload: payload,
      p_run: { kind: 'standings', run_id: run.id },
    });
  } catch (error) {
    run.ingestFailure('standings', error);
    return null;
  }
}

async function report(run: Run, week: number | null, error?: string) {
  const quota: Record<string, unknown> = {};
  if (run.quota.limit !== undefined) quota.limit = run.quota.limit;
  if (run.quota.remaining !== undefined) quota.remaining = run.quota.remaining;
  try {
    await rpc('sports_tff_report', {
      p_report: {
        run_id: run.id,
        trigger: run.trigger,
        week,
        logs: run.logs,
        quota,
        key_missing: run.keyMissing,
        error: error ?? null,
      },
    });
  } catch {
    // Rapor yazılamazsa kilit 55 sn sonra kendiliğinden düşer.
  }
}

function weekFromPayload(payload: TffPayload | null): number | null {
  const week = asInt(payload?.hafta);
  return week != null && week >= 1 && week <= 34 ? week : null;
}

const ADMIN_JOBS = new Set(['fixtures', 'standings', 'next']);

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }

  const action = typeof body.action === 'string' ? body.action : 'tick';
  if (action === 'health') {
    return json(200, {
      ok: true,
      provider: 'tff_superlig',
      has_service_key: serviceHeaders().apikey.length > 0,
      has_api_key: env('TFF_SUPERLIG_API_KEY').trim() !== '',
    });
  }

  const started = Date.now();
  const deadline = started + WORK_BUDGET_MS;
  const headerToken = req.headers.get('x-sports-token') ?? '';
  let worker = false;
  if (headerToken) {
    try {
      worker = (await rpc<boolean>('sports_worker_token_ok', { p_token: headerToken })) === true;
    } catch {
      worker = false;
    }
  }
  const authorization = req.headers.get('authorization') ?? '';
  const requireAdmin = async (permission: Permission, authAction: string, detail: Record<string, unknown> = {}): Promise<AdminAuth> =>
    worker ? { ok: true } : await adminAuthorize(authorization, permission, authAction, body.reason, detail);
  const denied = (auth: AdminAuth) => (auth.ok ? null : json(auth.status, { error: auth.error }));

  try {
    if (action === 'tick') {
      if (!worker) return json(401, { error: 'unauthorized' });
      const plan = (body.plan && typeof body.plan === 'object' ? body.plan : await rpc<TffPlan>('sports_tff_worker_plan', { p_commit: false, p_force: [] })) as TffPlan;
      if (plan.quota_blocked) {
        return json(200, { ok: true, skipped: 'quota_blocked', provider: 'tff_superlig' });
      }
      const run = new Run('cron', deadline - 5_000, plan.base_url || DEFAULT_BASE);
      run.reserve = plan.quota_reserve ?? 100;
      const out: Record<string, unknown> = {};
      let week = plan.week ?? null;

      if (plan.fixtures) {
        out.fixtures = await runCurrentFixtures(run);
        if (run.lastWeek != null) week = run.lastWeek;
      }

      if (plan.next_week) {
        if (week == null) {
          out.fixtures = await runCurrentFixtures(run);
          if (run.lastWeek != null) week = run.lastWeek;
        }
        const next = (week ?? 0) + 1;
        if (next >= 2 && next <= 34) out.next_week = await runWeek(run, next, 'next_week');
      }

      if (plan.standings) out.standings = await runStandings(run);

      await report(run, week);
      return json(200, {
        ok: !run.logs.some((log) => log.status === 'error'),
        provider: 'tff_superlig',
        run_id: run.id,
        week,
        result: out,
        logs: run.logs.map(({ params: _params, ...log }) => log),
        quota: run.quota,
        ms: Date.now() - started,
      });
    }

    if (action === 'run') {
      const jobs = Array.isArray(body.jobs)
        ? body.jobs.map(String).map((job) => (job === 'schedule' || job === 'week' ? 'fixtures' : job)).filter((job) => ADMIN_JOBS.has(job))
        : [];
      const requestedWeek = asInt(body.week);
      if (!jobs.length && requestedWeek == null) return json(400, { error: 'jobs_required' });
      const rejected = denied(await requireAdmin('sports.manage', 'run', { jobs, week: requestedWeek }));
      if (rejected) return rejected;
      const forced = [...new Set(jobs)];
      const plan = (await rpc<TffPlan>('sports_tff_worker_force_plan', {
        p_jobs: forced.length ? forced : ['fixtures'],
        p_week: null,
      })) as TffPlan;
      const run = new Run('admin', deadline - 5_000, plan.base_url || DEFAULT_BASE);
      run.reserve = plan.quota_reserve ?? 100;
      const out: Record<string, unknown> = {};
      let week = plan.week ?? null;

      if (requestedWeek != null) {
        out.week = await runWeek(run, requestedWeek, 'backfill');
        week = plan.week ?? null;
      } else {
        if (jobs.includes('fixtures')) {
          out.fixtures = await runCurrentFixtures(run);
          if (run.lastWeek != null) week = run.lastWeek;
        }
        if (jobs.includes('next')) {
          if (week == null) {
            out.fixtures = await runCurrentFixtures(run);
            if (run.lastWeek != null) week = run.lastWeek;
          }
          const next = (week ?? 0) + 1;
          if (next >= 2 && next <= 34) out.next_week = await runWeek(run, next, 'next_week');
        }
        if (jobs.includes('standings')) out.standings = await runStandings(run);
      }

      await report(run, week);
      return json(200, {
        ok: !run.logs.some((log) => log.status === 'error'),
        key_missing: run.keyMissing,
        provider: 'tff_superlig',
        week,
        result: out,
        logs: run.logs.map(({ params: _params, ...log }) => log),
        quota: run.quota,
      });
    }

    if (action === 'week') {
      const requestedWeek = asInt(body.week);
      if (requestedWeek == null || requestedWeek < 1 || requestedWeek > 34) {
        return json(400, { error: 'week_required' });
      }
      const rejected = denied(await requireAdmin('sports.manage', 'week', { week: requestedWeek }));
      if (rejected) return rejected;
      const settings = (await rpc<TffPlan>('sports_tff_worker_plan', { p_commit: false, p_force: [] })) as TffPlan;
      const run = new Run('admin_week', deadline - 5_000, settings.base_url || DEFAULT_BASE);
      run.reserve = settings.quota_reserve ?? 100;
      const result = await runWeek(run, requestedWeek, 'backfill');
      // Hafta taraması aktif haftayı değiştirmez; yalnızca anlık görüntüyü tazeler.
      await report(run, null);
      return json(200, {
        ok: result !== null,
        key_missing: run.keyMissing,
        provider: 'tff_superlig',
        week: requestedWeek,
        result,
        logs: run.logs.map(({ params: _params, ...log }) => log),
        quota: run.quota,
      });
    }

    if (action === 'test' || action === 'status') {
      const rejected = denied(await requireAdmin('sports.view', action));
      if (rejected) return rejected;
      const settings = (await rpc<TffPlan>('sports_tff_worker_plan', { p_commit: false, p_force: [] })) as TffPlan;
      const run = new Run('admin_test', deadline, settings.base_url || DEFAULT_BASE);
      run.reserve = settings.quota_reserve ?? 100;
      if (run.keyMissing) {
        await report(run, null, 'TFF_SUPERLIG_API_KEY secret tanımlı değil');
        return json(200, { ok: false, key_missing: true, provider: 'tff_superlig' });
      }
      const payload = await run.get('status', 'fiktur', null);
      await report(run, weekFromPayload(payload), payload ? undefined : 'provider_unreachable');
      const last = run.logs.at(-1);
      return json(200, {
        ok: payload !== null,
        provider: 'tff_superlig',
        week: weekFromPayload(payload),
        match_count: asInt(payload?.mac_sayisi),
        quota_limit: run.quota.limit ?? null,
        quota_remaining: run.quota.remaining ?? null,
        latency_ms: last?.duration_ms ?? null,
        error: payload ? null : last?.error ?? 'unknown',
      });
    }

    return json(400, { error: 'unknown_action' });
  } catch (error) {
    return json(500, { error: 'worker_failed', detail: sanitizeError(String(error)) });
  }
});
