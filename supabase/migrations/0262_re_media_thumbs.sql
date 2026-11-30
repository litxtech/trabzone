-- Emlak kartlarında küçük kapak: re_media_add'a p_thumb_path parametresi
-- ve re_list çıktısında thumb_path tercihi.
--
-- PostgREST aynı ada sahip overload'larda belirsizlik hatası verdiği için
-- eski 6 parametreli imza kaldırılıp 7 parametreli sürümle değiştirilir.

drop function if exists public.re_media_add(uuid, text, text, boolean, text, integer);

create or replace function public.re_media_add(
  p_listing_id uuid,
  p_kind text,
  p_storage_path text,
  p_cover boolean default false,
  p_caption text default null,
  p_sort_order integer default 0,
  p_thumb_path text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_listing public.real_estate_listings%rowtype;
  v_count integer;
  v_id uuid;
begin
  select * into v_listing from public.real_estate_listings where id = p_listing_id;
  if not found then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;
  if v_listing.owner_id <> v_uid and not public.has_permission('realestate.manage') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_kind not in ('image', 'video') then
    raise exception 'invalid_media_type' using errcode = '22023';
  end if;
  if p_storage_path is null
     or split_part(p_storage_path, '/', 1) <> v_uid::text
     or char_length(p_storage_path) > 400 then
    raise exception 'invalid_media_path' using errcode = '22023';
  end if;
  if p_thumb_path is not null
     and (split_part(p_thumb_path, '/', 1) <> v_uid::text
          or char_length(p_thumb_path) > 400) then
    raise exception 'invalid_media_path' using errcode = '22023';
  end if;

  select count(*) into v_count
  from public.real_estate_media where listing_id = p_listing_id;
  if v_count >= 20 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  if coalesce(p_cover, false) then
    update public.real_estate_media set cover = false where listing_id = p_listing_id;
  end if;

  insert into public.real_estate_media (
    listing_id, uploader_id, kind, storage_path, thumb_path, cover, caption, sort_order, status
  )
  values (
    p_listing_id, v_uid, p_kind, p_storage_path, p_thumb_path, coalesce(p_cover, false),
    nullif(btrim(coalesce(p_caption, '')), ''), least(greatest(coalesce(p_sort_order, 0), 0), 99),
    'approved'
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.re_media_add(uuid, text, text, boolean, text, integer, text) from public, anon;
grant execute on function public.re_media_add(uuid, text, text, boolean, text, integer, text) to authenticated, service_role;

-- re_list kart çıktısında küçük kapakları tercih et.
create or replace function public.re_list(
  p_listing_kind text default null,
  p_category text default null,
  p_district_id bigint default null,
  p_neighborhood_id bigint default null,
  p_min_price numeric default null,
  p_max_price numeric default null,
  p_min_m2 integer default null,
  p_max_m2 integer default null,
  p_rooms smallint default null,
  p_max_building_age integer default null,
  p_owner_type text default null,
  p_sort text default 'new',
  p_query text default null,
  p_favorites boolean default false,
  p_mine boolean default false,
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
  v_sort text := lower(coalesce(nullif(trim(p_sort), ''), 'new'));
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_total bigint;
begin
  select count(*)
  into v_total
  from public.real_estate_listings l
  join public.real_estate_categories c on c.id = l.category_id
  where (
      case
        when p_mine then l.owner_id = v_uid
        when p_favorites then exists (
          select 1 from public.real_estate_favorites f
          where f.listing_id = l.id and f.user_id = v_uid
        )
        else l.status = 'published'
      end
    )
    and (p_listing_kind is null or l.listing_kind = p_listing_kind)
    and (p_category is null or c.slug = p_category)
    and (p_district_id is null or l.district_id = p_district_id)
    and (p_neighborhood_id is null or l.neighborhood_id = p_neighborhood_id)
    and (p_min_price is null or l.price_cents >= (p_min_price * 100)::bigint)
    and (p_max_price is null or l.price_cents <= (p_max_price * 100)::bigint)
    and (p_min_m2 is null or coalesce(l.net_m2, l.gross_m2, 0) >= p_min_m2)
    and (p_max_m2 is null or coalesce(l.net_m2, l.gross_m2, 0) <= p_max_m2)
    and (p_rooms is null or l.room_count = p_rooms)
    and (p_max_building_age is null or l.building_age is null or l.building_age <= p_max_building_age)
    and (p_owner_type is null or l.owner_type = p_owner_type)
    and (
      v_query is null
      or l.title ilike '%' || v_query || '%'
      or coalesce(l.description, '') ilike '%' || v_query || '%'
      or l.id::text ilike v_query || '%'
    );

  select coalesce(jsonb_agg(item order by
      case when v_sort = 'price_asc' then price_sort end asc nulls last,
      case when v_sort = 'price_desc' then price_sort end desc nulls last,
      case when v_sort = 'popular' then view_sort end desc nulls last,
      case when v_sort = 'new' then new_sort end desc nulls last
    ), '[]'::jsonb)
  into v_items
  from (
    select jsonb_build_object(
      'id', l.id,
      'title', l.title,
      'price_cents', l.price_cents,
      'currency', l.currency,
      'price_period', l.price_period,
      'listing_kind', l.listing_kind,
      'owner_type', l.owner_type,
      'status', l.status,
      'verification_status', l.verification_status,
      'category_slug', c.slug,
      'category_name', c.name,
      'lat', l.public_lat,
      'lng', l.public_lng,
      'gross_m2', l.gross_m2,
      'net_m2', l.net_m2,
      'room_count', l.room_count,
      'building_age', l.building_age,
      'floor_no', l.floor_no,
      'district', d.name,
      'neighborhood', n.name,
      'district_id', l.district_id,
      'neighborhood_id', l.neighborhood_id,
      'cover_path', (
        select coalesce(m.thumb_path, m.storage_path) from public.real_estate_media m
        where m.listing_id = l.id and m.status = 'approved'
        order by m.cover desc, m.sort_order limit 1
      ),
      -- Kartta küçük bir fotoğraf şeridi ve "N fotoğraf" etiketi için
      -- onaylı görsellerin ilk dördü yeterli.
      'photos', coalesce((
        select jsonb_agg(x.path order by x.cover desc, x.sort_order, x.created_at)
        from (
          select coalesce(m.thumb_path, m.storage_path) as path, m.cover, m.sort_order, m.created_at
          from public.real_estate_media m
          where m.listing_id = l.id and m.kind = 'image' and m.status = 'approved'
          order by m.cover desc, m.sort_order, m.created_at
          limit 4
        ) x
      ), '[]'::jsonb),
      'photo_count', (
        select count(*) from public.real_estate_media m
        where m.listing_id = l.id and m.kind = 'image' and m.status = 'approved'
      ),
      'owner', case when p.id is null then null else jsonb_build_object(
        'id', p.id,
        'username', p.username,
        'display_name', nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
        'avatar_path', p.avatar_path,
        'is_verified', p.is_verified
      ) end,
      'is_favorite', exists (
        select 1 from public.real_estate_favorites f
        where f.listing_id = l.id and f.user_id = v_uid
      ),
      'is_mine', l.owner_id = v_uid,
      'published_at', l.published_at,
      'created_at', l.created_at
    ) as item,
    l.price_cents as price_sort,
    l.view_count as view_sort,
    extract(epoch from coalesce(l.published_at, l.created_at)) as new_sort
    from public.real_estate_listings l
    join public.real_estate_categories c on c.id = l.category_id
    left join public.districts d on d.id = l.district_id
    left join public.neighborhoods n on n.id = l.neighborhood_id
    left join public.profiles p on p.id = l.owner_id
    where (
        case
          when p_mine then l.owner_id = v_uid
          when p_favorites then exists (
            select 1 from public.real_estate_favorites f
            where f.listing_id = l.id and f.user_id = v_uid
          )
          else l.status = 'published'
        end
      )
      and (p_listing_kind is null or l.listing_kind = p_listing_kind)
      and (p_category is null or c.slug = p_category)
      and (p_district_id is null or l.district_id = p_district_id)
      and (p_neighborhood_id is null or l.neighborhood_id = p_neighborhood_id)
      and (p_min_price is null or l.price_cents >= (p_min_price * 100)::bigint)
      and (p_max_price is null or l.price_cents <= (p_max_price * 100)::bigint)
      and (p_min_m2 is null or coalesce(l.net_m2, l.gross_m2, 0) >= p_min_m2)
      and (p_max_m2 is null or coalesce(l.net_m2, l.gross_m2, 0) <= p_max_m2)
      and (p_rooms is null or l.room_count = p_rooms)
      and (p_max_building_age is null or l.building_age is null or l.building_age <= p_max_building_age)
      and (p_owner_type is null or l.owner_type = p_owner_type)
      and (
        v_query is null
        or l.title ilike '%' || v_query || '%'
        or coalesce(l.description, '') ilike '%' || v_query || '%'
        or l.id::text ilike v_query || '%'
      )
    order by coalesce(l.published_at, l.created_at) desc
    limit v_limit offset v_offset
  ) t;

  return jsonb_build_object('items', v_items, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
end;
$$;

revoke all on function public.re_list(text, text, bigint, bigint, numeric, numeric, integer, integer, smallint, integer, text, text, text, boolean, boolean, integer, integer) from public, anon;
grant execute on function public.re_list(text, text, bigint, bigint, numeric, numeric, integer, integer, smallint, integer, text, text, text, boolean, boolean, integer, integer) to authenticated, service_role;
