-- 0254: Multi-City AI Haber Merkezi
--
-- Mevcut Trabzon haber pipeline'ı 6 Karadeniz şehrine parametrik olarak
-- genişletilir. DeepSeek, RSS, dedupe, lisans, review queue ve yayın kapıları
-- aynen korunur; şehir boyutu şu noktalara eklenir:
--   * ai_news_search_topics.city_slug  -> şehir bazlı arama konuları
--   * ai_news_runs.city_slug           -> çalışma hangi şehir için
--   * ai_news_search_results.city_slug -> sonucun ait olduğu şehir
--   * ai_news_events.city_id/city_slug/district_id -> olayın şehir bağı
--   * ai_news_city_state               -> şehir başına çalışma takvimi
--   * ai_news_sources.scope_kind + ai_news_source_cities -> kaynak kapsamı
--   * cities.news_enabled              -> şehir bazlı haber anahtarı

begin;

-- ---------------------------------------------------------------------------
-- 1. Şehir bayrakları ve çalışma takvimi
-- ---------------------------------------------------------------------------
alter table public.cities
  add column if not exists news_enabled boolean not null default false;

update public.cities set news_enabled = true
where slug in ('trabzon', 'rize', 'giresun', 'ordu', 'artvin', 'gumushane');

create table if not exists public.ai_news_city_state (
  city_id          uuid primary key references public.cities (id) on delete cascade,
  enabled          boolean not null default true,
  interval_minutes integer not null default 60 check (interval_minutes between 5 and 1440),
  next_run_at      timestamptz not null default now(),
  last_run_at      timestamptz,
  last_run_id      uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

alter table public.ai_news_city_state enable row level security;

insert into public.ai_news_city_state (city_id, interval_minutes, next_run_at)
select c.id,
       case when c.slug = 'trabzon' then 15 else 60 end,
       now() + (row_number() over (order by c.slug) * interval '7 minutes')
from public.cities c
where c.slug in ('trabzon', 'rize', 'giresun', 'ordu', 'artvin', 'gumushane')
on conflict (city_id) do nothing;

-- Trabzon mevcut 15 dakikalık cadence'ini korur; diğer şehirler saatte bir
-- sırayla çalışır. Takvim ai_news_tick içinde next_run_at ile yönetilir.

-- ---------------------------------------------------------------------------
-- 2. Arama konularına şehir boyutu + yeni şehir konuları
-- ---------------------------------------------------------------------------
alter table public.ai_news_search_topics
  add column if not exists city_slug text not null default 'trabzon';

update public.ai_news_search_topics set city_slug = 'trabzon' where city_slug is null;

create index if not exists ai_news_topics_city_idx
  on public.ai_news_search_topics (city_slug, active, priority desc, last_used_at nulls first);

-- Şehir geneli ve resmî konular (ilçe konuları aşağıda districts'ten üretilir).
insert into public.ai_news_search_topics (query, kind, city_slug, priority) values
  ('Rize son dakika haber', 'general', 'rize', 100),
  ('Rize gündem', 'general', 'rize', 92),
  ('Rize belediye duyuru', 'official', 'rize', 90),
  ('Rize Valiliği açıklama', 'official', 'rize', 90),
  ('Rize spor haber', 'sport', 'rize', 62),
  ('Rize turizm haber', 'category', 'rize', 60),
  ('Giresun son dakika haber', 'general', 'giresun', 100),
  ('Giresun gündem', 'general', 'giresun', 92),
  ('Giresun belediye duyuru', 'official', 'giresun', 90),
  ('Giresun Valiliği açıklama', 'official', 'giresun', 90),
  ('Giresun spor haber', 'sport', 'giresun', 62),
  ('Giresun turizm haber', 'category', 'giresun', 60),
  ('Ordu son dakika haber', 'general', 'ordu', 100),
  ('Ordu gündem', 'general', 'ordu', 92),
  ('Ordu belediye duyuru', 'official', 'ordu', 90),
  ('Ordu Valiliği açıklama', 'official', 'ordu', 90),
  ('Ordu spor haber', 'sport', 'ordu', 62),
  ('Ordu turizm haber', 'category', 'ordu', 60),
  ('Artvin son dakika haber', 'general', 'artvin', 100),
  ('Artvin gündem', 'general', 'artvin', 92),
  ('Artvin belediye duyuru', 'official', 'artvin', 90),
  ('Artvin Valiliği açıklama', 'official', 'artvin', 90),
  ('Artvin turizm haber', 'category', 'artvin', 62),
  ('Gümüşhane son dakika haber', 'general', 'gumushane', 100),
  ('Gümüşhane gündem', 'general', 'gumushane', 92),
  ('Gümüşhane belediye duyuru', 'official', 'gumushane', 90),
  ('Gümüşhane Valiliği açıklama', 'official', 'gumushane', 90),
  ('Gümüşhane turizm haber', 'category', 'gumushane', 60)
on conflict (query) do update
  set kind = excluded.kind,
      city_slug = excluded.city_slug,
      priority = excluded.priority;

-- Tüm ilçe konuları: "{Şehir} {İlçe} haber" (Merkez dahil tek anlamlı).
insert into public.ai_news_search_topics (query, kind, city_slug, priority)
select c.name || ' ' || d.name || ' haber', 'district', c.slug, 55
from public.districts d
join public.cities c on c.id = d.city_id
where c.slug in ('rize', 'giresun', 'ordu', 'artvin', 'gumushane')
on conflict (query) do update
  set kind = excluded.kind,
      city_slug = excluded.city_slug,
      priority = excluded.priority;

-- ---------------------------------------------------------------------------
-- 3. Kaynak kapsamı: şehir/district/bölge/ulusal + çok-şehir bağlantısı
-- ---------------------------------------------------------------------------
alter table public.ai_news_sources
  add column if not exists scope_kind text not null default 'city'
    check (scope_kind in ('city', 'district', 'regional', 'national'));

create table if not exists public.ai_news_source_cities (
  source_id uuid not null references public.ai_news_sources (id) on delete cascade,
  city_id   uuid not null references public.cities (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (source_id, city_id)
);

alter table public.ai_news_source_cities enable row level security;

-- Mevcut resmî Trabzon kaynakları Trabzon'a bağlanır; ulusal kurumlar
-- (MGM, AFAD) tüm şehirlere hizmet verir.
insert into public.ai_news_source_cities (source_id, city_id)
select s.id, c.id
from public.ai_news_sources s
join public.cities c on c.slug = 'trabzon'
where s.domain in ('trabzon.gov.tr', 'trabzon.bel.tr', 'trabzonspor.org.tr')
on conflict do nothing;

update public.ai_news_sources
   set scope_kind = 'national'
 where domain in ('mgm.gov.tr', 'afad.gov.tr');

-- ---------------------------------------------------------------------------
-- 4. Olay, sonuç ve çalışma tablolarına şehir boyutu
-- ---------------------------------------------------------------------------
alter table public.ai_news_events
  add column if not exists city_id uuid references public.cities (id) on delete set null,
  add column if not exists city_slug text not null default 'trabzon',
  add column if not exists district_id bigint references public.districts (id) on delete set null;

alter table public.ai_news_search_results
  add column if not exists city_slug text not null default 'trabzon';

alter table public.ai_news_runs
  add column if not exists city_slug text not null default 'trabzon';

create index if not exists ai_news_events_city_idx
  on public.ai_news_events (city_slug, status, created_at desc);

update public.ai_news_events e
   set city_id = c.id
  from public.cities c
 where c.slug = e.city_slug and e.city_id is null;

update public.ai_news_events e
   set district_id = d.id
  from public.districts d
 where d.city_id = e.city_id
   and e.district_id is null
   and lower(d.name) = lower(btrim(coalesce(e.district, '')));

-- ---------------------------------------------------------------------------
-- 5. Şehir metin eşleşmesi: Trabzon için mevcut regex (yer adları dahil),
--    diğer şehirler için şehir + ilçe adları (tam kelime, Türkçe katlama).
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_city_text_match(p_city_slug text, p_text text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_slug text := coalesce(nullif(p_city_slug, ''), 'trabzon');
  v_city public.cities%rowtype;
  v_folded text;
  v_district record;
  v_name text;
begin
  if v_slug = 'trabzon' then
    return public.ai_news_is_trabzon_text(p_text);
  end if;

  select * into v_city from public.cities where slug = v_slug;
  if not found then
    return false;
  end if;

  -- Küçük harf + Türkçe karakter katlama; "Gümüşhane"/"gumushane" ikisi de yakalanır.
  v_folded := lower(translate(
    coalesce(p_text, ''),
    'çğıöşüÇĞİÖŞÜâîûÂÎÛ',
    'cgiosuCGIOSUaiuAIU'
  ));

  v_name := lower(translate(v_city.name, 'çğıöşüÇĞİÖŞÜâîûÂÎÛ', 'cgiosuCGIOSUaiuAIU'));
  if v_folded ~ ('\m' || v_name || '\M') then
    return true;
  end if;

  for v_district in
    select d.name
    from public.districts d
    where d.city_id = v_city.id
  loop
    v_name := lower(translate(v_district.name, 'çğıöşüÇĞİÖŞÜâîûÂÎÛ', 'cgiosuCGIOSUaiuAIU'));
    if v_name <> '' and v_folded ~ ('\m' || v_name || '\M') then
      return true;
    end if;
  end loop;

  return false;
end;
$$;

revoke all on function public.ai_news_city_text_match(text, text) from public, anon, authenticated;
grant execute on function public.ai_news_city_text_match(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Konu seçimi şehir parametreli
-- ---------------------------------------------------------------------------
drop function if exists public.ai_news_pick_topics(integer);

create or replace function public.ai_news_pick_topics(p_limit integer, p_city_slug text default 'trabzon')
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'query', x.query, 'kind', x.kind, 'priority', x.priority
  ) order by (x.kind = 'official') desc, x.last_used_at nulls first, x.priority desc), '[]'::jsonb)
  from (
    select t.id, t.query, t.kind, t.priority, t.last_used_at
    from (
      select t.*,
             row_number() over (
               partition by t.kind
               order by t.priority desc, t.last_used_at nulls first
             ) as kind_rank
      from public.ai_news_search_topics t
      where t.active
        and t.city_slug = coalesce(nullif(p_city_slug, ''), 'trabzon')
    ) t
    where t.kind_rank = 1
    order by (t.kind = 'official') desc, t.last_used_at nulls first, t.priority desc
    limit least(greatest(coalesce(p_limit, 3), 1), 10)
  ) x;
$$;

revoke all on function public.ai_news_pick_topics(integer, text) from public, anon, authenticated;
grant execute on function public.ai_news_pick_topics(integer, text) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Çalışma başlangıcı: şehir bağlamı + şehir konuları
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_run_begin(p_trigger text default 'cron', p_city_slug text default 'trabzon')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.ai_news_settings%rowtype;
  v_run public.ai_news_runs%rowtype;
  v_busy public.ai_news_runs%rowtype;
  v_topics jsonb;
  v_quota jsonb;
  v_budget jsonb;
  v_publisher jsonb;
  v_city_slug text := coalesce(nullif(p_city_slug, ''), 'trabzon');
  v_city public.cities%rowtype;
  v_city_info jsonb;
  v_districts jsonb;
begin
  select * into v_settings from public.ai_news_settings where id for update;

  if v_settings.enabled is not true then
    return jsonb_build_object('skipped', 'disabled');
  end if;

  select * into v_city from public.cities where slug = v_city_slug;
  if not found or v_city.news_enabled is not true then
    return jsonb_build_object('skipped', 'city_disabled', 'city', v_city_slug);
  end if;

  -- Yarım kalmış çalışmaları temizle (12 dakikadan eski heartbeat).
  update public.ai_news_runs r
     set status = 'failed',
         finished_at = now(),
         error = coalesce(r.error, 'stale_run_timeout')
   where r.status = 'running'
     and r.heartbeat_at < now() - interval '12 minutes';

  select * into v_busy
  from public.ai_news_runs r
  where r.status = 'running'
  limit 1;

  if found then
    return jsonb_build_object('skipped', 'busy', 'run_id', v_busy.id);
  end if;

  v_budget := public.ai_news_budget_status();
  if (v_budget ->> 'exhausted')::boolean then
    return jsonb_build_object('skipped', 'budget_exhausted', 'budget', v_budget);
  end if;

  begin
    insert into public.ai_news_runs (trigger, status, city_slug)
    values (coalesce(nullif(p_trigger, ''), 'cron'), 'running', v_city_slug)
    returning * into v_run;
  exception
    when unique_violation then
      return jsonb_build_object('skipped', 'busy');
  end;

  update public.ai_news_city_state
     set last_run_at = now(), last_run_id = v_run.id, updated_at = now()
   where city_id = v_city.id;

  v_topics := public.ai_news_pick_topics(v_settings.max_searches_per_run, v_city_slug);

  v_quota := public.ai_news_quota_status();

  select case when p.id is null then null else jsonb_build_object(
    'id', p.id, 'username', p.username, 'display_name', p.display_name,
    'is_verified', p.is_verified, 'avatar_path', p.avatar_path
  ) end
  into v_publisher
  from public.profiles p
  where p.id = coalesce(
    v_settings.publisher_user_id,
    (select pr.id from public.profiles pr where pr.username = v_settings.publisher_username)
  );

  select coalesce(jsonb_agg(d.name order by d.name), '[]'::jsonb)
    into v_districts
    from public.districts d
   where d.city_id = v_city.id;

  v_city_info := jsonb_build_object(
    'id', v_city.id,
    'slug', v_city.slug,
    'name', v_city.name,
    'districts', v_districts
  );

  return jsonb_build_object(
    'run_id', v_run.id,
    'city', v_city_info,
    'settings', jsonb_build_object(
      'max_events_per_run', v_settings.max_events_per_run,
      'max_article_age_hours', v_settings.max_article_age_hours,
      'min_quality_score', v_settings.min_quality_score,
      'duplicate_title_threshold', v_settings.duplicate_title_threshold,
      'min_media_match', v_settings.min_media_match,
      'fast_model', v_settings.fast_model,
      'reasoning_model', v_settings.reasoning_model,
      'auto_publish_enabled', v_settings.auto_publish_enabled,
      'dry_run', v_settings.dry_run,
      'price_input_per_m', v_settings.price_input_per_m,
      'price_output_per_m', v_settings.price_output_per_m,
      'price_search_per_call', v_settings.price_search_per_call,
      'price_fetch_per_call', v_settings.price_fetch_per_call,
      'notify_enabled', v_settings.notify_enabled
    ),
    'topics', v_topics,
    'quota', v_quota,
    'budget', v_budget,
    'publisher', v_publisher
  );
end;
$$;

revoke all on function public.ai_news_run_begin(text, text) from public, anon, authenticated;
grant execute on function public.ai_news_run_begin(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 8. Sonuç kaydı: şehir boyutu + şehir metin eşleşmesi
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_record_results(
  p_run_id uuid,
  p_query text,
  p_results jsonb,
  p_source text default 'search'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_settings public.ai_news_settings%rowtype;
  v_url text;
  v_norm text;
  v_domain text;
  v_kind text;
  v_published timestamptz;
  v_content text;
  v_hash text;
  v_relevant boolean;
  v_fresh boolean;
  v_status text;
  v_final_status text;
  v_reason text;
  v_id bigint;
  v_ignored integer := 0;
  v_new integer := 0;
  v_total integer := 0;
  v_city_slug text := 'trabzon';
begin
  select * into v_settings from public.ai_news_settings where id;

  select coalesce(r.city_slug, 'trabzon') into v_city_slug
  from public.ai_news_runs r where r.id = p_run_id;
  v_city_slug := coalesce(v_city_slug, 'trabzon');

  if jsonb_typeof(coalesce(p_results, 'null'::jsonb)) <> 'array' then
    raise exception 'invalid_results' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_results)
  loop
    v_total := v_total + 1;
    begin
      v_url := btrim(coalesce(v_item ->> 'url', ''));
      v_norm := public.ai_news_normalize_url(v_url);
    exception
      when others then
        continue;
    end;

    v_domain := public.ai_news_domain(v_url);
    if v_domain = '' or v_domain !~ '\.' then
      continue;
    end if;

    v_kind := public.ai_news_domain_kind(v_domain);
    v_content := left(coalesce(
      nullif(v_item ->> 'content', ''),
      nullif(v_item ->> 'summary', ''),
      ''
    ), 60000);
    v_hash := md5(coalesce(v_item ->> 'title', '') || '|' || v_content);
    begin
      v_published := nullif(v_item ->> 'date', '')::timestamptz;
    exception
      when others then
        v_published := null;
    end;
    v_relevant := public.ai_news_city_text_match(
      v_city_slug,
      coalesce(v_item ->> 'title', '') || ' ' || coalesce(v_item ->> 'summary', '') || ' ' || v_content
    );
    v_fresh := v_published is null
      or v_published > now() - make_interval(hours => v_settings.max_article_age_hours);

    if v_kind = 'low_trust' then
      v_status := 'ignored';
      v_reason := 'low_trust_source';
    elsif not v_relevant then
      v_status := 'ignored';
      v_reason := 'not_city_relevant';
    elsif not v_fresh then
      v_status := 'ignored';
      v_reason := 'too_old';
    else
      v_status := 'new';
      v_reason := null;
    end if;

    insert into public.ai_news_search_results (
      run_id, query, title, url, normalized_url, source_domain, source_kind,
      site_name, snippet, summary, content, content_hash, published_at,
      rerank_score, status, ignore_reason, fetched_via, city_slug
    ) values (
      p_run_id, left(p_query, 200),
      left(coalesce(nullif(v_item ->> 'title', ''), v_norm), 400),
      v_url, v_norm, v_domain, v_kind,
      left(nullif(v_item ->> 'site_name', ''), 160),
      left(v_item ->> 'snippet', 1200),
      left(v_item ->> 'summary', 5000),
      nullif(v_content, ''),
      case when v_content = '' then null else v_hash end,
      v_published,
      case
        when coalesce(v_item ->> 'rerank_score', '') ~ '^-?[0-9.]+$'
          then least(greatest((v_item ->> 'rerank_score')::numeric, 0), 99)
        else null
      end,
      v_status, v_reason, coalesce(nullif(p_source, ''), 'search'), v_city_slug
    )
    on conflict (normalized_url) do update
      set run_id = excluded.run_id,
          city_slug = excluded.city_slug,
          content = coalesce(nullif(excluded.content, ''), public.ai_news_search_results.content),
          content_hash = coalesce(excluded.content_hash, public.ai_news_search_results.content_hash),
          summary = coalesce(excluded.summary, public.ai_news_search_results.summary),
          published_at = coalesce(excluded.published_at, public.ai_news_search_results.published_at),
          source_kind = excluded.source_kind,
          rerank_score = coalesce(excluded.rerank_score, public.ai_news_search_results.rerank_score),
          status = case
            when public.ai_news_search_results.status in ('classified', 'duplicate', 'rejected')
              then public.ai_news_search_results.status
            else excluded.status
          end,
          ignore_reason = case
            when public.ai_news_search_results.status in ('classified', 'duplicate', 'rejected')
              then public.ai_news_search_results.ignore_reason
            else excluded.ignore_reason
          end
    returning id, status into v_id, v_final_status;

    if coalesce(v_final_status, v_status) = 'ignored' then
      v_ignored := v_ignored + 1;
    else
      v_new := v_new + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'total', v_total,
    'new', v_new,
    'ignored', v_ignored
  );
end;
$$;

revoke all on function public.ai_news_record_results(uuid, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.ai_news_record_results(uuid, text, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Aday seçimi: yalnızca çalışmanın şehrine ait sonuçlar
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_candidates(
  p_run_id uuid,
  p_limit integer default 3
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 3), 1), 5);
  v_city_slug text := 'trabzon';
begin
  select coalesce(r.city_slug, 'trabzon') into v_city_slug
  from public.ai_news_runs r where r.id = p_run_id;
  v_city_slug := coalesce(v_city_slug, 'trabzon');

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id,
        'title', x.title,
        'url', x.url,
        'source_domain', x.source_domain,
        'source_kind', x.source_kind,
        'snippet', x.snippet,
        'summary', x.summary,
        'content', left(coalesce(nullif(x.content, ''), x.summary, x.snippet, ''), 20000),
        'published_at', x.published_at,
        'query', x.query
      ) order by x.current_run desc, x.rerank_score desc nulls last, x.id)
      from (
        select *,
               (r.run_id = p_run_id) as current_run
        from public.ai_news_search_results r
        where r.status = 'new'
          and coalesce(r.city_slug, 'trabzon') = v_city_slug
          and coalesce(nullif(r.content, ''), r.summary, r.snippet, '') <> ''
          -- Bu çalışmanın sonuçları önceliklidir; ardından aynı şehrin bekleyen havuzu.
          and (
            r.run_id = p_run_id
            or r.created_at > now() - interval '3 days'
          )
        order by current_run desc, r.rerank_score desc nulls last, r.id desc
        limit v_limit
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.ai_news_candidates(uuid, integer) from public, anon, authenticated;
grant execute on function public.ai_news_candidates(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 10. Olay upsert: şehir + ilçe kimliği, şehir kapsamlı dedupe
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_event_upsert(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_settings public.ai_news_settings%rowtype;
  v_result_id bigint;
  v_title text := btrim(coalesce(p_payload ->> 'title', ''));
  v_norm text;
  v_category text;
  v_district text;
  v_event_date date;
  v_summary text;
  v_risk text;
  v_city_slug text := coalesce(nullif(p_payload ->> 'city_slug', ''), 'trabzon');
  v_city_id uuid;
  v_district_id bigint;
  v_result public.ai_news_search_results%rowtype;
  v_event public.ai_news_events%rowtype;
  v_existing_id uuid;
  v_new_id uuid;
  v_key text;
begin
  if v_title = '' then
    raise exception 'title_required' using errcode = '22023';
  end if;

  select * into v_settings from public.ai_news_settings where id;

  select c.id into v_city_id from public.cities c where c.slug = v_city_slug;
  if v_city_id is null then
    v_city_slug := 'trabzon';
    select c.id into v_city_id from public.cities c where c.slug = 'trabzon';
  end if;

  v_result_id := nullif(p_payload ->> 'result_id', '')::bigint;
  if v_result_id is not null then
    select * into v_result from public.ai_news_search_results where id = v_result_id;
  end if;

  v_category := nullif(btrim(coalesce(p_payload ->> 'category_slug', '')), '');
  if v_category is not null and not exists (
    select 1 from public.ai_news_categories c where c.slug = v_category
  ) then
    v_category := 'diger';
  end if;

  v_district := nullif(btrim(coalesce(p_payload ->> 'district', '')), '');
  if v_district is not null and v_city_id is not null then
    select d.id into v_district_id
    from public.districts d
    where d.city_id = v_city_id
      and lower(d.name) = lower(v_district)
    limit 1;
  end if;
  v_event_date := nullif(p_payload ->> 'event_date', '')::date;
  v_summary := left(nullif(btrim(coalesce(p_payload ->> 'summary', '')), ''), 1200);
  v_risk := upper(coalesce(nullif(p_payload ->> 'risk_level', ''), 'B'));
  if v_risk not in ('A', 'B', 'C') then
    v_risk := 'B';
  end if;

  v_norm := public.ai_news_title_fingerprint(v_title);
  v_key := md5(v_norm || '|' || coalesce(v_district, '') || '|' || coalesce(v_event_date::text, '') || '|' || v_city_slug);

  -- Aynı olayı yakala: başlık benzerliği + aynı şehir + aynı ilçe + 7 gün penceresi.
  -- Şehirler arası aynı başlıklı haberler ayrı olay sayılır.
  select e.id into v_existing_id
  from public.ai_news_events e
  where e.first_seen_at > now() - interval '7 days'
    and coalesce(e.city_slug, 'trabzon') = v_city_slug
    and coalesce(e.district, '') = coalesce(v_district, '')
    and (
      e.event_key = v_key
      or similarity(e.normalized_title, v_norm) >= v_settings.duplicate_title_threshold
    )
  order by similarity(e.normalized_title, v_norm) desc
  limit 1;

  if v_existing_id is not null then
    update public.ai_news_events
       set last_seen_at = now(),
           summary = coalesce(summary, v_summary),
           risk_level = case
             when risk_level = 'C' or v_risk = 'C' then 'C'
             when risk_level = 'B' or v_risk = 'B' then 'B'
             else 'A'
           end
     where id = v_existing_id
    returning * into v_event;

    if v_result.id is not null then
      perform public.ai_news_result_mark(v_result.id, 'duplicate', v_existing_id, 'same_event');
      perform public.ai_news_evidence_add(v_existing_id, jsonb_build_object(
        'url', v_result.url,
        'title', v_result.title,
        'excerpt', coalesce(v_result.summary, v_result.snippet),
        'content', coalesce(v_result.content, ''),
        'source_kind', v_result.source_kind,
        'fetched_via', v_result.fetched_via,
        'facts', coalesce(p_payload -> 'facts', '{}'::jsonb)
      ));
    end if;

    return jsonb_build_object(
      'event_id', v_event.id,
      'created', false,
      'status', v_event.status,
      'primary_source', v_event.primary_source,
      'independent_sources', v_event.independent_sources
    );
  end if;

  insert into public.ai_news_events (
    event_key, title, normalized_title, category_slug, district, event_date,
    summary, risk_level, status, confidence, city_id, city_slug, district_id
  ) values (
    v_key, left(v_title, 400), v_norm, v_category, v_district, v_event_date,
    v_summary, v_risk, 'discovered', coalesce((p_payload ->> 'confidence')::numeric, 0),
    v_city_id, v_city_slug, v_district_id
  )
  returning * into v_event;

  v_new_id := v_event.id;

  if v_result.id is not null then
    perform public.ai_news_result_mark(v_result.id, 'classified', v_new_id, null);
    perform public.ai_news_evidence_add(v_new_id, jsonb_build_object(
      'url', v_result.url,
      'title', v_result.title,
      'excerpt', coalesce(v_result.summary, v_result.snippet),
      'content', coalesce(v_result.content, ''),
      'source_kind', v_result.source_kind,
      'fetched_via', v_result.fetched_via,
      'facts', coalesce(p_payload -> 'facts', '{}'::jsonb)
    ));
  end if;

  perform public.ai_news_event_set_status(v_new_id, 'classified');

  select * into v_event from public.ai_news_events where id = v_new_id;

  return jsonb_build_object(
    'event_id', v_event.id,
    'created', true,
    'status', v_event.status,
    'primary_source', v_event.primary_source,
    'independent_sources', v_event.independent_sources
  );
end;
$$;

revoke all on function public.ai_news_event_upsert(jsonb) from public, anon, authenticated;
grant execute on function public.ai_news_event_upsert(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 11. Doğrulama kaydı: şehir bağlantısı kontrolü
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_verification_save(
  p_event_id uuid,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.ai_news_events%rowtype;
  v_draft_id uuid := nullif(p_payload ->> 'draft_id', '')::uuid;
  v_checks jsonb := coalesce(p_payload -> 'checks', '{}'::jsonb);
  v_conflicts jsonb := coalesce(p_payload -> 'conflicts', '[]'::jsonb);
  v_passed boolean := coalesce((p_payload ->> 'passed')::boolean, false);
  v_risk text := upper(coalesce(nullif(p_payload ->> 'risk_level', ''), 'B'));
  v_reasons text[] := '{}'::text[];
  v_auto boolean;
begin
  if v_risk not in ('A', 'B', 'C') then
    v_risk := 'B';
  end if;

  select * into v_event from public.ai_news_events where id = p_event_id for update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  insert into public.ai_news_verification_results (
    event_id, draft_id, checks, conflicts, passed, risk_level, model
  ) values (
    p_event_id, v_draft_id, v_checks, v_conflicts, v_passed, v_risk,
    left(nullif(p_payload ->> 'model', ''), 80)
  );

  -- Yüksek risk asla otomatik yayına düşmez; risk yalnızca yükseltilebilir.
  if v_event.risk_level = 'C' or v_risk = 'C' then
    v_risk := 'C';
  elsif v_event.risk_level = 'B' or v_risk = 'B' then
    v_risk := 'B';
  else
    v_risk := 'A';
  end if;

  if not v_passed then
    v_reasons := array_append(v_reasons, 'verification_failed');
  end if;
  if jsonb_array_length(v_conflicts) > 0 then
    v_reasons := array_append(v_reasons, 'source_conflict');
  end if;
  if v_risk = 'C' then
    v_reasons := array_append(v_reasons, 'high_risk');
  elsif v_risk = 'B' then
    v_reasons := array_append(v_reasons, 'medium_risk');
  end if;
  if not coalesce(v_event.primary_source, false) and coalesce(v_event.independent_sources, 0) < 2 then
    v_reasons := array_append(v_reasons, 'insufficient_independent_sources');
  end if;
  if not public.ai_news_city_text_match(
       coalesce(v_event.city_slug, 'trabzon'),
       v_event.title || ' ' || coalesce(v_event.summary, '')
     ) then
    v_reasons := array_append(v_reasons, 'city_link_unverified');
  end if;
  if v_event.event_date is null then
    v_reasons := array_append(v_reasons, 'event_date_missing');
  end if;

  update public.ai_news_events
     set risk_level = v_risk,
         conflict = jsonb_array_length(v_conflicts) > 0,
         auto_block_reasons = v_reasons,
         confidence = case when v_passed then greatest(confidence, 0.65) else confidence end,
         last_seen_at = now()
   where id = p_event_id;

  if v_risk = 'A' and v_passed and cardinality(v_reasons) = 0 then
    perform public.ai_news_event_set_status(p_event_id, 'verified');
  else
    perform public.ai_news_event_set_status(p_event_id, 'awaiting_review');
  end if;

  select * into v_event from public.ai_news_events where id = p_event_id;

  return jsonb_build_object(
    'event_id', p_event_id,
    'status', v_event.status,
    'risk_level', v_event.risk_level,
    'auto_block_reasons', to_jsonb(v_event.auto_block_reasons),
    'auto_eligible', v_risk = 'A' and v_passed and cardinality(v_reasons) = 0
  );
end;
$$;

revoke all on function public.ai_news_verification_save(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ai_news_verification_save(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 12. Gövde şablonu: şehir adı parametrik
-- ---------------------------------------------------------------------------
drop function if exists public.ai_news_compose_body(text, text, text, text, text, text, boolean, text);

create or replace function public.ai_news_compose_body(
  p_title text,
  p_spot text,
  p_body text,
  p_district text,
  p_category_name text,
  p_sources text,
  p_placeholder boolean,
  p_media_credit text default null,
  p_city_name text default 'Trabzon'
)
returns text
language sql
immutable
set search_path = public
as $$
  select left(
    p_title || E'\n\n' || p_spot || E'\n\n' || p_body
    || E'\n\nKonum: ' || coalesce(nullif(p_district, ''), p_city_name) || ', ' || p_city_name
    || E'\nKategori: ' || coalesce(nullif(p_category_name, ''), p_city_name || ' Gündem')
    || case
         when nullif(btrim(coalesce(p_media_credit, '')), '') is not null
           then E'\nFotoğraf: ' || btrim(p_media_credit)
         else ''
       end
    || case when coalesce(p_sources, '') <> ''
         then E'\nKaynaklar: ' || p_sources else '' end,
    2000
  );
$$;

revoke all on function public.ai_news_compose_body(text, text, text, text, text, text, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.ai_news_compose_body(text, text, text, text, text, text, boolean, text, text)
  to service_role;

-- Yeni 'sehir-gundem' kategorisi: Trabzon dışı şehirlerin gündem kategorisi.
insert into public.ai_news_categories (slug, name_tr, priority, auto_notify, sort_order) values
  ('sehir-gundem', 'Şehir Gündemi', 88, true, 25)
on conflict (slug) do nothing;

-- ---------------------------------------------------------------------------
-- 13. Yayın: post şehri olayın şehrinden gelir
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_publish_event(
  p_event_id uuid,
  p_mode text default 'auto',
  p_actor uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.ai_news_settings%rowtype;
  v_event public.ai_news_events%rowtype;
  v_draft public.ai_news_drafts%rowtype;
  v_media public.ai_news_media_assets%rowtype;
  v_license public.ai_news_media_licenses%rowtype;
  v_category public.ai_news_categories%rowtype;
  v_publisher public.profiles%rowtype;
  v_city_name text := 'Trabzon';
  v_draft_found boolean := false;
  v_publisher_found boolean := false;
  v_media_found boolean := false;
  v_license_found boolean := false;
  v_existing public.ai_news_publications%rowtype;
  v_post_id uuid;
  v_publication_id uuid;
  v_body text;
  v_sources text;
  v_slot integer;
  v_hour integer;
  v_last timestamptz;
  v_day date := public.ai_news_istanbul_day(now());
  v_mode text := case when p_mode = 'manual' then 'manual' else 'auto' end;
  v_placeholder boolean := false;
  v_notified integer := 0;
begin
  select * into v_settings from public.ai_news_settings where id;

  select * into v_event from public.ai_news_events where id = p_event_id for update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  select * into v_existing from public.ai_news_publications where event_id = p_event_id;
  if found then
    return jsonb_build_object(
      'published', true,
      'already_published', true,
      'post_id', v_existing.post_id,
      'publication_id', v_existing.id,
      'status', v_existing.status
    );
  end if;

  if v_event.status not in ('ready', 'awaiting_review', 'verified') then
    raise exception 'event_not_publishable' using errcode = '22023';
  end if;

  select * into v_draft from public.ai_news_drafts
  where event_id = p_event_id and is_current
  order by version desc limit 1;
  v_draft_found := found;

  if not v_draft_found then
    raise exception 'draft_missing' using errcode = '22023';
  end if;

  select * into v_publisher from public.profiles
  where id = coalesce(
    v_settings.publisher_user_id,
    (select p.id from public.profiles p where p.username = v_settings.publisher_username)
  );
  v_publisher_found := found;

  if not v_publisher_found then
    raise exception 'publisher_missing' using errcode = '22023';
  end if;
  if v_publisher.account_status <> 'active' then
    raise exception 'publisher_inactive' using errcode = '22023';
  end if;

  if v_event.city_id is not null then
    select c.name into v_city_name from public.cities c where c.id = v_event.city_id;
    v_city_name := coalesce(v_city_name, 'Trabzon');
  end if;

  if v_mode = 'auto' then
    if v_settings.auto_publish_enabled is not true then
      raise exception 'auto_publish_disabled' using errcode = '22023';
    end if;
    if v_settings.dry_run then
      raise exception 'dry_run_active' using errcode = '22023';
    end if;
    if v_event.risk_level <> 'A' then
      raise exception 'risk_blocked' using errcode = '22023';
    end if;
    if coalesce(v_event.conflict, false) then
      raise exception 'source_conflict' using errcode = '22023';
    end if;
    if cardinality(v_event.auto_block_reasons) > 0 then
      raise exception 'auto_block_reasons' using errcode = '22023';
    end if;
    if not coalesce(v_event.primary_source, false)
       and coalesce(v_event.independent_sources, 0) < 2 then
      raise exception 'insufficient_independent_sources' using errcode = '22023';
    end if;
    if v_draft.quality_score < v_settings.min_quality_score then
      raise exception 'quality_too_low' using errcode = '22023';
    end if;

    -- Yayınları gün içine yay: pencere dışında ve çok sık yayımlama.
    v_hour := extract(hour from (now() at time zone 'Europe/Istanbul'))::integer;
    if v_settings.publish_window_start < v_settings.publish_window_end then
      if v_hour < v_settings.publish_window_start or v_hour >= v_settings.publish_window_end then
        raise exception 'publish_deferred' using errcode = '22023';
      end if;
    elsif v_settings.publish_window_start > v_settings.publish_window_end then
      if v_hour < v_settings.publish_window_start and v_hour >= v_settings.publish_window_end then
        raise exception 'publish_deferred' using errcode = '22023';
      end if;
    end if;

    select max(p.published_at) into v_last
    from public.ai_news_publications p
    where p.mode = 'auto' and p.status = 'published';

    if v_last is not null
       and v_last > now() - make_interval(mins => v_settings.auto_min_gap_minutes) then
      raise exception 'publish_deferred' using errcode = '22023';
    end if;
  end if;

  select * into v_media
  from public.ai_news_media_assets m
  where m.event_id = p_event_id and m.status = 'approved'
  order by m.is_placeholder asc, m.event_match_score desc, m.created_at asc
  limit 1;
  v_media_found := found;

  if v_media_found then
    select * into v_license from public.ai_news_media_licenses where code = v_media.license_code;
    v_license_found := found;

    if not v_media.is_placeholder then
      if not v_license_found or not v_license.is_usable or not v_license.commercial_use then
        raise exception 'media_license_invalid' using errcode = '22023';
      end if;
      if v_license.requires_documentation and v_media.license_reference is null then
        raise exception 'media_license_documentation_missing' using errcode = '22023';
      end if;
      if v_license.attribution_required and v_media.attribution is null then
        raise exception 'media_attribution_missing' using errcode = '22023';
      end if;
      if v_media.event_match_score < v_settings.min_media_match then
        raise exception 'media_event_mismatch' using errcode = '22023';
      end if;
    end if;

    v_placeholder := v_media.is_placeholder;
  end if;

  select * into v_category from public.ai_news_categories
  where slug = coalesce(v_draft.category_slug, v_event.category_slug);

  select coalesce(string_agg(distinct v.source_domain::text, ', '), '')
  into v_sources
  from public.ai_news_evidence v
  where v.event_id = p_event_id;

  v_body := public.ai_news_compose_body(
    v_draft.title, v_draft.spot, v_draft.body,
    coalesce(v_draft.district, v_event.district),
    coalesce(v_category.name_tr, v_city_name || ' Gündem'), v_sources, v_placeholder,
    null, v_city_name
  );

  -- Kota, tüm doğrulamalar geçtikten hemen sonra atomik olarak tüketilir.
  if v_mode = 'auto' then
    v_slot := public.ai_news_quota_reserve(v_day, v_settings.daily_auto_limit);
    if v_slot is null then
      raise exception 'quota_exhausted' using errcode = '22023';
    end if;
  else
    insert into public.ai_news_quota_days (day, manual_published)
    values (v_day, 1)
    on conflict (day) do update
      set manual_published = public.ai_news_quota_days.manual_published + 1,
          updated_at = now();
  end if;

  insert into public.posts (author_id, body, visibility, city)
  values (v_publisher.id, v_body, 'public', v_city_name)
  returning id into v_post_id;

  if v_media_found then
    insert into public.post_media (
      post_id, storage_path, thumbnail_path, media_type, width, height, sort_order
    ) values (
      v_post_id, v_media.storage_path, v_media.thumbnail_path, 'image',
      v_media.width, v_media.height, 0
    );

    update public.ai_news_media_assets
       set status = 'published'
     where id = v_media.id
       and status = 'approved';
  end if;

  insert into public.ai_news_publications (
    event_id, draft_id, post_id, mode, status, published_at
  ) values (
    p_event_id, v_draft.id, v_post_id, v_mode, 'published', now()
  )
  returning id into v_publication_id;

  update public.ai_news_events
     set published_post_id = v_post_id,
         last_seen_at = now()
   where id = p_event_id;

  perform public.ai_news_event_set_status(p_event_id, 'published');

  update public.ai_news_drafts
     set status = 'published'
   where id = v_draft.id;

  update public.ai_news_review_queue
     set state = 'approved',
         resolved_at = now(),
         resolved_by = coalesce(p_actor, v_publisher.id)
   where event_id = p_event_id and state = 'pending';

  insert into public.ai_news_publication_history (publication_id, action, actor_id, details)
  values (
    v_publication_id,
    case when v_mode = 'auto' then 'auto_published' else 'manual_published' end,
    p_actor,
    jsonb_build_object(
      'post_id', v_post_id,
      'city_slug', coalesce(v_event.city_slug, 'trabzon'),
      'risk_level', v_event.risk_level,
      'quality_score', v_draft.quality_score,
      'quota_slot', v_slot,
      'media_placeholder', v_placeholder,
      'media_license', case when v_media_found then v_media.license_code else null end
    )
  );

  insert into public.ai_news_audit_logs (actor_id, action, target_type, target_id, metadata)
  values (
    p_actor,
    case when v_mode = 'auto' then 'news.auto_publish' else 'news.manual_publish' end,
    'ai_news_event',
    p_event_id::text,
    jsonb_build_object(
      'post_id', v_post_id,
      'publisher', v_publisher.username,
      'city_slug', coalesce(v_event.city_slug, 'trabzon'),
      'risk_level', v_event.risk_level,
      'sources', v_event.independent_sources,
      'primary_source', v_event.primary_source
    )
  );

  v_notified := public.ai_news_notify_followers(v_post_id, p_event_id, v_mode);

  return jsonb_build_object(
    'published', true,
    'already_published', false,
    'post_id', v_post_id,
    'publication_id', v_publication_id,
    'publisher', v_publisher.username,
    'city', v_city_name,
    'quota_slot', v_slot,
    'notified', v_notified,
    'media_placeholder', v_placeholder
  );
end;
$$;

revoke all on function public.ai_news_publish_event(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.ai_news_publish_event(uuid, text, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 14. Herkese açık liste: şehir filtresi
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_public_list(
  p_limit integer default 12,
  p_offset integer default 0,
  p_category text default null,
  p_city_slug text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_total integer;
begin
  select count(*) into v_total
  from public.ai_news_publications pub
    join public.posts p on p.id = pub.post_id
    join public.ai_news_drafts d on d.id = pub.draft_id
    join public.ai_news_events e on e.id = pub.event_id
  where pub.status = 'published'
    and p.moderation_status = 'visible'
    and (p_category is null or p_category = '' or coalesce(d.category_slug, e.category_slug) = p_category)
    and (p_city_slug is null or p_city_slug = '' or coalesce(e.city_slug, 'trabzon') = p_city_slug);

  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', x.slug,
    'post_id', x.post_id,
    'title', x.title,
    'spot', x.spot,
    'category_slug', x.category_slug,
    'category_name', x.category_name,
    'district', x.district,
    'city_slug', x.city_slug,
    'city_name', x.city_name,
    'published_at', x.published_at,
    'media_path', x.media_path,
    'media_placeholder', x.media_placeholder
  ) order by x.published_at desc), '[]'::jsonb)
  into v_items
  from (
    select pub.slug, pub.post_id, d.title, d.spot,
           coalesce(d.category_slug, e.category_slug) as category_slug,
           coalesce(c.name_tr, 'Gündem') as category_name,
           coalesce(d.district, e.district) as district,
           coalesce(e.city_slug, 'trabzon') as city_slug,
           coalesce(ct.name, 'Trabzon') as city_name,
           pub.published_at,
           (select m.storage_path from public.ai_news_media_assets m
             where m.event_id = e.id and m.status = 'published'
             order by m.created_at desc limit 1) as media_path,
           coalesce((select m.is_placeholder from public.ai_news_media_assets m
             where m.event_id = e.id and m.status = 'published'
             order by m.created_at desc limit 1), true) as media_placeholder
    from public.ai_news_publications pub
      join public.posts p on p.id = pub.post_id
      join public.ai_news_drafts d on d.id = pub.draft_id
      join public.ai_news_events e on e.id = pub.event_id
      left join public.ai_news_categories c on c.slug = coalesce(d.category_slug, e.category_slug)
      left join public.cities ct on ct.id = e.city_id
    where pub.status = 'published'
      and p.moderation_status = 'visible'
      and (p_category is null or p_category = '' or coalesce(d.category_slug, e.category_slug) = p_category)
      and (p_city_slug is null or p_city_slug = '' or coalesce(e.city_slug, 'trabzon') = p_city_slug)
    order by pub.published_at desc
    limit v_limit offset v_offset
  ) x;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
end;
$$;

revoke all on function public.ai_news_public_list(integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.ai_news_public_list(integer, integer, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 15. Sitemap: şehir bilgisi + şehir haber sayısı
-- ---------------------------------------------------------------------------
drop function if exists public.ai_news_sitemap_urls(integer, integer);

create or replace function public.ai_news_sitemap_urls(
  p_limit integer default 1000,
  p_offset integer default 0
)
returns table (
  post_id uuid,
  slug text,
  title text,
  category_name text,
  city_slug text,
  city_name text,
  published_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, pub.slug, d.title, c.name_tr,
         coalesce(e.city_slug, 'trabzon'), coalesce(ct.name, 'Trabzon'),
         pub.published_at, d.updated_at
  from public.ai_news_publications pub
    join public.posts p on p.id = pub.post_id
    join public.ai_news_drafts d on d.id = pub.draft_id
    join public.ai_news_events e on e.id = pub.event_id
    left join public.ai_news_categories c
      on c.slug = coalesce(d.category_slug, e.category_slug)
    left join public.cities ct on ct.id = e.city_id
  where pub.status = 'published'
    and p.moderation_status = 'visible'
    and pub.slug is not null
  order by pub.published_at desc
  limit least(greatest(coalesce(p_limit, 1000), 1), 20000)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.ai_news_sitemap_urls(integer, integer) from public, anon, authenticated;
grant execute on function public.ai_news_sitemap_urls(integer, integer) to anon, authenticated;

-- Şehir bazlı yayımlanmış haber sayıları: /{şehir}/haberler sayfalarının
-- sitemap'e yalnızca gerçek içerik varken girmesi için.
create or replace function public.ai_news_city_news_counts()
returns table (city_slug text, city_name text, total bigint)
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(e.city_slug, 'trabzon') as city_slug,
         coalesce(ct.name, 'Trabzon') as city_name,
         count(*)::bigint as total
  from public.ai_news_publications pub
    join public.posts p on p.id = pub.post_id
    join public.ai_news_events e on e.id = pub.event_id
    left join public.cities ct on ct.id = e.city_id
  where pub.status = 'published'
    and p.moderation_status = 'visible'
  group by 1, 2
  having count(*) > 0;
$$;

revoke all on function public.ai_news_city_news_counts() from public, anon, authenticated;
grant execute on function public.ai_news_city_news_counts() to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 16. Zamanlayıcı: şehir başına nöbetçi çalışma (round-robin)
-- ---------------------------------------------------------------------------
create or replace function public.ai_news_tick(p_city_slug text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_settings public.ai_news_settings%rowtype;
  v_token text;
  v_response bigint;
  v_budget jsonb;
  v_city record;
  v_interval integer;
  v_next timestamptz;
begin
  select * into v_settings from public.ai_news_settings where id;

  if v_settings.enabled is not true then
    return jsonb_build_object('queued', false, 'reason', 'disabled');
  end if;

  if exists (
    select 1 from public.ai_news_runs r
    where r.status = 'running' and r.heartbeat_at > now() - interval '12 minutes'
  ) then
    return jsonb_build_object('queued', false, 'reason', 'busy');
  end if;

  -- Sırası gelen ilk şehir: elle tetiklemede yalnızca istenen şehir.
  select cs.city_id, c.slug, c.name, cs.interval_minutes, cs.next_run_at
    into v_city
    from public.ai_news_city_state cs
    join public.cities c on c.id = cs.city_id
   where cs.enabled
     and c.news_enabled
     and (p_city_slug is null or c.slug = p_city_slug)
     and (p_city_slug is not null or cs.next_run_at <= now())
   order by cs.next_run_at asc
   limit 1;

  if not found then
    select min(cs.next_run_at) into v_next
    from public.ai_news_city_state cs
    join public.cities c on c.id = cs.city_id
   where cs.enabled and c.news_enabled;

    update public.ai_news_settings
       set next_run_at = coalesce(v_next, now() + interval '15 minutes'),
           last_tick_at = now()
     where id;

    return jsonb_build_object('queued', false, 'reason', 'not_due', 'next_run_at', v_next);
  end if;

  v_budget := public.ai_news_budget_status();
  if (v_budget ->> 'exhausted')::boolean then
    return jsonb_build_object('queued', false, 'reason', 'budget_exhausted', 'budget', v_budget);
  end if;

  select decrypted_secret into v_token
  from vault.decrypted_secrets
  where name = 'ai_news_cron_secret';

  if v_token is null then
    return jsonb_build_object('queued', false, 'reason', 'secret_missing');
  end if;

  -- Şehrin bir sonraki sırası: Trabzon global periyodu kullanır, diğerleri
  -- kendi interval_minutes değerini kullanır.
  v_interval := case
    when v_city.slug = 'trabzon' then v_settings.scan_interval_minutes
    else v_city.interval_minutes
  end;

  update public.ai_news_city_state
     set next_run_at = now() + make_interval(mins => v_interval),
         last_run_at = now(),
         updated_at = now()
   where city_id = v_city.city_id;

  -- Bir sonraki uyanma: etkin şehirlerin en erken next_run_at'i.
  select min(cs.next_run_at) into v_next
  from public.ai_news_city_state cs
  join public.cities c on c.id = cs.city_id
  where cs.enabled and c.news_enabled;

  update public.ai_news_settings
     set next_run_at = coalesce(v_next, now() + interval '15 minutes'),
         last_tick_at = now()
   where id;

  select net.http_post(
    url := rtrim(v_settings.worker_url, '/') || '/functions/v1/ai-news-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-ai-news-token', v_token
    ),
    body := jsonb_build_object('action', 'run', 'trigger', 'cron', 'city_slug', v_city.slug),
    timeout_milliseconds := 150000
  ) into v_response;

  return jsonb_build_object(
    'queued', true,
    'city', v_city.slug,
    'request_id', v_response
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 17. Admin: elle çalıştırma şehir parametreli + panel filtreleri
-- ---------------------------------------------------------------------------
create or replace function public.admin_ai_news_run_now(p_city_slug text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', false);
  v_result jsonb;
begin
  if p_city_slug is not null then
    update public.ai_news_city_state cs
       set next_run_at = now(), updated_at = now()
      from public.cities c
     where c.id = cs.city_id and c.slug = p_city_slug;
  else
    update public.ai_news_settings set next_run_at = now() where id;
  end if;
  v_result := public.ai_news_tick(p_city_slug);

  insert into public.ai_news_audit_logs (actor_id, action, target_type, target_id, metadata)
  values (v_admin, 'news.run.now', 'ai_news', 'run',
          v_result || jsonb_build_object('city_slug', p_city_slug));

  return v_result;
end;
$$;

revoke all on function public.admin_ai_news_run_now(text) from public, anon, authenticated;
grant execute on function public.admin_ai_news_run_now(text) to authenticated;

-- İnceleme listesi: şehir bilgisi + isteğe bağlı şehir filtresi.
drop function if exists public.admin_ai_news_review_list(text, integer, integer);

create or replace function public.admin_ai_news_review_list(
  p_state text default 'pending',
  p_limit integer default 25,
  p_offset integer default 0,
  p_city_slug text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.view', false);
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_state text := coalesce(nullif(p_state, ''), 'pending');
  v_city text := nullif(p_city_slug, '');
begin
  if v_state not in ('pending', 'approved', 'rejected', 'deferred', 'archived', 'all') then
    raise exception 'invalid_state' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'queue_id', q.id,
        'event_id', e.id,
        'title', coalesce(d.title, e.title),
        'spot', d.spot,
        'category_name', c.name_tr,
        'district', coalesce(d.district, e.district),
        'city_slug', coalesce(e.city_slug, 'trabzon'),
        'city_name', coalesce(ct.name, 'Trabzon'),
        'risk_level', e.risk_level,
        'reasons', to_jsonb(q.reasons),
        'priority', q.priority,
        'state', q.state,
        'created_at', q.created_at,
        'resolved_at', q.resolved_at,
        'quality_score', d.quality_score,
        'independent_sources', e.independent_sources,
        'primary_source', e.primary_source,
        'media_placeholder', m.is_placeholder,
        'published_post_id', e.published_post_id
      ) order by q.priority desc, q.created_at desc)
      from (
        select q.*
        from public.ai_news_review_queue q
        join public.ai_news_events e2 on e2.id = q.event_id
        where (v_state = 'all' or q.state = v_state)
          and (v_city is null or coalesce(e2.city_slug, 'trabzon') = v_city)
        order by q.priority desc, q.created_at desc
        limit v_limit offset v_offset
      ) q
        join public.ai_news_events e on e.id = q.event_id
        left join public.ai_news_drafts d on d.id = q.draft_id
        left join public.ai_news_categories c
          on c.slug = coalesce(d.category_slug, e.category_slug)
        left join public.ai_news_media_assets m
          on m.event_id = e.id and m.status in ('approved', 'published')
        left join public.cities ct on ct.id = e.city_id
    ), '[]'::jsonb),
    'total', (
      select count(*)
      from public.ai_news_review_queue q
      join public.ai_news_events e2 on e2.id = q.event_id
      where (v_state = 'all' or q.state = v_state)
        and (v_city is null or coalesce(e2.city_slug, 'trabzon') = v_city)
    )
  );
end;
$$;

revoke all on function public.admin_ai_news_review_list(text, integer, integer, text) from public, anon, authenticated;
grant execute on function public.admin_ai_news_review_list(text, integer, integer, text) to authenticated;

-- Kaynak listesi: kapsam bilgisi + şehir bağlantıları + konu şehirleri.
create or replace function public.admin_ai_news_sources_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.view', false);
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'domain', s.domain::text, 'kind', s.kind,
        'feed_url', s.feed_url, 'feed_kind', s.feed_kind,
        'media_license_code', s.media_license_code,
        'license_reference', s.license_reference,
        'attribution_text', s.attribution_text,
        'reliability', s.reliability, 'active', s.active,
        'scope_kind', s.scope_kind,
        'cities', coalesce((
          select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name))
          from public.ai_news_source_cities sc
          join public.cities c on c.id = sc.city_id
          where sc.source_id = s.id
        ), '[]'::jsonb),
        'notes_tr', s.notes_tr, 'last_checked_at', s.last_checked_at,
        'last_error', s.last_error
      ) order by s.kind, s.name)
      from public.ai_news_sources s
    ), '[]'::jsonb),
    'licenses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', l.code, 'name_tr', l.name_tr,
        'commercial_use', l.commercial_use,
        'derivatives_allowed', l.derivatives_allowed,
        'attribution_required', l.attribution_required,
        'requires_documentation', l.requires_documentation,
        'is_usable', l.is_usable, 'license_url', l.license_url,
        'notes_tr', l.notes_tr
      ) order by l.code)
      from public.ai_news_media_licenses l
    ), '[]'::jsonb),
    'assets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'event_id', m.event_id,
        'event_title', e.title,
        'storage_path', m.storage_path,
        'source_url', m.source_url,
        'creator', m.creator,
        'credit', m.credit,
        'license_code', m.license_code,
        'license_reference', m.license_reference,
        'attribution', m.attribution,
        'is_placeholder', m.is_placeholder,
        'event_match_score', m.event_match_score,
        'status', m.status,
        'created_at', m.created_at,
        'removed_at', m.removed_at,
        'removal_reason', m.removal_reason
      ) order by m.created_at desc)
      from (
        select * from public.ai_news_media_assets
        order by created_at desc
        limit 30
      ) m
      left join public.ai_news_events e on e.id = m.event_id
    ), '[]'::jsonb),
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'query', t.query, 'kind', t.kind, 'priority', t.priority,
        'city_slug', t.city_slug,
        'active', t.active, 'uses', t.uses, 'hits', t.hits,
        'last_used_at', t.last_used_at
      ) order by t.city_slug, t.priority desc, t.query)
      from public.ai_news_search_topics t
    ), '[]'::jsonb)
  );
end;
$$;

grant execute on function public.admin_ai_news_sources_list() to authenticated;

commit;
