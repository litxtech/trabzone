-- ---------------------------------------------------------------------------
-- 0292 — Haber kaynak tıklama istatistikleri
--
-- Kullanıcıların yayınlanmış haberlerdeki kaynak bağlantılarına kaç kez
-- tıkladığı `news_source_clicks`'e yazılır; yönetici paneli haber/kaynak
-- bazında toplamları görür.
-- ---------------------------------------------------------------------------

create table if not exists public.news_source_clicks (
  id bigint generated always as identity primary key,
  item_id uuid references public.news_source_items(id) on delete set null,
  post_id uuid references public.posts(id) on delete set null,
  connection_id uuid references public.news_api_connections(id) on delete set null,
  target_url text not null,
  surface text not null default 'app' check (surface in ('app', 'web', 'other')),
  created_at timestamptz not null default now()
);

create index if not exists news_source_clicks_item_idx
  on public.news_source_clicks (item_id, created_at desc);
create index if not exists news_source_clicks_connection_idx
  on public.news_source_clicks (connection_id, created_at desc);
create index if not exists news_source_clicks_post_idx
  on public.news_source_clicks (post_id);

alter table public.news_source_clicks enable row level security;
-- Doğrudan okuma/yazma yok; yalnızca security definer RPC'ler erişir.

-- ---------------------------------------------------------------------------
-- Takip: post_id üzerinden yayın bağlantısı çözülür, tıklama kaydedilir.
-- Herkese açık sayfalardan da çağrılabilir (anon dahil) — yalnızca INSERT.
-- ---------------------------------------------------------------------------
create or replace function public.news_source_click_track(
  p_post_id uuid,
  p_url text,
  p_surface text default 'app'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.news_publication_links%rowtype;
  v_url text := nullif(btrim(coalesce(p_url, '')), '');
begin
  if v_url is null or v_url !~* '^https?://' or char_length(v_url) > 2000 then
    return jsonb_build_object('tracked', false, 'reason', 'invalid_url');
  end if;

  select * into v_link
  from public.news_publication_links
  where post_id = p_post_id and status = 'published'
  order by published_at desc nulls last
  limit 1;

  insert into public.news_source_clicks (item_id, post_id, connection_id, target_url, surface)
  values (
    v_link.item_id,
    p_post_id,
    v_link.connection_id,
    left(v_url, 2000),
    case when p_surface in ('app', 'web') then p_surface else 'other' end
  );

  return jsonb_build_object('tracked', true, 'linked', v_link.item_id is not null);
end;
$$;

revoke all on function public.news_source_click_track(uuid, text, text) from public;
grant execute on function public.news_source_click_track(uuid, text, text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Yönetici istatistiği: haber başına ve kaynak başına tıklama sayıları.
-- ---------------------------------------------------------------------------
create or replace function public.admin_news_source_click_stats(
  p_connection_id uuid default null,
  p_days integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.view', false);
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 365);
begin
  return jsonb_build_object(
    'days', v_days,
    'totals', coalesce((
      select jsonb_agg(row_to_json(t)) from (
        select c.connection_id, cn.name as connection_name,
               count(*)::int as clicks,
               count(*) filter (where c.surface = 'app')::int as app_clicks,
               count(*) filter (where c.surface = 'web')::int as web_clicks
        from public.news_source_clicks c
        left join public.news_api_connections cn on cn.id = c.connection_id
        where c.created_at > now() - make_interval(days => v_days)
          and (p_connection_id is null or c.connection_id = p_connection_id)
        group by c.connection_id, cn.name
      ) t
    ), '[]'::jsonb),
    'top_items', coalesce((
      select jsonb_agg(row_to_json(t)) from (
        select c.item_id, i.title, cn.name as connection_name,
               count(*)::int as clicks,
               max(c.created_at) as last_click_at
        from public.news_source_clicks c
        left join public.news_source_items i on i.id = c.item_id
        left join public.news_api_connections cn on cn.id = c.connection_id
        where c.created_at > now() - make_interval(days => v_days)
          and c.item_id is not null
          and (p_connection_id is null or c.connection_id = p_connection_id)
        group by c.item_id, i.title, cn.name
        order by clicks desc
        limit 50
      ) t
    ), '[]'::jsonb),
    'daily', coalesce((
      select jsonb_agg(row_to_json(t)) from (
        select date_trunc('day', c.created_at) as day, count(*)::int as clicks
        from public.news_source_clicks c
        where c.created_at > now() - make_interval(days => v_days)
          and (p_connection_id is null or c.connection_id = p_connection_id)
        group by 1
        order by 1
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_news_source_click_stats(uuid, integer) from public, anon;
grant execute on function public.admin_news_source_click_stats(uuid, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
