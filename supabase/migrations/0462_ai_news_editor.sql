-- 0462 — AI Haber Editörü: yetkili editörlerin DeepSeek destekli haber
-- araştırması, doğrulama, yazım ve revizyonlu taslak yönetimi.
--
-- Tasarım notları:
--   * Otomatik AI Haber Merkezi'nden (ai_news_*) ayrıdır: bu sistem insan
--     editörün tetiklediği, kuyruğa alınan araştırma işleri ve editör
--     taslakları üretir. Ortak olan tek şey kaynak kütüphanesi
--     (ai_news_sources) ve DeepSeek altyapısıdır.
--   * Tüm tablolar RLS ile doğrudan erişime kapalıdır; istemci yalnızca
--     SECURITY DEFINER RPC'ler üzerinden çalışır.
--   * DeepSeek anahtarı hiçbir RPC'de dönmez; tüm AI çağrıları
--     `ai-news-editor` edge function'ında yapılır.
--   * Görsel indirilmez: araştırma yalnızca metin (DeepSeek search/fetch)
--     üzerinden yürür; haber görseli taşımaz.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Yetki: 'news.editor' izni + admin rolüne bağlama
-- ---------------------------------------------------------------------------
insert into public.admin_permissions (code, description_tr) values
  ('news.editor', 'AI Haber Editörü çalışma alanını kullanma (araştırma, taslak, revizyon)')
on conflict (code) do update set description_tr = excluded.description_tr;

insert into public.admin_role_permissions (role_key, permission_code)
select v.role_key, v.permission_code
from (values
  ('admin', 'news.editor')
) as v(role_key, permission_code)
where exists (select 1 from public.roles r where r.key = v.role_key)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. Kaynak kütüphanesine editör kapsamı
-- ---------------------------------------------------------------------------
alter table public.ai_news_sources
  add column if not exists editor_category text,
  add column if not exists editor_enabled boolean not null default true;

-- ---------------------------------------------------------------------------
-- 3. Tablolar
-- ---------------------------------------------------------------------------
create table if not exists public.ai_editor_settings (
  id                     boolean primary key default true check (id),
  enabled                boolean not null default true,
  composer_icon_enabled  boolean not null default true,
  default_instruction    text,
  writing_style          text,
  default_body_format    text not null default 'auto'
                           check (default_body_format in ('auto', 'short', 'standard', 'extended')),
  default_language       text not null default 'tr',
  source_display_mode    text not null default 'card'
                           check (source_display_mode in ('card', 'inline', 'both')),
  min_sources_per_article integer not null default 2 check (min_sources_per_article between 0 and 10),
  max_sources_per_article integer not null default 6 check (max_sources_per_article between 1 and 12),
  max_articles_per_job   integer not null default 3 check (max_articles_per_job between 1 and 5),
  max_searches_per_job   integer not null default 4 check (max_searches_per_job between 1 and 8),
  research_categories    text[] not null default '{}'::text[],
  quick_instructions     jsonb not null default '[]'::jsonb,
  max_active_jobs_per_user integer not null default 2 check (max_active_jobs_per_user between 1 and 5),
  daily_jobs_per_user    integer not null default 20 check (daily_jobs_per_user between 1 and 100),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  updated_by             uuid references public.profiles (id) on delete set null
);

insert into public.ai_editor_settings (id) values (true) on conflict (id) do nothing;

-- Kullanıcı bazlı editör izinleri. Rol tabanlı izinler (news.editor /
-- news.manage) ve yayıncı hesabı ayrıca kabul edilir; bu tablo yalnızca
-- adminin tek tek açtığı hesapları tutar.
create table if not exists public.ai_editor_grants (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  can_use     boolean not null default true,
  note        text,
  granted_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  revoked_by  uuid references public.profiles (id) on delete set null
);

create table if not exists public.ai_editor_jobs (
  id            uuid primary key default gen_random_uuid(),
  requested_by  uuid not null references public.profiles (id) on delete cascade,
  kind          text not null default 'custom'
                  check (kind in ('category', 'custom', 'article_refresh')),
  category_slug text,
  query         text,
  instruction   text,
  article_id    uuid,
  status        text not null default 'queued'
                  check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  stats         jsonb not null default '{}'::jsonb,
  error         text,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  heartbeat_at  timestamptz,
  finished_at   timestamptz
);

create index if not exists ai_editor_jobs_owner_idx
  on public.ai_editor_jobs (requested_by, created_at desc);
create index if not exists ai_editor_jobs_status_idx
  on public.ai_editor_jobs (status, created_at desc) where status in ('queued', 'running');

