-- ---------------------------------------------------------------------------
-- 0413 — Marketplace işletme listelerinden eczane kayıtlarını hariç tut
--
-- Eczaneler `places` içinde `place_categories.slug = 'eczane'` (diger-yerler
-- altında) olarak duruyor ve kendi özel ekranları var (/eczaneler,
-- /nobetci-eczaneler). Marketplace'in işletme yüzeyleri (ana sayfa "Öne Çıkan
-- İşletmeler", İşletmeler listesi, birleşik arama, arama önerileri) tüm
-- yayınlanmış kayıtları döndürdüğü için eczaneler iki yerde görünüyordu.
-- İlgili RPC'ler eczane kategorisini (ve varsa alt kategorilerini) hariç tutar.
-- ---------------------------------------------------------------------------

begin;

-- ---------------------------------------------------------------------------
-- 1. İşletme listesi (0053'ün güncel hâli + eczane filtresi)
-- ---------------------------------------------------------------------------
create or replace function public.market_places_list(
  p_query text default null,
  p_category text default null,
  p_district_id bigint default null,
  p_sort text default 'rating',
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_category text := nullif(btrim(coalesce(p_category, '')), '');
  v_sort text := lower(coalesce(nullif(trim(p_sort), ''), 'rating'));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_total bigint;
begin
  select count(*)
  into v_total
  from public.places p
  left join public.place_categories c on c.id = p.category_id
  where p.status = 'published'
    and not exists (
      select 1 from public.place_categories ex
      where ex.slug = 'eczane'
        and (c.id = ex.id or c.parent_id = ex.id)
    )
    and (v_category is null or c.slug = v_category or c.parent_id in (
      select id from public.place_categories where slug = v_category
    ))
    and (p_district_id is null or p.district_id = p_district_id)
    and (
      v_query is null
      or p.name ilike '%' || v_query || '%'
      or coalesce(p.description, '') ilike '%' || v_query || '%'
      or coalesce(p.address, '') ilike '%' || v_query || '%'
    );

  select coalesce(jsonb_agg(public.tz_place_marker_json(x, c, d.name, n.name) order by ord), '[]'::jsonb)
  into v_items
  from (
    select p.*,
           row_number() over (order by
             case when v_sort = 'rating' then p.rating_avg end desc nulls last,
             case when v_sort = 'reviews' then p.review_count end desc nulls last,
             case when v_sort = 'new' then p.created_at end desc nulls last,
             p.created_at desc
           ) as ord
    from public.places p
    left join public.place_categories c on c.id = p.category_id
    where p.status = 'published'
      and not exists (
        select 1 from public.place_categories ex
        where ex.slug = 'eczane'
          and (c.id = ex.id or c.parent_id = ex.id)
      )
      and (v_category is null or c.slug = v_category or c.parent_id in (
        select id from public.place_categories where slug = v_category
      ))
      and (p_district_id is null or p.district_id = p_district_id)
      and (
        v_query is null
        or p.name ilike '%' || v_query || '%'
        or coalesce(p.description, '') ilike '%' || v_query || '%'
        or coalesce(p.address, '') ilike '%' || v_query || '%'
      )
    order by
      case when v_sort = 'rating' then p.rating_avg end desc nulls last,
      case when v_sort = 'reviews' then p.review_count end desc nulls last,
      case when v_sort = 'new' then p.created_at end desc nulls last,
      p.created_at desc
    limit v_limit offset v_offset
  ) x
  left join public.place_categories c on c.id = x.category_id
  left join public.districts d on d.id = x.district_id
  left join public.neighborhoods n on n.id = x.neighborhood_id
  where x.ord > v_offset;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
end;
$$;

revoke all on function public.market_places_list(text, text, bigint, text, integer, integer) from public, anon;
grant execute on function public.market_places_list(text, text, bigint, text, integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Ana sayfa (0053'ün güncel hâli + eczane filtresi)
-- ---------------------------------------------------------------------------
create or replace function public.market_home()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_new jsonb;
  v_popular jsonb;
  v_vehicles jsonb;
  v_personal jsonb;
  v_real_estate jsonb;
  v_places jsonb;
  v_categories jsonb;
  v_counts jsonb;
begin
  select coalesce(jsonb_agg(public.tz_listing_json_v2(x.id, v_uid) order by x.fresh_at desc), '[]'::jsonb)
  into v_new
  from (
    select l.id, coalesce(l.published_at, l.created_at) as fresh_at
    from public.marketplace_listings l
    join public.profiles sp on sp.id = l.seller_id
    where l.status = 'active' and l.moderation_status = 'visible'
      and sp.account_status = 'active'
      and (l.expires_at is null or l.expires_at > now())
      and not public.is_blocked(v_uid, l.seller_id)
    order by coalesce(l.published_at, l.created_at) desc
    limit 12
  ) x;

  select coalesce(jsonb_agg(public.tz_listing_json_v2(x.id, v_uid) order by x.popularity desc), '[]'::jsonb)
  into v_popular
  from (
    select l.id, (l.favorite_count * 3 + l.view_count) as popularity
    from public.marketplace_listings l
    join public.profiles sp on sp.id = l.seller_id
    where l.status = 'active' and l.moderation_status = 'visible'
      and sp.account_status = 'active'
      and not public.is_blocked(v_uid, l.seller_id)
    order by (l.favorite_count * 3 + l.view_count) desc, l.created_at desc
    limit 10
  ) x;

  select coalesce(jsonb_agg(public.tz_listing_json_v2(x.id, v_uid) order by x.fresh_at desc), '[]'::jsonb)
  into v_vehicles
  from (
    select l.id, coalesce(l.published_at, l.created_at) as fresh_at
    from public.marketplace_listings l
    join public.marketplace_categories c on c.id = l.category_id
    join public.profiles sp on sp.id = l.seller_id
    where c.kind = 'vehicle' and l.status = 'active' and l.moderation_status = 'visible'
      and sp.account_status = 'active'
      and not public.is_blocked(v_uid, l.seller_id)
    order by coalesce(l.published_at, l.created_at) desc
    limit 8
  ) x;

  select coalesce(jsonb_agg(public.tz_listing_json_v2(x.id, v_uid) order by x.popularity desc), '[]'::jsonb)
  into v_personal
  from (
    select l.id, (l.favorite_count * 3 + l.view_count) as popularity
    from public.marketplace_listings l
    join public.profiles sp on sp.id = l.seller_id
    where l.status = 'active' and l.moderation_status = 'visible'
      and sp.account_status = 'active'
      and not public.is_blocked(v_uid, l.seller_id)
      and l.category_id in (
        select fl.category_id
        from public.marketplace_favorites fav
        join public.marketplace_listings fl on fl.id = fav.listing_id
        where fav.user_id = v_uid and fl.category_id is not null
      )
      and not exists (
        select 1 from public.marketplace_favorites f2
        where f2.listing_id = l.id and f2.user_id = v_uid
      )
    order by (l.favorite_count * 3 + l.view_count) desc, l.created_at desc
    limit 8
  ) x;

  if v_personal is null or jsonb_array_length(v_personal) = 0 then
    v_personal := v_new;
  end if;

  begin
    v_real_estate := coalesce(
      public.re_list(null, null, null, null, null, null, null, null, null, null, null, 'new', null, false, false, 8, 0) -> 'items',
      '[]'::jsonb
    );
  exception when others then
    v_real_estate := '[]'::jsonb;
  end;

  select coalesce(jsonb_agg(public.tz_place_marker_json(p, c, d.name, n.name)
           order by p.rating_avg desc nulls last, p.review_count desc), '[]'::jsonb)
  into v_places
  from public.places p
  left join public.place_categories c on c.id = p.category_id
  left join public.districts d on d.id = p.district_id
  left join public.neighborhoods n on n.id = p.neighborhood_id
  where p.status = 'published'
    and p.id in (
      select p2.id from public.places p2
      left join public.place_categories c2 on c2.id = p2.category_id
      where p2.status = 'published'
        and not exists (
          select 1 from public.place_categories ex
          where ex.slug = 'eczane'
            and (c2.id = ex.id or c2.parent_id = ex.id)
        )
      order by p2.rating_avg desc nulls last, p2.review_count desc, p2.created_at desc
      limit 8
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', c.slug,
    'name', c.name,
    'icon', c.icon,
    'tone', c.tone,
    'kind', c.kind,
    'description', c.description
  ) order by c.sort_order), '[]'::jsonb)
  into v_categories
  from public.marketplace_categories c
  where c.parent_id is null and c.is_active and c.is_featured;

  select jsonb_build_object(
    'listings', count(*),
    'active', count(*) filter (where status = 'active' and moderation_status = 'visible'),
    'pending', count(*) filter (where status in ('pending', 'draft')),
    'places', (
      select count(*) from public.places pl
      left join public.place_categories plc on plc.id = pl.category_id
      where pl.status = 'published'
        and not exists (
          select 1 from public.place_categories ex
          where ex.slug = 'eczane'
            and (plc.id = ex.id or plc.parent_id = ex.id)
        )
    ),
    'vehicles', count(*) filter (where category_id in (
      select id from public.marketplace_categories where kind = 'vehicle'
    ) and status = 'active'),
    'real_estate', (select count(*) from public.real_estate_listings where status = 'published')
  )
  into v_counts
  from public.marketplace_listings;

  return jsonb_build_object(
    'new_listings', v_new,
    'popular', v_popular,
    'vehicles', v_vehicles,
    'personalized', v_personal,
    'real_estate', v_real_estate,
    'places', v_places,
    'featured_categories', v_categories,
    'counts', v_counts
  );
end;
$$;

revoke all on function public.market_home() from public, anon;
grant execute on function public.market_home() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Birleşik arama (0057'nin güncel hâli + eczane filtresi)
-- ---------------------------------------------------------------------------
create or replace function public.market_search_hub(
  p_query text,
  p_limit integer default 8,
  p_kind text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_kind text := nullif(btrim(coalesce(p_kind, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 12);
  v_listings jsonb;
  v_categories jsonb;
  v_places jsonb;
begin
  if v_query is null or char_length(v_query) < 2 then
    return jsonb_build_object('listings', '[]'::jsonb, 'categories', '[]'::jsonb, 'places', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(public.tz_listing_json_v2(l.id, v_uid) order by coalesce(l.published_at, l.created_at) desc), '[]'::jsonb)
  into v_listings
  from (
    select l.id, l.published_at, l.created_at
    from public.marketplace_listings l
    join public.profiles sp on sp.id = l.seller_id
    join public.marketplace_categories c on c.id = l.category_id
    where l.status = 'active'
      and l.moderation_status = 'visible'
      and sp.account_status = 'active'
      and not public.is_blocked(v_uid, l.seller_id)
      and (l.expires_at is null or l.expires_at > now())
      and (v_kind is null or c.kind = v_kind)
      and (
        l.title ilike '%' || v_query || '%'
        or c.name ilike '%' || v_query || '%'
        or sp.username ilike '%' || v_query || '%'
        or l.attributes::text ilike '%' || v_query || '%'
      )
    order by coalesce(l.published_at, l.created_at) desc
    limit v_limit
  ) l;

  v_categories := public.market_category_search(v_query, v_limit);
  if v_kind is not null then
    select coalesce(jsonb_agg(entry), '[]'::jsonb)
    into v_categories
    from jsonb_array_elements(v_categories) entry
    where entry->>'kind' = v_kind;
  end if;

  if v_kind is null or v_kind = 'place' then
    select coalesce(jsonb_agg(public.tz_place_marker_json(p, c, d.name, n.name) order by p.rating_avg desc nulls last), '[]'::jsonb)
    into v_places
    from (
      select pl.*
      from public.places pl
      left join public.place_categories pc on pc.id = pl.category_id
      where pl.status = 'published'
        and not exists (
          select 1 from public.place_categories ex
          where ex.slug = 'eczane'
            and (pc.id = ex.id or pc.parent_id = ex.id)
        )
        and (
          pl.name ilike '%' || v_query || '%'
          or coalesce(pl.description, '') ilike '%' || v_query || '%'
          or coalesce(pl.address, '') ilike '%' || v_query || '%'
          or coalesce(pc.name, '') ilike '%' || v_query || '%'
        )
      limit v_limit
    ) p
    left join public.place_categories c on c.id = p.category_id
    left join public.districts d on d.id = p.district_id
    left join public.neighborhoods n on n.id = p.neighborhood_id;
  else
    v_places := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'listings', v_listings,
    'categories', v_categories,
    'places', v_places
  );
end;
$$;

revoke all on function public.market_search_hub(text, integer, text) from public, anon;
grant execute on function public.market_search_hub(text, integer, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Arama önerileri (0053'ün güncel hâli + eczane filtresi)
-- ---------------------------------------------------------------------------
create or replace function public.market_search_suggest(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_categories jsonb := '[]'::jsonb;
  v_districts jsonb := '[]'::jsonb;
  v_listings jsonb := '[]'::jsonb;
  v_places jsonb := '[]'::jsonb;
  v_real_estate jsonb := '[]'::jsonb;
begin
  if v_query is null or char_length(v_query) < 2 then
    return jsonb_build_object(
      'query', v_query,
      'categories', v_categories,
      'districts', v_districts,
      'listings', v_listings,
      'places', v_places,
      'real_estate', v_real_estate
    );
  end if;

  v_categories := coalesce(public.market_category_search(v_query, 6) -> 'items', '[]'::jsonb);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'name', d.name, 'slug', d.slug,
    'neighborhoods', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'name', n.name, 'slug', n.slug) order by n.name)
      from public.neighborhoods n
      where n.district_id = d.id and n.name ilike '%' || v_query || '%'
    ), '[]'::jsonb)
  ) order by d.name), '[]'::jsonb)
  into v_districts
  from public.districts d
  join public.cities c on c.id = d.city_id
  where c.is_active and d.name ilike '%' || v_query || '%'
  limit 4;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'title', x.title,
    'price_cents', x.price_cents,
    'currency', x.currency,
    'price_period', x.price_period,
    'cover_path', x.cover_path,
    'cover_kind', x.cover_kind,
    'category_name', x.category_name,
    'category_kind', x.category_kind,
    'district', x.district_name
  ) order by x.fresh_at desc), '[]'::jsonb)
  into v_listings
  from (
    select l.id, l.title, l.price_cents, l.currency, l.price_period,
           coalesce(l.published_at, l.created_at) as fresh_at,
           c.name as category_name, c.kind as category_kind,
           d.name as district_name,
           (select i.storage_path from public.marketplace_listing_images i
            where i.listing_id = l.id
            order by i.is_cover desc, i.sort_order limit 1) as cover_path,
           (select i.kind from public.marketplace_listing_images i
            where i.listing_id = l.id
            order by i.is_cover desc, i.sort_order limit 1) as cover_kind
    from public.marketplace_listings l
    join public.profiles sp on sp.id = l.seller_id
    left join public.marketplace_categories c on c.id = l.category_id
    left join public.districts d on d.id = l.district_id
    where l.status = 'active' and l.moderation_status = 'visible'
      and sp.account_status = 'active'
      and not public.is_blocked(v_uid, l.seller_id)
      and (
        l.title ilike '%' || v_query || '%'
        or coalesce(l.description, '') ilike '%' || v_query || '%'
      )
    order by coalesce(l.published_at, l.created_at) desc
    limit 5
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'name', p.name,
    'category_name', c.name,
    'cover_path', p.cover_path,
    'rating_avg', p.rating_avg,
    'review_count', p.review_count,
    'district', d.name
  ) order by p.rating_avg desc nulls last), '[]'::jsonb)
  into v_places
  from public.places p
  left join public.place_categories c on c.id = p.category_id
  left join public.districts d on d.id = p.district_id
  where p.status = 'published'
    and not exists (
      select 1 from public.place_categories ex
      where ex.slug = 'eczane'
        and (c.id = ex.id or c.parent_id = ex.id)
    )
    and (p.name ilike '%' || v_query || '%' or coalesce(p.description, '') ilike '%' || v_query || '%')
  limit 4;

  begin
    v_real_estate := coalesce(
      public.re_list(null, null, null, null, null, null, null, null, null, null, null, 'new', v_query, false, false, 3, 0) -> 'items',
      '[]'::jsonb
    );
  exception when others then
    v_real_estate := '[]'::jsonb;
  end;

  return jsonb_build_object(
    'query', v_query,
    'categories', v_categories,
    'districts', v_districts,
    'listings', v_listings,
    'places', v_places,
    'real_estate', v_real_estate
  );
end;
$$;

revoke all on function public.market_search_suggest(text) from public, anon;
grant execute on function public.market_search_suggest(text) to authenticated, service_role;

commit;
