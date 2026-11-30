-- 0255: Multi-city haber — kurtarma kuyruğu şehir filtresi + admin şehir yönetimi.
--
-- 0254 ile gelen şehir boyutunun tamamlayıcısı:
--   * ai_news_events_needing_draft artık p_city_slug alır; bir şehrin çalışması
--     yalnızca kendi olaylarının taslağını üretir (yanlış şehir bağlamı yok).
--   * admin_ai_news_city_state_list: panelde şehir çalışma takvimi + sayaçlar.
--   * admin_ai_news_source_update: kaynağın kapsam tipi ve şehir bağlantıları.
--   * 'sehir-gundem' kategorisi bildirim listesine eklenir.

begin;

-- ---------------------------------------------------------------------------
-- 1. Taslak kurtarma kuyruğu: şehir filtreli
-- ---------------------------------------------------------------------------
drop function if exists public.ai_news_events_needing_draft(integer);

create or replace function public.ai_news_events_needing_draft(
  p_limit integer default 2,
  p_city_slug text default null
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'event_id', x.id,
    'city_slug', x.city_slug,
    'city_name', x.city_name,
    'risk_level', x.risk_level,
    'category_slug', x.category_slug,
    'district', x.district,
    'event_date', x.event_date,
    'summary', x.summary,
    'id', x.result_id,
    'title', x.result_title,
    'url', x.result_url,
    'source_domain', x.source_domain,
    'source_kind', x.source_kind,
    'snippet', x.snippet,
    'summary_text', x.result_summary,
    'content', x.result_content,
    'published_at', x.published_at
  ) order by x.first_seen_at), '[]'::jsonb)
  from (
    select e.id, e.city_slug, c.name as city_name, e.risk_level, e.category_slug,
           e.district, e.event_date, e.summary, e.first_seen_at,
           r.id as result_id, r.title as result_title, r.url as result_url,
           r.source_domain, r.source_kind, r.snippet, r.summary as result_summary,
           r.content as result_content, r.published_at
    from public.ai_news_events e
    left join public.cities c on c.id = e.city_id
    join lateral (
      select sr.* from public.ai_news_search_results sr
      where sr.event_id = e.id
        and coalesce(nullif(sr.content, ''), sr.summary, sr.snippet, '') <> ''
      order by sr.id desc
      limit 1
    ) r on true
    where e.status in ('awaiting_review', 'ready', 'verified')
      and (p_city_slug is null or coalesce(e.city_slug, 'trabzon') = p_city_slug)
      and not exists (
        select 1 from public.ai_news_drafts d
        where d.event_id = e.id and d.is_current
      )
    order by e.first_seen_at
    limit least(greatest(coalesce(p_limit, 2), 1), 5)
  ) x;
$$;

revoke all on function public.ai_news_events_needing_draft(integer, text) from public, anon, authenticated;
grant execute on function public.ai_news_events_needing_draft(integer, text) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Admin: şehir çalışma takvimi ve haber sayaçları
-- ---------------------------------------------------------------------------
create or replace function public.admin_ai_news_city_state_list()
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
        'city_id', c.id,
        'slug', c.slug,
        'name', c.name,
        'news_enabled', c.news_enabled,
        'state_enabled', coalesce(cs.enabled, false),
        'interval_minutes', coalesce(cs.interval_minutes, 60),
        'next_run_at', cs.next_run_at,
        'last_run_at', cs.last_run_at,
        'published_total', coalesce(pub.total, 0),
        'pending_review', coalesce(q.pending, 0)
      ) order by c.name)
      from public.cities c
      left join public.ai_news_city_state cs on cs.city_id = c.id
      left join lateral (
        select count(*)::int as total
        from public.ai_news_publications p
        join public.ai_news_events e on e.id = p.event_id
        where p.status = 'published'
          and coalesce(e.city_slug, 'trabzon') = c.slug
      ) pub on true
      left join lateral (
        select count(*)::int as pending
        from public.ai_news_review_queue rq
        join public.ai_news_events e2 on e2.id = rq.event_id
        where rq.state = 'pending'
          and coalesce(e2.city_slug, 'trabzon') = c.slug
      ) q on true
      where c.slug in ('trabzon', 'rize', 'giresun', 'ordu', 'artvin', 'gumushane')
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_ai_news_city_state_list() from public, anon, authenticated;
grant execute on function public.admin_ai_news_city_state_list() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Admin: kaynak kapsamı ve şehir bağlantıları
-- ---------------------------------------------------------------------------
create or replace function public.admin_ai_news_source_update(
  p_source_id uuid,
  p_scope_kind text,
  p_city_slugs text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', false);
  v_scope text := lower(btrim(coalesce(p_scope_kind, 'city')));
  v_slug text;
  v_found boolean := false;
begin
  if v_scope not in ('city', 'district', 'regional', 'national') then
    raise exception 'invalid_scope_kind' using errcode = '22023';
  end if;

  update public.ai_news_sources
     set scope_kind = v_scope
   where id = p_source_id;

  if not found then
    raise exception 'source_not_found' using errcode = 'P0002';
  end if;

  delete from public.ai_news_source_cities where source_id = p_source_id;

  if v_scope in ('city', 'district') then
    foreach v_slug in array coalesce(p_city_slugs, '{}'::text[]) loop
      insert into public.ai_news_source_cities (source_id, city_id)
      select p_source_id, c.id from public.cities c where c.slug = v_slug
      on conflict do nothing;
      get diagnostics v_found = row_count;
    end loop;
  end if;

  insert into public.ai_news_audit_logs (actor_id, action, target_type, target_id, metadata)
  values (
    v_admin, 'news.source.scope', 'ai_news_source', p_source_id::text,
    jsonb_build_object('scope_kind', v_scope, 'city_slugs', to_jsonb(p_city_slugs))
  );

  return jsonb_build_object('ok', true, 'scope_kind', v_scope);
end;
$$;

revoke all on function public.admin_ai_news_source_update(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.admin_ai_news_source_update(uuid, text, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Bildirim kategorileri: şehir gündemi de takipçilere bildirilsin
-- ---------------------------------------------------------------------------
update public.ai_news_settings
   set notify_categories = array_append(notify_categories, 'sehir-gundem')
 where not ('sehir-gundem' = any (notify_categories));

commit;