create table if not exists public.ai_editor_articles (
  id                  uuid primary key default gen_random_uuid(),
  job_id              uuid references public.ai_editor_jobs (id) on delete set null,
  owner_id            uuid not null references public.profiles (id) on delete cascade,
  dedupe_key          text,
  title               text not null,
  subtitle            text,
  spot                text not null default '',
  lead                text,
  body                text not null default '',
  social_copy         text,
  seo_title           text,
  seo_description     text,
  category_slug       text,
  category_name       text,
  district            text,
  event_date          date,
  body_format         text,
  language            text not null default 'tr',
  status              text not null default 'draft'
                        check (status in (
                          'draft', 'edited', 'liked', 'publish_ready',
                          'rejected', 'published', 'archived'
                        )),
  quality_score       numeric(4,3) not null default 0,
  risk_level          text not null default 'B' check (risk_level in ('A', 'B', 'C')),
  verification        jsonb not null default '{}'::jsonb,
  independent_sources integer not null default 0,
  source_count        integer not null default 0,
  word_count          integer not null default 0,
  current_version     integer not null default 1,
  revision_count      integer not null default 1,
  post_id             uuid references public.posts (id) on delete set null,
  shared_at           timestamptz,
  published_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Aynı olay için ikinci taslak üretilmez; silinen kayıt dedupe'i serbest bırakır.
create unique index if not exists ai_editor_articles_dedupe_uidx
  on public.ai_editor_articles (dedupe_key)
  where dedupe_key is not null and dedupe_key <> '';

create index if not exists ai_editor_articles_owner_idx
  on public.ai_editor_articles (owner_id, status, created_at desc);
create index if not exists ai_editor_articles_status_idx
  on public.ai_editor_articles (status, created_at desc);

create table if not exists public.ai_editor_article_sources (
  id            bigserial primary key,
  article_id    uuid not null references public.ai_editor_articles (id) on delete cascade,
  url           text not null,
  domain        text not null,
  title         text,
  role          text not null default 'supporting'
                  check (role in ('primary', 'supporting', 'official')),
  kind          text not null default 'trusted_media',
  excerpt       text,
  published_at  timestamptz,
  fetched_ok    boolean not null default false,
  fetch_error   text,
  position      integer not null default 0,
  created_at    timestamptz not null default now(),
  unique (article_id, url)
);

create index if not exists ai_editor_article_sources_article_idx
  on public.ai_editor_article_sources (article_id, position);

create table if not exists public.ai_editor_revisions (
  id          uuid primary key default gen_random_uuid(),
  article_id  uuid not null references public.ai_editor_articles (id) on delete cascade,
  version     integer not null,
  snapshot    jsonb not null,
  instruction text,
  source      text not null default 'manual'
                check (source in ('ai', 'manual', 'restore', 'system')),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (article_id, version)
);

create index if not exists ai_editor_revisions_article_idx
  on public.ai_editor_revisions (article_id, version desc);

create table if not exists public.ai_editor_actions (
  id         bigserial primary key,
  actor_id   uuid references public.profiles (id) on delete set null,
  job_id     uuid,
  article_id uuid,
  action     text not null,
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists ai_editor_actions_article_idx
  on public.ai_editor_actions (article_id, created_at desc);
create index if not exists ai_editor_actions_created_idx
  on public.ai_editor_actions (created_at desc);

-- ---------------------------------------------------------------------------
-- 4. RLS: doğrudan erişim kapalı, yalnızca definer RPC'ler
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'ai_editor_settings', 'ai_editor_grants', 'ai_editor_jobs',
    'ai_editor_articles', 'ai_editor_article_sources',
    'ai_editor_revisions', 'ai_editor_actions'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

grant usage, select on sequence public.ai_editor_article_sources_id_seq to service_role;
grant usage, select on sequence public.ai_editor_actions_id_seq to service_role;

drop trigger if exists ai_editor_settings_set_updated_at on public.ai_editor_settings;
create trigger ai_editor_settings_set_updated_at
  before update on public.ai_editor_settings
  for each row execute function public.set_updated_at();

drop trigger if exists ai_editor_articles_set_updated_at on public.ai_editor_articles;
create trigger ai_editor_articles_set_updated_at
  before update on public.ai_editor_articles
  for each row execute function public.set_updated_at();

-- ===========================================================================
-- 5. Erişim kontrolü
-- ===========================================================================
-- Bir kullanıcının editör erişimi: özellik açık + (news.manage | news.editor
-- | kullanıcı bazlı grant | yayıncı hesabı). news.manage her zaman geçer
-- (özellik kapalıyken bile yönetim mümkün olsun diye).
create or replace function public.ai_editor_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_settings public.ai_editor_settings%rowtype;
  v_manage boolean := false;
  v_editor_perm boolean := false;
  v_grant boolean := false;
  v_publisher boolean := false;
  v_enabled boolean := true;
  v_base boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object('allowed', false, 'reason', 'not_authenticated');
  end if;

  select * into v_settings from public.ai_editor_settings where id;
  v_enabled := coalesce(v_settings.enabled, true);

  begin
    v_manage := public.has_permission('news.manage');
    v_editor_perm := public.has_permission('news.editor');
  exception when others then
    v_manage := false;
    v_editor_perm := false;
  end;

  select exists (
    select 1 from public.ai_editor_grants g
    where g.user_id = v_uid and g.can_use and g.revoked_at is null
  ) into v_grant;

  select exists (
    select 1 from public.ai_news_settings s
    where s.id and s.publisher_user_id = v_uid
  ) into v_publisher;

  v_base := v_manage or v_editor_perm or v_grant or v_publisher;

  return jsonb_build_object(
    'allowed', v_base and (v_enabled or v_manage),
    'can_manage', v_manage,
    'is_publisher', v_publisher,
    'via_grant', v_grant,
    'via_permission', v_editor_perm or v_manage,
    'feature_enabled', v_enabled,
    'composer_icon', v_base and (v_enabled or v_manage)
      and coalesce(v_settings.composer_icon_enabled, true)
  );
end;
$$;

revoke all on function public.ai_editor_access() from public, anon;
grant execute on function public.ai_editor_access() to authenticated, service_role;

-- İç koruma: RPC gövdelerinde erişim zorunlu kılar.
create or replace function public.ai_editor_require()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_access jsonb;
begin
  v_access := public.ai_editor_access();
  if coalesce((v_access ->> 'allowed')::boolean, false) is not true then
    raise exception 'ai_editor_forbidden' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

revoke all on function public.ai_editor_require() from public, anon, authenticated;
grant execute on function public.ai_editor_require() to service_role;

-- manage gerektiren iç kontrol (admin RPC'leri tz_admin_require kullanır).
create or replace function public.ai_editor_can_manage()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return coalesce((public.ai_editor_access() ->> 'can_manage')::boolean, false);
end;
$$;

revoke all on function public.ai_editor_can_manage() from public, anon, authenticated;
grant execute on function public.ai_editor_can_manage() to service_role;

-- ===========================================================================
-- 6. Editörün okuduğu genel ayarlar (hassas alan içermez)
-- ===========================================================================
create or replace function public.ai_editor_public_settings()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_settings public.ai_editor_settings%rowtype;
begin
  select * into v_settings from public.ai_editor_settings where id;

  return jsonb_build_object(
    'enabled', coalesce(v_settings.enabled, true),
    'composer_icon', coalesce(v_settings.composer_icon_enabled, true),
    'default_instruction', v_settings.default_instruction,
    'writing_style', v_settings.writing_style,
    'default_body_format', v_settings.default_body_format,
    'default_language', v_settings.default_language,
    'source_display_mode', v_settings.source_display_mode,
    'min_sources_per_article', v_settings.min_sources_per_article,
    'max_sources_per_article', v_settings.max_sources_per_article,
    'max_articles_per_job', v_settings.max_articles_per_job,
    'research_categories', coalesce(to_jsonb(v_settings.research_categories), '[]'::jsonb),
    'quick_instructions', coalesce(v_settings.quick_instructions, '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'slug', c.slug, 'name', c.name_tr, 'priority', c.priority
      ) order by c.sort_order)
      from public.ai_news_categories c
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ai_editor_public_settings() from public, anon;
grant execute on function public.ai_editor_public_settings() to authenticated;

-- ===========================================================================
-- 7. Kaynak listesi (editör görünümü: yalnızca etkin kaynaklar)
-- ===========================================================================
create or replace function public.ai_editor_sources()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'domain', s.domain::text, 'kind', s.kind,
        'editor_category', s.editor_category, 'reliability', s.reliability,
        'last_checked_at', s.last_checked_at, 'last_error', s.last_error,
        'feed_kind', s.feed_kind
      ) order by s.kind, s.name)
      from public.ai_news_sources s
      where s.active and s.editor_enabled
    ), '[]'::jsonb),
    'total_active', (
      select count(*)::int from public.ai_news_sources s
      where s.active and s.editor_enabled
    )
  );
end;
$$;

revoke all on function public.ai_editor_sources() from public, anon;
grant execute on function public.ai_editor_sources() to authenticated;

-- ===========================================================================
-- 8. Araştırma işleri — kullanıcı tarafı
-- ===========================================================================
create or replace function public.ai_editor_job_create(
  p_kind text,
  p_category_slug text default null,
  p_query text default null,
  p_instruction text default null,
  p_article_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_settings public.ai_editor_settings%rowtype;
  v_kind text := coalesce(nullif(p_kind, ''), 'custom');
  v_query text := left(btrim(coalesce(p_query, '')), 400);
  v_instruction text := left(btrim(coalesce(p_instruction, '')), 600);
  v_category text := nullif(btrim(coalesce(p_category_slug, '')), '');
  v_active integer;
  v_today integer;
  v_id uuid;
begin
  if v_kind not in ('category', 'custom', 'article_refresh') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  if v_kind = 'category' then
    if v_category is null then
      raise exception 'category_required' using errcode = '22023';
    end if;
    if not exists (select 1 from public.ai_news_categories c where c.slug = v_category) then
      raise exception 'invalid_category' using errcode = '22023';
    end if;
    -- Kapalı kategoriler reddedilir (boş liste = tümü açık).
    select * into v_settings from public.ai_editor_settings where id;
    if coalesce(array_length(v_settings.research_categories, 1), 0) > 0
       and not (v_category = any (v_settings.research_categories)) then
      raise exception 'category_disabled' using errcode = '22023';
    end if;
  elsif v_kind = 'custom' then
    if char_length(v_query) < 3 then
      raise exception 'query_required' using errcode = '22023';
    end if;
  else
    -- article_refresh: mevcut makaleye bağlı yeni araştırma.
    if p_article_id is null then
      raise exception 'article_required' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.ai_editor_articles a
      where a.id = p_article_id and a.owner_id = v_uid
    ) and not public.ai_editor_can_manage() then
      raise exception 'article_not_found' using errcode = 'P0002';
    end if;
  end if;

  select * into v_settings from public.ai_editor_settings where id;

  select count(*)::int into v_active
  from public.ai_editor_jobs j
  where j.requested_by = v_uid and j.status in ('queued', 'running');
  if v_active >= coalesce(v_settings.max_active_jobs_per_user, 2) then
    raise exception 'too_many_active_jobs' using errcode = '22023';
  end if;

  select count(*)::int into v_today
  from public.ai_editor_jobs j
  where j.requested_by = v_uid
    and j.created_at >= date_trunc('day', now() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul';
  if v_today >= coalesce(v_settings.daily_jobs_per_user, 20) then
    raise exception 'daily_job_limit' using errcode = '22023';
  end if;

  insert into public.ai_editor_jobs (
    requested_by, kind, category_slug, query, instruction, article_id
  ) values (
    v_uid, v_kind, v_category, v_query, v_instruction, p_article_id
  )
  returning id into v_id;

  insert into public.ai_editor_actions (actor_id, job_id, article_id, action, detail)
  values (v_uid, v_id, p_article_id, 'job.create',
          jsonb_build_object('kind', v_kind, 'category', v_category,
                             'query', left(v_query, 200)));

  return jsonb_build_object('id', v_id, 'status', 'queued');
end;
$$;

revoke all on function public.ai_editor_job_create(text, text, text, text, uuid) from public, anon;
grant execute on function public.ai_editor_job_create(text, text, text, text, uuid) to authenticated;

create or replace function public.ai_editor_job_get(p_job_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_job public.ai_editor_jobs%rowtype;
begin
  select * into v_job from public.ai_editor_jobs where id = p_job_id;
  if not found then
    raise exception 'job_not_found' using errcode = 'P0002';
  end if;
  if v_job.requested_by <> v_uid and not public.ai_editor_can_manage() then
    raise exception 'job_forbidden' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'id', v_job.id, 'kind', v_job.kind, 'category_slug', v_job.category_slug,
    'query', v_job.query, 'instruction', v_job.instruction,
    'article_id', v_job.article_id, 'status', v_job.status,
    'stats', v_job.stats, 'error', v_job.error,
    'created_at', v_job.created_at, 'started_at', v_job.started_at,
    'finished_at', v_job.finished_at,
    'articles', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'status', a.status)
                       order by a.created_at)
      from public.ai_editor_articles a where a.job_id = v_job.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ai_editor_job_get(uuid) from public, anon;
grant execute on function public.ai_editor_job_get(uuid) to authenticated;

create or replace function public.ai_editor_jobs_list(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_all boolean := public.ai_editor_can_manage();
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', j.id, 'kind', j.kind, 'category_slug', j.category_slug,
        'query', j.query, 'instruction', j.instruction,
        'article_id', j.article_id, 'status', j.status,
        'stats', j.stats, 'error', j.error,
        'created_at', j.created_at, 'started_at', j.started_at,
        'finished_at', j.finished_at,
        'articles', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', a.id, 'title', a.title, 'status', a.status
          ) order by a.created_at)
          from (
            select id, title, status, created_at
            from public.ai_editor_articles
            where job_id = j.id
            order by created_at
            limit 10
          ) a
        ), '[]'::jsonb),
        'owner', jsonb_build_object(
          'id', p.id, 'username', p.username::text,
          'display_name', p.display_name
        )
      ) order by j.created_at desc)
      from (
        select * from public.ai_editor_jobs
        where v_all or requested_by = v_uid
        order by created_at desc
        limit v_limit
      ) j
      join public.profiles p on p.id = j.requested_by
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ai_editor_jobs_list(integer) from public, anon;
grant execute on function public.ai_editor_jobs_list(integer) to authenticated;

-- ===========================================================================
-- 9. İş yaşam döngüsü — yalnızca service_role (edge function)
-- ===========================================================================
create or replace function public.ai_editor_job_begin(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job public.ai_editor_jobs%rowtype;
begin
  update public.ai_editor_jobs
     set status = 'running', started_at = coalesce(started_at, now()),
         heartbeat_at = now()
   where id = p_job_id and status = 'queued'
  returning * into v_job;

  if v_job.id is null then
    select * into v_job from public.ai_editor_jobs where id = p_job_id;
    if not found then
      raise exception 'job_not_found' using errcode = 'P0002';
    end if;
    return jsonb_build_object('id', v_job.id, 'status', v_job.status, 'already', true);
  end if;
  return jsonb_build_object('id', v_job.id, 'status', 'running');
end;
$$;

revoke all on function public.ai_editor_job_begin(uuid) from public, anon, authenticated;
grant execute on function public.ai_editor_job_begin(uuid) to service_role;

create or replace function public.ai_editor_job_progress(p_job_id uuid, p_stats jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.ai_editor_jobs
     set stats = stats || coalesce(p_stats, '{}'::jsonb),
         heartbeat_at = now()
   where id = p_job_id and status = 'running';
end;
$$;

revoke all on function public.ai_editor_job_progress(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_editor_job_progress(uuid, jsonb) to service_role;

create or replace function public.ai_editor_job_finish(
  p_job_id uuid,
  p_status text,
  p_stats jsonb default '{}'::jsonb,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_status not in ('completed', 'failed', 'cancelled') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;
  update public.ai_editor_jobs
     set status = p_status,
         stats = stats || coalesce(p_stats, '{}'::jsonb),
         error = left(nullif(p_error, ''), 500),
         finished_at = now(),
         heartbeat_at = now()
   where id = p_job_id and status in ('queued', 'running');
end;
$$;

revoke all on function public.ai_editor_job_finish(uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.ai_editor_job_finish(uuid, text, jsonb, text) to service_role;

-- ===========================================================================
-- 10. Makale oluşturma — yalnızca service_role (edge function yazar)
-- ===========================================================================
create or replace function public.ai_editor_article_create(
  p_job_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job public.ai_editor_jobs%rowtype;
  v_owner uuid;
  v_dedupe text := nullif(btrim(coalesce(p_payload ->> 'dedupe_key', '')), '');
  v_existing uuid;
  v_id uuid;
  v_version integer := 1;
begin
  select * into v_job from public.ai_editor_jobs where id = p_job_id;
  if not found then
    raise exception 'job_not_found' using errcode = 'P0002';
  end if;
  v_owner := v_job.requested_by;

  if v_dedupe is not null then
    select a.id into v_existing
    from public.ai_editor_articles a
    where a.dedupe_key = v_dedupe
    limit 1;
    if v_existing is not null then
      insert into public.ai_editor_actions (actor_id, job_id, article_id, action, detail)
      values (null, p_job_id, v_existing, 'article.duplicate',
              jsonb_build_object('dedupe_key', v_dedupe));
      return jsonb_build_object('id', v_existing, 'duplicate', true);
    end if;
  end if;

  insert into public.ai_editor_articles (
    job_id, owner_id, dedupe_key, title, subtitle, spot, lead, body,
    social_copy, seo_title, seo_description, category_slug, category_name,
    district, event_date, body_format, language, status, quality_score,
    risk_level, verification, independent_sources, source_count, word_count,
    current_version, revision_count
  ) values (
    p_job_id, v_owner, v_dedupe,
    left(coalesce(p_payload ->> 'title', ''), 300),
    left(nullif(p_payload ->> 'subtitle', ''), 300),
    left(coalesce(p_payload ->> 'spot', ''), 1200),
    left(nullif(p_payload ->> 'lead', ''), 2000),
    left(coalesce(p_payload ->> 'body', ''), 12000),
    left(nullif(p_payload ->> 'social_copy', ''), 600),
    left(nullif(p_payload ->> 'seo_title', ''), 120),
    left(nullif(p_payload ->> 'seo_description', ''), 300),
    nullif(p_payload ->> 'category_slug', ''),
    left(nullif(p_payload ->> 'category_name', ''), 120),
    nullif(p_payload ->> 'district', ''),
    nullif(p_payload ->> 'event_date', '')::date,
    nullif(p_payload ->> 'body_format', ''),
    coalesce(nullif(p_payload ->> 'language', ''), 'tr'),
    'draft',
    least(greatest(coalesce((p_payload ->> 'quality_score')::numeric, 0), 0), 1),
    case when p_payload ->> 'risk_level' in ('A', 'B', 'C')
         then p_payload ->> 'risk_level' else 'B' end,
    coalesce(p_payload -> 'verification', '{}'::jsonb),
    greatest(coalesce((p_payload ->> 'independent_sources')::int, 0), 0),
    greatest(coalesce((p_payload ->> 'source_count')::int, 0), 0),
    greatest(coalesce((p_payload ->> 'word_count')::int, 0), 0),
    1, 1
  )
  returning id into v_id;

  -- Kaynaklar
  insert into public.ai_editor_article_sources (
    article_id, url, domain, title, role, kind, excerpt, published_at,
    fetched_ok, fetch_error, position
  )
  select
    v_id,
    left(s ->> 'url', 1000),
    left(coalesce(nullif(s ->> 'domain', ''), 'kaynak'), 200),
    left(nullif(s ->> 'title', ''), 400),
    case when s ->> 'role' in ('primary', 'supporting', 'official')
         then s ->> 'role' else 'supporting' end,
    left(coalesce(nullif(s ->> 'kind', ''), 'trusted_media'), 40),
    left(nullif(s ->> 'excerpt', ''), 3000),
    nullif(s ->> 'published_at', '')::timestamptz,
    coalesce((s ->> 'fetched_ok')::boolean, false),
    left(nullif(s ->> 'fetch_error', ''), 300),
    coalesce((s ->> 'position')::int, 0)
  from jsonb_array_elements(coalesce(p_payload -> 'sources', '[]'::jsonb)) s
  where nullif(s ->> 'url', '') is not null
  on conflict (article_id, url) do nothing;

  -- İlk revizyon: oluşturulan içerik.
  insert into public.ai_editor_revisions (article_id, version, snapshot, instruction, source, created_by)
  select v_id, 1, jsonb_build_object(
    'title', a.title, 'subtitle', a.subtitle, 'spot', a.spot, 'lead', a.lead,
    'body', a.body, 'social_copy', a.social_copy,
    'seo_title', a.seo_title, 'seo_description', a.seo_description,
    'category_slug', a.category_slug, 'district', a.district
  ), 'Oluşturuldu', 'system', v_owner
  from public.ai_editor_articles a where a.id = v_id;

  insert into public.ai_editor_actions (actor_id, job_id, article_id, action, detail)
  values (null, p_job_id, v_id, 'article.create',
          jsonb_build_object('title', left(p_payload ->> 'title', 200),
                             'sources', coalesce((p_payload ->> 'source_count')::int, 0)));

  return jsonb_build_object('id', v_id, 'duplicate', false, 'version', v_version);
end;
$$;

revoke all on function public.ai_editor_article_create(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_editor_article_create(uuid, jsonb) to service_role;

-- Edge function'ın prompt için ihtiyaç duyduğu makale bağlamı.
create or replace function public.ai_editor_article_context(p_article_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_article public.ai_editor_articles%rowtype;
begin
  select * into v_article from public.ai_editor_articles where id = p_article_id;
  if not found then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'id', v_article.id, 'job_id', v_article.job_id, 'owner_id', v_article.owner_id,
    'title', v_article.title, 'subtitle', v_article.subtitle, 'spot', v_article.spot,
    'lead', v_article.lead, 'body', v_article.body, 'social_copy', v_article.social_copy,
    'seo_title', v_article.seo_title, 'seo_description', v_article.seo_description,
    'category_slug', v_article.category_slug, 'category_name', v_article.category_name,
    'district', v_article.district, 'event_date', v_article.event_date,
    'body_format', v_article.body_format, 'language', v_article.language,
    'status', v_article.status, 'current_version', v_article.current_version,
    'revision_count', v_article.revision_count, 'dedupe_key', v_article.dedupe_key,
    'verification', v_article.verification,
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object(
        'url', s.url, 'domain', s.domain, 'title', s.title, 'role', s.role,
        'kind', s.kind, 'excerpt', s.excerpt, 'published_at', s.published_at,
        'fetched_ok', s.fetched_ok
      ) order by s.position, s.id)
      from public.ai_editor_article_sources s where s.article_id = v_article.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ai_editor_article_context(uuid) from public, anon, authenticated;
grant execute on function public.ai_editor_article_context(uuid) to service_role;

-- AI üretimi sonrası makaleyi günceller: önceki sürüm revizyonlara yazılır.
create or replace function public.ai_editor_article_apply_ai(
  p_article_id uuid,
  p_payload jsonb,
  p_instruction text default null,
  p_source text default 'ai'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_article public.ai_editor_articles%rowtype;
  v_version integer;
  v_independent integer;
  v_sources integer;
begin
  select * into v_article from public.ai_editor_articles where id = p_article_id for update;
  if not found then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;
  if v_article.status in ('published', 'archived') then
    raise exception 'article_locked' using errcode = '22023';
  end if;

  -- Eski içeriği revizyon olarak sakla.
  v_version := v_article.current_version + 1;
  insert into public.ai_editor_revisions (article_id, version, snapshot, instruction, source, created_by)
  values (p_article_id, v_article.current_version, jsonb_build_object(
    'title', v_article.title, 'subtitle', v_article.subtitle, 'spot', v_article.spot,
    'lead', v_article.lead, 'body', v_article.body, 'social_copy', v_article.social_copy,
    'seo_title', v_article.seo_title, 'seo_description', v_article.seo_description,
    'category_slug', v_article.category_slug, 'district', v_article.district
  ), left(nullif(p_instruction, ''), 500),
     case when p_source in ('ai', 'manual', 'restore', 'system') then p_source else 'ai' end,
     v_article.owner_id);

  select count(distinct s.domain)::int into v_independent
  from public.ai_editor_article_sources s where s.article_id = p_article_id;
  select count(*)::int into v_sources
  from public.ai_editor_article_sources s where s.article_id = p_article_id;

  update public.ai_editor_articles
     set title = left(coalesce(p_payload ->> 'title', title), 300),
         subtitle = left(nullif(p_payload ->> 'subtitle', ''), 300),
         spot = left(coalesce(p_payload ->> 'spot', spot), 1200),
         lead = left(nullif(p_payload ->> 'lead', ''), 2000),
         body = left(coalesce(p_payload ->> 'body', body), 12000),
         social_copy = left(nullif(p_payload ->> 'social_copy', ''), 600),
         seo_title = left(nullif(p_payload ->> 'seo_title', ''), 120),
         seo_description = left(nullif(p_payload ->> 'seo_description', ''), 300),
         category_slug = coalesce(nullif(p_payload ->> 'category_slug', ''), category_slug),
         category_name = coalesce(nullif(p_payload ->> 'category_name', ''), category_name),
         district = coalesce(nullif(p_payload ->> 'district', ''), district),
         event_date = coalesce(nullif(p_payload ->> 'event_date', '')::date, event_date),
         body_format = coalesce(nullif(p_payload ->> 'body_format', ''), body_format),
         quality_score = least(greatest(
           coalesce((p_payload ->> 'quality_score')::numeric, quality_score), 0), 1),
         risk_level = case when p_payload ->> 'risk_level' in ('A', 'B', 'C')
                           then p_payload ->> 'risk_level' else risk_level end,
         verification = case when p_payload ? 'verification'
                             then p_payload -> 'verification' else verification end,
         independent_sources = greatest(coalesce(v_independent, independent_sources), 0),
         source_count = greatest(coalesce(v_sources, source_count), 0),
         word_count = greatest(coalesce((p_payload ->> 'word_count')::int, word_count), 0),
         current_version = v_version,
         revision_count = revision_count + 1,
         status = case
           when status in ('publish_ready', 'published') then status
           else 'edited'
         end
   where id = p_article_id;

  -- Yeni kaynaklar geldiyse ekle (mevcut URL'ler korunur).
  insert into public.ai_editor_article_sources (
    article_id, url, domain, title, role, kind, excerpt, published_at,
    fetched_ok, fetch_error, position
  )
  select
    p_article_id,
    left(s ->> 'url', 1000),
    left(coalesce(nullif(s ->> 'domain', ''), 'kaynak'), 200),
    left(nullif(s ->> 'title', ''), 400),
    case when s ->> 'role' in ('primary', 'supporting', 'official')
         then s ->> 'role' else 'supporting' end,
    left(coalesce(nullif(s ->> 'kind', ''), 'trusted_media'), 40),
    left(nullif(s ->> 'excerpt', ''), 3000),
    nullif(s ->> 'published_at', '')::timestamptz,
    coalesce((s ->> 'fetched_ok')::boolean, false),
    left(nullif(s ->> 'fetch_error', ''), 300),
    coalesce((s ->> 'position')::int, 0)
  from jsonb_array_elements(coalesce(p_payload -> 'sources', '[]'::jsonb)) s
  where nullif(s ->> 'url', '') is not null
  on conflict (article_id, url) do nothing;

  insert into public.ai_editor_actions (actor_id, article_id, action, detail)
  values (null, p_article_id, 'article.ai_update',
          jsonb_build_object('version', v_version, 'instruction',
                             left(coalesce(p_instruction, ''), 300),
                             'source', p_source));

  return jsonb_build_object('id', p_article_id, 'version', v_version);
end;
$$;

revoke all on function public.ai_editor_article_apply_ai(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.ai_editor_article_apply_ai(uuid, jsonb, text, text) to service_role;

-- Kaynak erişim durumunu işaretler (edge function test sonucu).
create or replace function public.ai_editor_source_mark_checked(
  p_source_id uuid,
  p_ok boolean,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.ai_news_sources
     set last_checked_at = now(),
         last_error = case when p_ok then null else left(coalesce(p_error, 'erişilemedi'), 300) end,
         updated_at = now()
   where id = p_source_id;
end;
$$;

revoke all on function public.ai_editor_source_mark_checked(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.ai_editor_source_mark_checked(uuid, boolean, text) to service_role;

-- ===========================================================================
-- 11. Makale okuma/yazma — kullanıcı tarafı
-- ===========================================================================
create or replace function public.ai_editor_articles_list(
  p_section text default 'drafts',
  p_limit integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_all boolean := public.ai_editor_can_manage();
  v_section text := coalesce(nullif(p_section, ''), 'drafts');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(row_data order by created_at_sort desc) from (
        select
          a.created_at as created_at_sort,
          jsonb_build_object(
            'id', a.id, 'job_id', a.job_id, 'title', a.title,
            'subtitle', a.subtitle, 'spot', a.spot,
            'category_slug', a.category_slug, 'category_name', a.category_name,
            'district', a.district, 'event_date', a.event_date,
            'status', a.status, 'quality_score', a.quality_score,
            'risk_level', a.risk_level, 'verification', a.verification,
            'independent_sources', a.independent_sources,
            'source_count', a.source_count, 'word_count', a.word_count,
            'current_version', a.current_version,
            'revision_count', a.revision_count,
            'post_id', a.post_id, 'shared_at', a.shared_at,
            'published_at', a.published_at, 'created_at', a.created_at,
            'updated_at', a.updated_at,
            'owner', jsonb_build_object(
              'id', p.id, 'username', p.username::text,
              'display_name', p.display_name
            )
          ) as row_data
        from public.ai_editor_articles a
        join public.profiles p on p.id = a.owner_id
        where (v_all or a.owner_id = v_uid)
          and case v_section
            when 'drafts' then a.status = 'draft'
            when 'liked' then a.status = 'liked'
            when 'edited' then a.status = 'edited'
            when 'ready' then a.status = 'publish_ready'
            when 'rejected' then a.status = 'rejected'
            when 'published' then a.status = 'published'
            when 'archived' then a.status = 'archived'
            else a.status <> 'archived'
          end
        order by a.created_at desc
        limit v_limit offset v_offset
      ) sub
    ), '[]'::jsonb),
    'section', v_section
  );
end;
$$;

revoke all on function public.ai_editor_articles_list(text, integer, integer) from public, anon;
grant execute on function public.ai_editor_articles_list(text, integer, integer) to authenticated;

create or replace function public.ai_editor_article_get(p_article_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_all boolean := public.ai_editor_can_manage();
  v_article public.ai_editor_articles%rowtype;
begin
  select * into v_article from public.ai_editor_articles where id = p_article_id;
  if not found then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;
  if v_article.owner_id <> v_uid and not v_all then
    raise exception 'article_forbidden' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'id', v_article.id, 'job_id', v_article.job_id, 'owner_id', v_article.owner_id,
    'title', v_article.title, 'subtitle', v_article.subtitle, 'spot', v_article.spot,
    'lead', v_article.lead, 'body', v_article.body, 'social_copy', v_article.social_copy,
    'seo_title', v_article.seo_title, 'seo_description', v_article.seo_description,
    'category_slug', v_article.category_slug, 'category_name', v_article.category_name,
    'district', v_article.district, 'event_date', v_article.event_date,
    'body_format', v_article.body_format, 'language', v_article.language,
    'status', v_article.status, 'quality_score', v_article.quality_score,
    'risk_level', v_article.risk_level, 'verification', v_article.verification,
    'independent_sources', v_article.independent_sources,
    'source_count', v_article.source_count, 'word_count', v_article.word_count,
    'current_version', v_article.current_version,
    'revision_count', v_article.revision_count,
    'post_id', v_article.post_id, 'shared_at', v_article.shared_at,
    'published_at', v_article.published_at,
    'created_at', v_article.created_at, 'updated_at', v_article.updated_at,
    'can_edit', v_article.status not in ('published', 'archived'),
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'url', s.url, 'domain', s.domain, 'title', s.title,
        'role', s.role, 'kind', s.kind, 'excerpt', s.excerpt,
        'published_at', s.published_at, 'fetched_ok', s.fetched_ok,
        'fetch_error', s.fetch_error, 'position', s.position
      ) order by s.position, s.id)
      from public.ai_editor_article_sources s where s.article_id = v_article.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ai_editor_article_get(uuid) from public, anon;
grant execute on function public.ai_editor_article_get(uuid) to authenticated;

-- Elle düzenleme: yeni revizyon + sürüm artışı.
create or replace function public.ai_editor_article_save(
  p_article_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_all boolean := public.ai_editor_can_manage();
  v_article public.ai_editor_articles%rowtype;
  v_version integer;
begin
  select * into v_article from public.ai_editor_articles where id = p_article_id for update;
  if not found then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;
  if v_article.owner_id <> v_uid and not v_all then
    raise exception 'article_forbidden' using errcode = '42501';
  end if;
  if v_article.status in ('published', 'archived') then
    raise exception 'article_locked' using errcode = '22023';
  end if;

  v_version := v_article.current_version + 1;

  -- Mevcut sürümü revizyon olarak sakla.
  insert into public.ai_editor_revisions (article_id, version, snapshot, instruction, source, created_by)
  values (p_article_id, v_article.current_version, jsonb_build_object(
    'title', v_article.title, 'subtitle', v_article.subtitle, 'spot', v_article.spot,
    'lead', v_article.lead, 'body', v_article.body, 'social_copy', v_article.social_copy,
    'seo_title', v_article.seo_title, 'seo_description', v_article.seo_description,
    'category_slug', v_article.category_slug, 'district', v_article.district
  ), null, 'manual', v_uid);

  update public.ai_editor_articles
     set title = left(coalesce(nullif(p_payload ->> 'title', ''), title), 300),
         subtitle = left(nullif(p_payload ->> 'subtitle', ''), 300),
         spot = left(coalesce(nullif(p_payload ->> 'spot', ''), spot), 1200),
         lead = left(nullif(p_payload ->> 'lead', ''), 2000),
         body = left(coalesce(nullif(p_payload ->> 'body', ''), body), 12000),
         social_copy = left(nullif(p_payload ->> 'social_copy', ''), 600),
         seo_title = left(nullif(p_payload ->> 'seo_title', ''), 120),
         seo_description = left(nullif(p_payload ->> 'seo_description', ''), 300),
         category_slug = coalesce(nullif(p_payload ->> 'category_slug', ''), category_slug),
         category_name = coalesce(nullif(p_payload ->> 'category_name', ''), category_name),
         district = coalesce(nullif(p_payload ->> 'district', ''), district),
         current_version = v_version,
         revision_count = revision_count + 1,
         status = case
           when status in ('publish_ready', 'published') then status
           else 'edited'
         end
   where id = p_article_id;

  insert into public.ai_editor_actions (actor_id, article_id, action, detail)
  values (v_uid, p_article_id, 'article.edit',
          jsonb_build_object('version', v_version));

  return jsonb_build_object('id', p_article_id, 'version', v_version);
end;
$$;

revoke all on function public.ai_editor_article_save(uuid, jsonb) from public, anon;
grant execute on function public.ai_editor_article_save(uuid, jsonb) to authenticated;

-- Durum aksiyonları.
create or replace function public.ai_editor_article_action(
  p_article_id uuid,
  p_action text,
  p_note text default null,
  p_post_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_all boolean := public.ai_editor_can_manage();
  v_article public.ai_editor_articles%rowtype;
  v_next text;
begin
  select * into v_article from public.ai_editor_articles where id = p_article_id;
  if not found then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;
  if v_article.owner_id <> v_uid and not v_all then
    raise exception 'article_forbidden' using errcode = '42501';
  end if;

  v_next := case p_action
    when 'like' then 'liked'
    when 'unlike' then 'draft'
    when 'reject' then 'rejected'
    when 'restore' then 'draft'
    when 'ready' then 'publish_ready'
    when 'unready' then 'draft'
    when 'archive' then 'archived'
    when 'unarchive' then 'draft'
    when 'mark_published' then 'published'
    else null
  end;

  if v_next is null and p_action <> 'delete' then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  if p_action = 'delete' then
    insert into public.ai_editor_actions (actor_id, article_id, action, detail)
    values (v_uid, p_article_id, 'article.delete',
            jsonb_build_object('title', left(v_article.title, 200)));
    delete from public.ai_editor_articles where id = p_article_id;
    return jsonb_build_object('id', p_article_id, 'deleted', true);
  end if;

  update public.ai_editor_articles
     set status = v_next,
         post_id = case when p_action = 'mark_published'
                        then coalesce(p_post_id, post_id) else post_id end,
         published_at = case when p_action = 'mark_published'
                              then coalesce(published_at, now()) else published_at end,
         shared_at = case when p_action = 'mark_published'
                           then coalesce(shared_at, now()) else shared_at end
   where id = p_article_id;

  insert into public.ai_editor_actions (actor_id, article_id, action, detail)
  values (v_uid, p_article_id, 'article.action.' || p_action,
          jsonb_build_object('from', v_article.status, 'to', v_next,
                             'note', left(coalesce(p_note, ''), 300),
                             'post_id', p_post_id));

  return jsonb_build_object('id', p_article_id, 'status', v_next);
end;
$$;

revoke all on function public.ai_editor_article_action(uuid, text, text, uuid) from public, anon;
grant execute on function public.ai_editor_article_action(uuid, text, text, uuid) to authenticated;

-- Revizyon listesi.
create or replace function public.ai_editor_revisions_list(p_article_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_all boolean := public.ai_editor_can_manage();
begin
  if not exists (
    select 1 from public.ai_editor_articles a
    where a.id = p_article_id and (v_all or a.owner_id = v_uid)
  ) then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id, 'version', r.version, 'snapshot', r.snapshot,
        'instruction', r.instruction, 'source', r.source,
        'created_by', r.created_by, 'created_at', r.created_at
      ) order by r.version desc)
      from public.ai_editor_revisions r where r.article_id = p_article_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ai_editor_revisions_list(uuid) from public, anon;
grant execute on function public.ai_editor_revisions_list(uuid) to authenticated;

-- Eski sürüme dönüş: snapshot yeni sürüm olarak uygulanır.
create or replace function public.ai_editor_revision_restore(
  p_article_id uuid,
  p_revision_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_all boolean := public.ai_editor_can_manage();
  v_article public.ai_editor_articles%rowtype;
  v_revision public.ai_editor_revisions%rowtype;
  v_version integer;
begin
  select * into v_article from public.ai_editor_articles where id = p_article_id for update;
  if not found then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;
  if v_article.owner_id <> v_uid and not v_all then
    raise exception 'article_forbidden' using errcode = '42501';
  end if;
  if v_article.status in ('published', 'archived') then
    raise exception 'article_locked' using errcode = '22023';
  end if;

  select * into v_revision from public.ai_editor_revisions
  where id = p_revision_id and article_id = p_article_id;
  if not found then
    raise exception 'revision_not_found' using errcode = 'P0002';
  end if;

  v_version := v_article.current_version + 1;

  insert into public.ai_editor_revisions (article_id, version, snapshot, instruction, source, created_by)
  values (p_article_id, v_article.current_version, jsonb_build_object(
    'title', v_article.title, 'subtitle', v_article.subtitle, 'spot', v_article.spot,
    'lead', v_article.lead, 'body', v_article.body, 'social_copy', v_article.social_copy,
    'seo_title', v_article.seo_title, 'seo_description', v_article.seo_description,
    'category_slug', v_article.category_slug, 'district', v_article.district
  ), null, 'manual', v_uid);

  update public.ai_editor_articles
     set title = left(coalesce(v_revision.snapshot ->> 'title', title), 300),
         subtitle = left(nullif(v_revision.snapshot ->> 'subtitle', ''), 300),
         spot = left(coalesce(v_revision.snapshot ->> 'spot', spot), 1200),
         lead = left(nullif(v_revision.snapshot ->> 'lead', ''), 2000),
         body = left(coalesce(v_revision.snapshot ->> 'body', body), 12000),
         social_copy = left(nullif(v_revision.snapshot ->> 'social_copy', ''), 600),
         seo_title = left(nullif(v_revision.snapshot ->> 'seo_title', ''), 120),
         seo_description = left(nullif(v_revision.snapshot ->> 'seo_description', ''), 300),
         category_slug = coalesce(nullif(v_revision.snapshot ->> 'category_slug', ''), category_slug),
         district = coalesce(nullif(v_revision.snapshot ->> 'district', ''), district),
         current_version = v_version,
         revision_count = revision_count + 1,
         status = case when status in ('publish_ready', 'published') then status else 'edited' end
   where id = p_article_id;

  insert into public.ai_editor_actions (actor_id, article_id, action, detail)
  values (v_uid, p_article_id, 'article.restore',
          jsonb_build_object('from_version', v_revision.version, 'to_version', v_version));

  return jsonb_build_object('id', p_article_id, 'version', v_version);
end;
$$;

revoke all on function public.ai_editor_revision_restore(uuid, uuid) from public, anon;
grant execute on function public.ai_editor_revision_restore(uuid, uuid) to authenticated;

-- Gönderi alanına aktarım öncesi: makaleyi "paylaşıma hazır" olarak işaretler.
-- Yayınlama her zaman kullanıcının kendi gönderi akışıyla olur; bu RPC post
-- oluşturmaz, yalnızca iş akışı durumunu günceller.
create or replace function public.ai_editor_article_share_mark(p_article_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.ai_editor_require();
  v_all boolean := public.ai_editor_can_manage();
begin
  update public.ai_editor_articles
     set shared_at = now()
   where id = p_article_id
     and (v_all or owner_id = v_uid);
  if not found then
    raise exception 'article_not_found' using errcode = 'P0002';
  end if;
  return jsonb_build_object('id', p_article_id, 'shared_at', now());
end;
$$;

revoke all on function public.ai_editor_article_share_mark(uuid) from public, anon;
grant execute on function public.ai_editor_article_share_mark(uuid) to authenticated;

-- ===========================================================================
-- 12. Admin RPC'leri
-- ===========================================================================
create or replace function public.admin_ai_editor_settings_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', false);
  v_settings public.ai_editor_settings%rowtype;
begin
  select * into v_settings from public.ai_editor_settings where id;
  return jsonb_build_object(
    'enabled', coalesce(v_settings.enabled, true),
    'composer_icon_enabled', coalesce(v_settings.composer_icon_enabled, true),
    'default_instruction', v_settings.default_instruction,
    'writing_style', v_settings.writing_style,
    'default_body_format', v_settings.default_body_format,
    'default_language', v_settings.default_language,
    'source_display_mode', v_settings.source_display_mode,
    'min_sources_per_article', v_settings.min_sources_per_article,
    'max_sources_per_article', v_settings.max_sources_per_article,
    'max_articles_per_job', v_settings.max_articles_per_job,
    'max_searches_per_job', v_settings.max_searches_per_job,
    'research_categories', coalesce(to_jsonb(v_settings.research_categories), '[]'::jsonb),
    'quick_instructions', coalesce(v_settings.quick_instructions, '[]'::jsonb),
    'max_active_jobs_per_user', v_settings.max_active_jobs_per_user,
    'daily_jobs_per_user', v_settings.daily_jobs_per_user,
    'updated_at', v_settings.updated_at
  );
end;
$$;

revoke all on function public.admin_ai_editor_settings_get() from public, anon, authenticated;
grant execute on function public.admin_ai_editor_settings_get() to authenticated;

create or replace function public.admin_ai_editor_settings_save(
  p_payload jsonb,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', true);
  v_categories text[];
begin
  if p_payload ? 'research_categories' then
    select coalesce(array_agg(x), '{}'::text[]) into v_categories
    from jsonb_array_elements_text(coalesce(p_payload -> 'research_categories', '[]'::jsonb)) x
    where nullif(btrim(x), '') is not null;
  end if;

  update public.ai_editor_settings
     set enabled = coalesce((p_payload ->> 'enabled')::boolean, enabled),
         composer_icon_enabled = coalesce((p_payload ->> 'composer_icon_enabled')::boolean, composer_icon_enabled),
         default_instruction = left(nullif(p_payload ->> 'default_instruction', ''), 600),
         writing_style = left(nullif(p_payload ->> 'writing_style', ''), 1200),
         default_body_format = case when p_payload ->> 'default_body_format' in ('auto', 'short', 'standard', 'extended')
                                     then p_payload ->> 'default_body_format' else default_body_format end,
         default_language = coalesce(nullif(p_payload ->> 'default_language', ''), default_language),
         source_display_mode = case when p_payload ->> 'source_display_mode' in ('card', 'inline', 'both')
                                     then p_payload ->> 'source_display_mode' else source_display_mode end,
         min_sources_per_article = least(greatest(coalesce((p_payload ->> 'min_sources_per_article')::int, min_sources_per_article), 0), 10),
         max_sources_per_article = least(greatest(coalesce((p_payload ->> 'max_sources_per_article')::int, max_sources_per_article), 1), 12),
         max_articles_per_job = least(greatest(coalesce((p_payload ->> 'max_articles_per_job')::int, max_articles_per_job), 1), 5),
         max_searches_per_job = least(greatest(coalesce((p_payload ->> 'max_searches_per_job')::int, max_searches_per_job), 1), 8),
         research_categories = coalesce(v_categories, research_categories),
         quick_instructions = coalesce(p_payload -> 'quick_instructions', quick_instructions),
         max_active_jobs_per_user = least(greatest(coalesce((p_payload ->> 'max_active_jobs_per_user')::int, max_active_jobs_per_user), 1), 5),
         daily_jobs_per_user = least(greatest(coalesce((p_payload ->> 'daily_jobs_per_user')::int, daily_jobs_per_user), 1), 100),
         updated_by = v_admin,
         updated_at = now()
   where id;

  insert into public.ai_editor_actions (actor_id, action, detail)
  values (v_admin, 'admin.settings.save',
          jsonb_build_object('reason', left(coalesce(p_reason, ''), 300),
                             'keys', (select jsonb_agg(k) from jsonb_object_keys(p_payload) k)));

  return public.admin_ai_editor_settings_get();
end;
$$;

revoke all on function public.admin_ai_editor_settings_save(jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_ai_editor_settings_save(jsonb, text) to authenticated;

-- Yetki listesi: tek-tek grant'ler + rol/yayıncı tabanlı editörler.
create or replace function public.admin_ai_editor_grants_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', false);
begin
  return jsonb_build_object(
    'grants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', g.user_id,
        'username', p.username::text,
        'display_name', p.display_name,
        'avatar_path', p.avatar_path,
        'can_use', g.can_use,
        'note', g.note,
        'granted_by', g.granted_by,
        'created_at', g.created_at,
        'revoked_at', g.revoked_at
      ) order by g.created_at desc)
      from public.ai_editor_grants g
      join public.profiles p on p.id = g.user_id
    ), '[]'::jsonb),
    'role_editors', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', u.user_id,
        'username', p.username::text,
        'display_name', p.display_name,
        'avatar_path', p.avatar_path,
        'via', u.via,
        'role_key', u.role_key
      ) order by p.username)
      from (
        select distinct a.user_id, 'role'::text as via, a.role_key
        from public.user_role_assignments a
        join public.admin_role_permissions rp on rp.role_key = a.role_key
        where rp.permission_code in ('news.editor', 'news.manage')
          and (a.expires_at is null or a.expires_at > now())
        union
        select s.publisher_user_id, 'publisher'::text, null::text
        from public.ai_news_settings s where s.id and s.publisher_user_id is not null
      ) u
      join public.profiles p on p.id = u.user_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_ai_editor_grants_list() from public, anon, authenticated;
grant execute on function public.admin_ai_editor_grants_list() to authenticated;

create or replace function public.admin_ai_editor_grant_set(
  p_user_id uuid,
  p_can_use boolean,
  p_note text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', true);
begin
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;

  insert into public.ai_editor_grants (user_id, can_use, note, granted_by, revoked_at, revoked_by)
  values (p_user_id, coalesce(p_can_use, true), left(nullif(p_note, ''), 300),
          v_admin, case when coalesce(p_can_use, true) then null else now() end,
          case when coalesce(p_can_use, true) then null else v_admin end)
  on conflict (user_id) do update
    set can_use = excluded.can_use,
        note = excluded.note,
        granted_by = excluded.granted_by,
        revoked_at = excluded.revoked_at,
        revoked_by = excluded.revoked_by,
        updated_at = now();

  insert into public.ai_editor_actions (actor_id, action, detail)
  values (v_admin, 'admin.grant.set',
          jsonb_build_object('user_id', p_user_id, 'can_use', p_can_use,
                             'reason', left(coalesce(p_reason, ''), 300)));

  return jsonb_build_object('user_id', p_user_id, 'can_use', p_can_use);
end;
$$;

revoke all on function public.admin_ai_editor_grant_set(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.admin_ai_editor_grant_set(uuid, boolean, text, text) to authenticated;

-- Kaynak yönetimi (editör kapsamı): ai_news_sources üzerinde editor_* alanları.
create or replace function public.admin_ai_editor_sources_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', false);
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'domain', s.domain::text, 'kind', s.kind,
        'active', s.active, 'editor_enabled', s.editor_enabled,
        'editor_category', s.editor_category, 'reliability', s.reliability,
        'feed_url', s.feed_url, 'feed_kind', s.feed_kind,
        'scope_kind', s.scope_kind,
        'last_checked_at', s.last_checked_at, 'last_error', s.last_error,
        'notes_tr', s.notes_tr
      ) order by s.editor_enabled desc, s.active desc, s.name)
      from public.ai_news_sources s
    ), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(distinct s.editor_category order by s.editor_category)
      from public.ai_news_sources s
      where s.editor_category is not null and s.editor_category <> ''
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_ai_editor_sources_list() from public, anon, authenticated;
grant execute on function public.admin_ai_editor_sources_list() to authenticated;

create or replace function public.admin_ai_editor_source_save(
  p_id uuid,
  p_payload jsonb,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', true);
  v_id uuid;
  v_domain extensions.citext := lower(btrim(coalesce(p_payload ->> 'domain', '')));
  v_editor_category text := nullif(btrim(coalesce(p_payload ->> 'editor_category', '')), '');
begin
  if p_id is null then
    -- Yeni kaynak: temel alanlar zorunlu.
    if coalesce(btrim(p_payload ->> 'name', ''), '') = ''
       or v_domain !~ '^[a-z0-9.-]+\.[a-z]{2,}$' then
      raise exception 'invalid_source' using errcode = '22023';
    end if;
    insert into public.ai_news_sources (
      name, domain, kind, active, reliability, notes_tr,
      editor_category, editor_enabled
    ) values (
      left(btrim(p_payload ->> 'name'), 160), v_domain,
      case when p_payload ->> 'kind' in ('official', 'trusted_media', 'unknown', 'low_trust')
           then p_payload ->> 'kind' else 'unknown' end,
      coalesce((p_payload ->> 'active')::boolean, true),
      least(greatest(coalesce((p_payload ->> 'reliability')::numeric, 0.5), 0), 1),
      left(nullif(p_payload ->> 'notes_tr', ''), 600),
      v_editor_category,
      coalesce((p_payload ->> 'editor_enabled')::boolean, true)
    )
    on conflict (domain) do update
      set editor_category = excluded.editor_category,
          editor_enabled = excluded.editor_enabled,
          updated_at = now()
    returning id into v_id;
  else
    update public.ai_news_sources
       set editor_category = v_editor_category,
           editor_enabled = coalesce((p_payload ->> 'editor_enabled')::boolean, editor_enabled),
           name = coalesce(nullif(btrim(p_payload ->> 'name', ''), ''), name),
           kind = case when p_payload ->> 'kind' in ('official', 'trusted_media', 'unknown', 'low_trust')
                       then p_payload ->> 'kind' else kind end,
           reliability = least(greatest(coalesce((p_payload ->> 'reliability')::numeric, reliability), 0), 1),
           notes_tr = coalesce(nullif(p_payload ->> 'notes_tr', ''), notes_tr),
           updated_at = now()
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'source_not_found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.ai_editor_actions (actor_id, action, detail)
  values (v_admin, 'admin.source.save',
          jsonb_build_object('source_id', v_id, 'reason',
                             left(coalesce(p_reason, ''), 300)));

  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.admin_ai_editor_source_save(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.admin_ai_editor_source_save(uuid, jsonb, text) to authenticated;

-- İstatistikler: iş/makale sayıları + editör maliyeti.
create or replace function public.admin_ai_editor_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', false);
begin
  return jsonb_build_object(
    'jobs_total', (select count(*)::int from public.ai_editor_jobs),
    'jobs_running', (select count(*)::int from public.ai_editor_jobs where status in ('queued', 'running')),
    'jobs_today', (select count(*)::int from public.ai_editor_jobs
                   where created_at >= date_trunc('day', now() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul'),
    'articles_total', (select count(*)::int from public.ai_editor_articles),
    'articles_by_status', coalesce((
      select jsonb_object_agg(status, cnt) from (
        select status, count(*)::int as cnt from public.ai_editor_articles group by status
      ) s
    ), '{}'::jsonb),
    'revisions_total', (select count(*)::int from public.ai_editor_revisions),
    'grants_active', (select count(*)::int from public.ai_editor_grants where can_use and revoked_at is null),
    'sources_editor_enabled', (select count(*)::int from public.ai_news_sources where active and editor_enabled),
    'cost_usd_30d', coalesce((
      select sum(cost_usd) from public.ai_news_cost_logs
      where note like 'ai_editor%' and created_at >= now() - interval '30 days'
    ), 0),
    'cost_usd_total', coalesce((
      select sum(cost_usd) from public.ai_news_cost_logs
      where note like 'ai_editor%'
    ), 0)
  );
end;
$$;

revoke all on function public.admin_ai_editor_stats() from public, anon, authenticated;
grant execute on function public.admin_ai_editor_stats() to authenticated;
