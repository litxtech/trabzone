-- Hub kartlarında küçük kapak (thumb_path) kullanımı.
-- cover_path kart ızgaralarında kullanıldığı için thumb varsa o döner,
-- yoksa tam görsele düşer. İşlev gövdesi 0252 ile aynıdır.

alter table public.real_estate_media
  add column if not exists thumb_path text;

create or replace function public.seo_hub_page(
  p_path text[] default '{}'::text[],
  p_limit integer default 24,
  p_city_slug text default 'trabzon'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_path text[];
  v_len integer;
  v_seg text;

  v_city_id uuid;
  v_city_slug text;
  v_city_name text;
  v_legacy_city_id uuid;
  v_base text;

  v_has_district boolean := false;
  v_district_id bigint;
  v_district_slug text;
  v_district_name text;

  v_mode text;
  v_section_id uuid;
  v_section_slug text;
  v_section_name text;
  v_section_kind text;
  v_section_description text;

  v_has_category boolean := false;
  v_cat_id uuid;
  v_cat_slug text;
  v_cat_name text;
  v_cat_parent uuid;
  v_cat_sort integer;

  v_market_ids uuid[];
  v_market_cat_ids uuid[];
  v_re_ids uuid[];
  v_re_cat_ids uuid[];
  v_place_ids uuid[];
  v_place_cat_ids uuid[];

  v_limit integer := least(greatest(coalesce(p_limit, 24), 1), 48);
  v_total bigint := 0;
  v_updated timestamptz;
  v_items jsonb := '[]'::jsonb;
  v_sections jsonb := '[]'::jsonb;
  v_categories jsonb := '[]'::jsonb;
  v_districts jsonb := '[]'::jsonb;
  v_hub_path text;
  v_link_parent uuid;
  v_peer_cities jsonb := '[]'::jsonb;
begin
  -- Şehir çözümü: yalnızca aktif ve SEO'su açık şehirler hub üretebilir.
  select c.id, c.slug, c.name
    into v_city_id, v_city_slug, v_city_name
    from public.cities c
   where c.slug = lower(btrim(coalesce(p_city_slug, 'trabzon')))
     and c.is_active
     and c.seo_enabled;

  if v_city_id is null then
    return jsonb_build_object('ok', false);
  end if;

  -- Eski ilanlarda şehir bilgisi yoksa Trabzon kabul edilir (tüm tarihsel
  -- içerik Trabzon'dur). Diğer şehirlerde eşleşmeyen kayıt şehre yazılmaz.
  select c.id into v_legacy_city_id
    from public.cities c where c.slug = 'trabzon' limit 1;

  v_base := '/' || v_city_slug;
  v_hub_path := v_base;

  -- Gelen yol parçalarını normalize et (boşları at, küçük harfe indir).
  select coalesce(array_agg(lower(btrim(seg)) order by ord), '{}'::text[])
  into v_path
  from unnest(coalesce(p_path, '{}'::text[])) with ordinality as t(seg, ord)
  where btrim(seg) <> '';

  v_len := coalesce(array_length(v_path, 1), 0);
  if v_len > 3 then
    return jsonb_build_object('ok', false);
  end if;

  -- 2.1 İlçe (ilk parça ilçe slug'ı ise; yalnızca bu şehrin ilçeleri)
  if v_len >= 1 then
    select d.id, d.slug, d.name
    into v_district_id, v_district_slug, v_district_name
    from public.districts d
    where d.city_id = v_city_id
      and d.slug = v_path[1]
    limit 1;

    if v_district_id is not null then
      v_has_district := true;
      v_path := v_path[2:];
      v_len := coalesce(array_length(v_path, 1), 0);
    end if;
  end if;

  -- 2.2 Bölüm (marketplace kök kategorisi veya sanal ikinci-el)
  if v_len >= 1 then
    v_seg := v_path[1];

    select c.id, c.slug, c.name, c.kind, c.description
    into v_section_id, v_section_slug, v_section_name, v_section_kind, v_section_description
    from public.marketplace_categories c
    where c.parent_id is null
      and c.slug = v_seg
      and c.is_active
    limit 1;

    if v_section_id is null and v_seg = 'emlak' then
      -- Emlak kökü silinse/taşınsa bile adres çalışsın.
      v_section_slug := 'emlak';
      v_section_name := 'Emlak';
      v_section_kind := 'real_estate';
    end if;

    if v_section_slug is null and v_seg = 'ikinci-el' then
      v_mode := 'market';
      v_section_slug := 'ikinci-el';
      v_section_name := 'İkinci El';
      v_section_kind := 'product';
      select coalesce(array_agg(c.id), '{}'::uuid[])
      into v_market_ids
      from public.marketplace_categories c
      where c.is_active and c.kind = 'product';
    elsif v_section_slug is not null then
      v_mode := case v_section_kind
        when 'real_estate' then 'real_estate'
        when 'place' then 'places'
        else 'market'
      end;
      if v_mode = 'market' then
        v_market_ids := public.tz_market_descendants(v_section_slug);
      elsif v_mode = 'places' then
        v_place_ids := public.tz_place_section_ids(v_section_slug);
      end if;
    else
      return jsonb_build_object('ok', false);
    end if;

    v_path := v_path[2:];
    v_len := coalesce(array_length(v_path, 1), 0);
  end if;

  if v_len > 1 then
    return jsonb_build_object('ok', false);
  end if;

  -- 2.3 Kategori
  if v_len = 1 then
    if v_section_slug is null then
      return jsonb_build_object('ok', false);
    end if;

    v_seg := v_path[1];

    if v_mode = 'market' and v_section_slug <> 'ikinci-el' then
      select c.id, c.slug, c.name, c.parent_id
      into v_cat_id, v_cat_slug, v_cat_name, v_cat_parent
      from public.marketplace_categories c
      where c.is_active
        and c.id <> v_section_id
        and c.id = any (v_market_ids)
        and (c.slug = v_seg or c.slug = v_section_slug || '-' || v_seg)
      order by c.parent_id nulls first, c.sort_order, c.name
      limit 1;

      if v_cat_id is null then
        return jsonb_build_object('ok', false);
      end if;

      v_market_cat_ids := public.tz_market_descendants(v_cat_slug);
      v_has_category := true;
    elsif v_mode = 'real_estate' then
      select c.id, c.slug, c.name, c.parent_id, c.sort_order
      into v_cat_id, v_cat_slug, v_cat_name, v_cat_parent, v_cat_sort
      from public.real_estate_categories c
      where c.is_active and c.slug = v_seg
      limit 1;

      if v_cat_id is null then
        return jsonb_build_object('ok', false);
      end if;

      v_re_cat_ids := public.tz_realestate_descendants(v_cat_slug);
      v_has_category := true;
    elsif v_mode = 'places' then
      select c.id, c.slug, c.name, c.parent_id, c.sort_order
      into v_cat_id, v_cat_slug, v_cat_name, v_cat_parent, v_cat_sort
      from public.place_categories c
      where c.is_active
        and c.id = any (v_place_ids)
        and c.slug = v_seg
      order by c.parent_id nulls first
      limit 1;

      if v_cat_id is null then
        return jsonb_build_object('ok', false);
      end if;

      v_place_cat_ids := public.tz_place_descendants(v_cat_slug);
      v_has_category := true;
    else
      -- Sanal ikinci-el bölümünde alt kategori adresi açılmaz; tek sayfa yeterli.
      return jsonb_build_object('ok', false);
    end if;
  end if;

  -- 2.4 Hub adresi
  if v_has_district then
    v_hub_path := v_hub_path || '/' || v_district_slug;
  end if;
  if v_section_slug is not null then
    v_hub_path := v_hub_path || '/' || v_section_slug;
  end if;
  if v_has_category then
    if v_mode = 'market' then
      v_hub_path := v_hub_path || '/' || public.tz_hub_short_slug(v_section_slug, v_cat_slug);
    else
      v_hub_path := v_hub_path || '/' || v_cat_slug;
    end if;
  end if;

  -- Şehirler arası iç bağlantı: diğer SEO'su açık şehirler.
  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', c2.slug,
    'name', c2.name,
    'url', '/' || c2.slug
  ) order by c2.name), '[]'::jsonb)
  into v_peer_cities
  from public.cities c2
  where c2.is_active and c2.seo_enabled and c2.id <> v_city_id;

  -- 2.5 İlçe hub'ı / şehir hub'ı: bölümlere göre gerçek içerik sayısı
  if v_section_slug is null then
    v_mode := case when v_has_district then 'district' else 'city' end;

    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', x.slug,
      'name', x.name,
      'kind', x.kind,
      'url', x.url,
      'count', x.n
    ) order by x.sort_order, x.name), '[]'::jsonb)
    into v_sections
    from (
      select
        c.slug,
        c.name,
        c.kind,
        c.sort_order,
        v_base || '/'
          || case when v_has_district then v_district_slug || '/' else '' end
          || c.slug as url,
        case c.kind
          when 'real_estate' then (
            select count(*)
            from public.real_estate_listings l
            join public.profiles p on p.id = l.owner_id
            where l.status = 'published'
              and p.account_status = 'active'
              and l.city_id = v_city_id
              and (not v_has_district or l.district_id = v_district_id)
          )
          when 'place' then (
            select count(*)
            from public.places pl
            where pl.status = 'published'
              and pl.category_id = any (public.tz_place_section_ids(c.slug))
              and pl.city_id = v_city_id
              and (not v_has_district or pl.district_id = v_district_id)
          )
          else (
            select count(*)
            from public.marketplace_listings l
            join public.profiles p on p.id = l.seller_id
            where l.status = 'active'
              and l.moderation_status = 'visible'
              and p.account_status = 'active'
              and (l.expires_at is null or l.expires_at > now())
              and l.category_id = any (public.tz_market_descendants(c.slug))
              and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
              and (not v_has_district or l.district_id = v_district_id)
          )
        end as n
      from public.marketplace_categories c
      where c.parent_id is null and c.is_active

      -- Sanal "İkinci El" bölümü: tüm ürün ilanlarını tek vitrinde toplar.
      union all
      select
        'ikinci-el'::text,
        'İkinci El'::text,
        'product'::text,
        -1,
        v_base || '/'
          || case when v_has_district then v_district_slug || '/' else '' end
          || 'ikinci-el',
        (
          select count(*)
          from public.marketplace_listings l
          join public.profiles p on p.id = l.seller_id
          join public.marketplace_categories c2 on c2.id = l.category_id
          where l.status = 'active'
            and l.moderation_status = 'visible'
            and p.account_status = 'active'
            and (l.expires_at is null or l.expires_at > now())
            and c2.kind = 'product'
            and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
            and (not v_has_district or l.district_id = v_district_id)
        )
    ) x
    where x.n > 0;

    -- Şehir/ilçe toplamı: bölümler birbirini kapsayabildiği için (isletmeler /
    -- turizm, kategori kökleri / ikinci-el) aynı ilanı iki kez saymayız.
    select
      (
        select count(*)
        from public.marketplace_listings l
        join public.profiles p on p.id = l.seller_id
        where l.status = 'active'
          and l.moderation_status = 'visible'
          and p.account_status = 'active'
          and (l.expires_at is null or l.expires_at > now())
          and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
          and (not v_has_district or l.district_id = v_district_id)
      )
      + (
        select count(*)
        from public.real_estate_listings r
        join public.profiles p on p.id = r.owner_id
        where r.status = 'published'
          and p.account_status = 'active'
          and r.city_id = v_city_id
          and (not v_has_district or r.district_id = v_district_id)
      )
      + (
        select count(*)
        from public.places pl
        where pl.status = 'published'
          and pl.city_id = v_city_id
          and (not v_has_district or pl.district_id = v_district_id)
      )
    into v_total;

    -- Şehir/ilçe sayfasında son eklenen ürün ilanları listelenir.
    select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb)
    into v_items
    from (
      select
        jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'url', '/marketplace/' || l.id,
          'price_cents', l.price_cents,
          'currency', l.currency,
          'price_period', l.price_period,
          'condition', l.condition,
          'district', d.name,
          'category_name', c.name,
          'category_slug', c.slug,
          'cover_path', (
            select coalesce(i.thumb_path, i.storage_path)
            from public.marketplace_listing_images i
            where i.listing_id = l.id and i.kind = 'image'
            order by i.is_cover desc, i.sort_order, i.created_at
            limit 1
          ),
          'image_count', (
            select count(*)
            from public.marketplace_listing_images i
            where i.listing_id = l.id and i.kind = 'image'
          ),
          'published_at', coalesce(l.published_at, l.created_at)
        ) as item,
        coalesce(l.published_at, l.created_at) as sort_at
      from public.marketplace_listings l
      join public.profiles p on p.id = l.seller_id
      left join public.marketplace_categories c on c.id = l.category_id
      left join public.districts d on d.id = l.district_id
      where l.status = 'active'
        and l.moderation_status = 'visible'
        and p.account_status = 'active'
        and (l.expires_at is null or l.expires_at > now())
        and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
        and (not v_has_district or l.district_id = v_district_id)
      order by coalesce(l.published_at, l.created_at) desc
      limit v_limit
    ) x;

    select max(coalesce(l.updated_at, l.published_at, l.created_at))
    into v_updated
    from public.marketplace_listings l
    join public.profiles p on p.id = l.seller_id
    where l.status = 'active'
      and l.moderation_status = 'visible'
      and p.account_status = 'active'
      and (l.expires_at is null or l.expires_at > now())
      and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
      and (not v_has_district or l.district_id = v_district_id);

    if not v_has_district then
      select coalesce(jsonb_agg(jsonb_build_object(
        'slug', d.slug,
        'name', d.name,
        'url', v_base || '/' || d.slug,
        'count', x.n
      ) order by x.n desc, d.name), '[]'::jsonb)
      into v_districts
      from public.districts d
      join lateral (
        select
          (select count(*) from public.marketplace_listings l
             join public.profiles p on p.id = l.seller_id
            where l.status = 'active' and l.moderation_status = 'visible'
              and p.account_status = 'active'
              and (l.expires_at is null or l.expires_at > now())
              and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
              and l.district_id = d.id)
          + (select count(*) from public.real_estate_listings r
             join public.profiles p on p.id = r.owner_id
             where r.status = 'published' and p.account_status = 'active'
               and r.city_id = v_city_id and r.district_id = d.id)
          + (select count(*) from public.places pl
             where pl.status = 'published' and pl.city_id = v_city_id and pl.district_id = d.id) as n
      ) x on true
      where d.city_id = v_city_id
        and x.n > 0;
    end if;

    return jsonb_build_object(
      'ok', true,
      'mode', v_mode,
      'path', v_hub_path,
      'city', jsonb_build_object('slug', v_city_slug, 'name', v_city_name),
      'peer_cities', v_peer_cities,
      'total', v_total,
      'items', v_items,
      'sections', v_sections,
      'categories', v_categories,
      'districts', v_districts,
      'section', null,
      'category', null,
      'district', case when v_has_district then jsonb_build_object(
        'id', v_district_id, 'slug', v_district_slug, 'name', v_district_name
      ) end,
      'updated_at', v_updated
    );
  end if;

  -- 2.6 Bölüm / kategori sayfası
  if v_mode = 'market' then
    select count(*), max(coalesce(l.updated_at, l.published_at, l.created_at))
    into v_total, v_updated
    from public.marketplace_listings l
    join public.profiles p on p.id = l.seller_id
    where l.status = 'active'
      and l.moderation_status = 'visible'
      and p.account_status = 'active'
      and (l.expires_at is null or l.expires_at > now())
      and (v_market_ids is null or l.category_id = any (v_market_ids))
      and (not v_has_category or l.category_id = any (v_market_cat_ids))
      and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
      and (not v_has_district or l.district_id = v_district_id);

    select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb)
    into v_items
    from (
      select
        jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'url', '/marketplace/' || l.id,
          'price_cents', l.price_cents,
          'currency', l.currency,
          'price_period', l.price_period,
          'condition', l.condition,
          'district', d.name,
          'category_name', c.name,
          'category_slug', c.slug,
          'cover_path', (
            select coalesce(i.thumb_path, i.storage_path)
            from public.marketplace_listing_images i
            where i.listing_id = l.id and i.kind = 'image'
            order by i.is_cover desc, i.sort_order, i.created_at
            limit 1
          ),
          'image_count', (
            select count(*)
            from public.marketplace_listing_images i
            where i.listing_id = l.id and i.kind = 'image'
          ),
          'published_at', coalesce(l.published_at, l.created_at)
        ) as item,
        coalesce(l.published_at, l.created_at) as sort_at
      from public.marketplace_listings l
      join public.profiles p on p.id = l.seller_id
      left join public.marketplace_categories c on c.id = l.category_id
      left join public.districts d on d.id = l.district_id
      where l.status = 'active'
        and l.moderation_status = 'visible'
        and p.account_status = 'active'
        and (l.expires_at is null or l.expires_at > now())
        and (v_market_ids is null or l.category_id = any (v_market_ids))
        and (not v_has_category or l.category_id = any (v_market_cat_ids))
        and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
        and (not v_has_district or l.district_id = v_district_id)
      order by coalesce(l.published_at, l.created_at) desc
      limit v_limit
    ) x;

    -- İlgili kategoriler: kök bölümde alt gruplar, kategoride kardeş/alt dallar.
    if v_has_category then
      v_link_parent := coalesce(v_cat_parent, v_section_id);
    else
      v_link_parent := v_section_id;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', x.slug,
      'name', x.name,
      'url', x.url,
      'count', x.n
    ) order by x.sort_order, x.name), '[]'::jsonb)
    into v_categories
    from (
      select
        c.slug,
        c.name,
        c.sort_order,
        v_base || '/'
          || case when v_has_district then v_district_slug || '/' else '' end
          || case
               when v_section_slug = 'ikinci-el' then c.slug
               else v_section_slug
                 || case
                      when c.slug = v_section_slug then ''
                      else '/' || public.tz_hub_short_slug(v_section_slug, c.slug)
                    end
             end as url,
        (
          select count(*)
          from public.marketplace_listings l
          join public.profiles p on p.id = l.seller_id
          where l.status = 'active'
            and l.moderation_status = 'visible'
            and p.account_status = 'active'
            and (l.expires_at is null or l.expires_at > now())
            and l.category_id = any (public.tz_market_descendants(c.slug))
            and coalesce(l.city_id, (select d2.city_id from public.districts d2 where d2.id = l.district_id), v_legacy_city_id) = v_city_id
            and (not v_has_district or l.district_id = v_district_id)
        ) as n
      from public.marketplace_categories c
      where c.is_active
        and (
          (v_section_slug = 'ikinci-el' and c.parent_id is null and c.kind = 'product')
          or (v_section_slug <> 'ikinci-el' and c.parent_id = v_link_parent)
        )
    ) x
    where x.n > 0;

  elsif v_mode = 'real_estate' then
    select count(*), max(coalesce(l.updated_at, l.published_at))
    into v_total, v_updated
    from public.real_estate_listings l
    join public.profiles p on p.id = l.owner_id
    where l.status = 'published'
      and p.account_status = 'active'
      and l.city_id = v_city_id
      and (not v_has_category or l.category_id = any (v_re_cat_ids))
      and (not v_has_district or l.district_id = v_district_id);

    select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb)
    into v_items
    from (
      select
        jsonb_build_object(
          'id', l.id,
          'title', l.title,
          'url', '/marketplace/real-estate/' || l.id,
          'price_cents', l.price_cents,
          'currency', l.currency,
          'price_period', l.price_period,
          'listing_kind', l.listing_kind,
          'room_count', l.room_count,
          'gross_m2', l.gross_m2,
          'district', d.name,
          'category_name', c.name,
          'category_slug', c.slug,
          'cover_path', (
            select coalesce(m.thumb_path, m.storage_path)
            from public.real_estate_media m
            where m.listing_id = l.id and m.kind = 'image' and m.status = 'approved'
            order by m.cover desc, m.sort_order, m.created_at
            limit 1
          ),
          'image_count', (
            select count(*)
            from public.real_estate_media m
            where m.listing_id = l.id and m.kind = 'image' and m.status = 'approved'
          ),
          'published_at', l.published_at
        ) as item,
        coalesce(l.published_at, l.updated_at) as sort_at
      from public.real_estate_listings l
      join public.profiles p on p.id = l.owner_id
      left join public.real_estate_categories c on c.id = l.category_id
      left join public.districts d on d.id = l.district_id
      where l.status = 'published'
        and p.account_status = 'active'
        and l.city_id = v_city_id
        and (not v_has_category or l.category_id = any (v_re_cat_ids))
        and (not v_has_district or l.district_id = v_district_id)
      order by coalesce(l.published_at, l.updated_at) desc
      limit v_limit
    ) x;

    v_link_parent := case
      when v_has_category then coalesce(v_cat_parent, v_cat_id)
      else null
    end;

    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', x.slug,
      'name', x.name,
      'url', x.url,
      'count', x.n
    ) order by x.sort_order, x.name), '[]'::jsonb)
    into v_categories
    from (
      select
        c.slug,
        c.name,
        c.sort_order,
        v_base || '/'
          || case when v_has_district then v_district_slug || '/' else '' end
          || 'emlak/' || c.slug as url,
        (
          select count(*)
          from public.real_estate_listings l
          join public.profiles p on p.id = l.owner_id
          where l.status = 'published'
            and p.account_status = 'active'
            and l.city_id = v_city_id
            and l.category_id = any (public.tz_realestate_descendants(c.slug))
            and (not v_has_district or l.district_id = v_district_id)
        ) as n
      from public.real_estate_categories c
      where c.is_active
        and (
          (v_link_parent is not null and c.parent_id = v_link_parent)
          or (v_link_parent is null and c.parent_id is null)
        )
    ) x
    where x.n > 0;

  else
    -- places
    select count(*), max(coalesce(l.updated_at, l.created_at))
    into v_total, v_updated
    from public.places l
    where l.status = 'published'
      and l.city_id = v_city_id
      and (v_place_ids is null or l.category_id = any (v_place_ids))
      and (not v_has_category or l.category_id = any (v_place_cat_ids))
      and (not v_has_district or l.district_id = v_district_id);

    select coalesce(jsonb_agg(item order by sort_at desc), '[]'::jsonb)
    into v_items
    from (
      select
        jsonb_build_object(
          'id', l.id,
          'title', l.name,
          'url', '/marketplace/place/' || l.id,
          'rating', l.rating_avg,
          'review_count', l.review_count,
          'district', d.name,
          'neighborhood', n.name,
          'category_name', c.name,
          'category_slug', c.slug,
          'cover_path', l.cover_path,
          'is_verified', l.is_verified,
          'published_at', l.created_at
        ) as item,
        coalesce(l.updated_at, l.created_at) as sort_at
      from public.places l
      left join public.place_categories c on c.id = l.category_id
      left join public.districts d on d.id = l.district_id
      left join public.neighborhoods n on n.id = l.neighborhood_id
      where l.status = 'published'
        and l.city_id = v_city_id
        and (v_place_ids is null or l.category_id = any (v_place_ids))
        and (not v_has_category or l.category_id = any (v_place_cat_ids))
        and (not v_has_district or l.district_id = v_district_id)
      order by coalesce(l.updated_at, l.created_at) desc
      limit v_limit
    ) x;

    v_link_parent := case
      when v_has_category then coalesce(v_cat_parent, v_cat_id)
      else null
    end;
    if v_link_parent is not null
       and v_place_ids is not null
       and not (v_link_parent = any (v_place_ids)) then
      v_link_parent := null;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', x.slug,
      'name', x.name,
      'url', x.url,
      'count', x.n
    ) order by x.sort_order, x.name), '[]'::jsonb)
    into v_categories
    from (
      select
        c.slug,
        c.name,
        c.sort_order,
        v_base || '/'
          || case when v_has_district then v_district_slug || '/' else '' end
          || v_section_slug || '/' || c.slug as url,
        (
          select count(*)
          from public.places l
          where l.status = 'published'
            and l.city_id = v_city_id
            and l.category_id = any (public.tz_place_descendants(c.slug))
            and (v_place_ids is null or l.category_id = any (v_place_ids))
            and (not v_has_district or l.district_id = v_district_id)
        ) as n
      from public.place_categories c
      where c.is_active
        and (v_place_ids is null or c.id = any (v_place_ids))
        and (
          (v_link_parent is not null and c.parent_id = v_link_parent)
          or (
            v_link_parent is null
            and (c.parent_id is null or not (c.parent_id = any (v_place_ids)))
          )
        )
    ) x
    where x.n > 0;
  end if;

  -- İlgili ilçeler: mevcut bölüm/kategoriye göre gerçek içerik sayısı.
  if v_mode = 'market' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', d.slug,
      'name', d.name,
      'url', v_base || '/' || d.slug || '/' || v_section_slug
        || case
             when not v_has_category then ''
             when v_section_slug = 'ikinci-el' then ''
             else '/' || public.tz_hub_short_slug(v_section_slug, v_cat_slug)
           end,
      'count', x.n
    ) order by x.n desc, d.name), '[]'::jsonb)
    into v_districts
    from public.districts d
    join lateral (
      select count(*) as n
      from public.marketplace_listings l
      join public.profiles p on p.id = l.seller_id
      where l.status = 'active'
        and l.moderation_status = 'visible'
        and p.account_status = 'active'
        and (l.expires_at is null or l.expires_at > now())
        and l.district_id = d.id
        and (v_market_ids is null or l.category_id = any (v_market_ids))
        and (not v_has_category or l.category_id = any (v_market_cat_ids))
    ) x on true
    where d.city_id = v_city_id
      and x.n > 0
      and (not v_has_district or d.id <> v_district_id);
  elsif v_mode = 'real_estate' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', d.slug,
      'name', d.name,
      'url', v_base || '/' || d.slug || '/emlak'
        || case when v_has_category then '/' || v_cat_slug else '' end,
      'count', x.n
    ) order by x.n desc, d.name), '[]'::jsonb)
    into v_districts
    from public.districts d
    join lateral (
      select count(*) as n
      from public.real_estate_listings l
      join public.profiles p on p.id = l.owner_id
      where l.status = 'published'
        and p.account_status = 'active'
        and l.city_id = v_city_id
        and l.district_id = d.id
        and (not v_has_category or l.category_id = any (v_re_cat_ids))
    ) x on true
    where d.city_id = v_city_id
      and x.n > 0
      and (not v_has_district or d.id <> v_district_id);
  else
    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', d.slug,
      'name', d.name,
      'url', v_base || '/' || d.slug || '/' || v_section_slug
        || case when v_has_category then '/' || v_cat_slug else '' end,
      'count', x.n
    ) order by x.n desc, d.name), '[]'::jsonb)
    into v_districts
    from public.districts d
    join lateral (
      select count(*) as n
      from public.places l
      where l.status = 'published'
        and l.city_id = v_city_id
        and l.district_id = d.id
        and (v_place_ids is null or l.category_id = any (v_place_ids))
        and (not v_has_category or l.category_id = any (v_place_cat_ids))
    ) x on true
    where d.city_id = v_city_id
      and x.n > 0
      and (not v_has_district or d.id <> v_district_id);
  end if;

  return jsonb_build_object(
    'ok', true,
    'mode', v_mode,
    'path', v_hub_path,
    'city', jsonb_build_object('slug', v_city_slug, 'name', v_city_name),
    'peer_cities', v_peer_cities,
    'total', v_total,
    'items', v_items,
    'sections', v_sections,
    'categories', v_categories,
    'districts', v_districts,
    'section', jsonb_build_object(
      'slug', v_section_slug,
      'name', v_section_name,
      'kind', v_section_kind,
      'description', v_section_description
    ),
    'category', case when v_has_category then jsonb_build_object(
      'slug', v_cat_slug,
      'name', v_cat_name
    ) end,
    'district', case when v_has_district then jsonb_build_object(
      'id', v_district_id, 'slug', v_district_slug, 'name', v_district_name
    ) end,
    'updated_at', v_updated
  );
end;
$$;

revoke all on function public.seo_hub_page(text[], integer, text) from public, anon, authenticated;
grant execute on function public.seo_hub_page(text[], integer, text) to anon, authenticated, service_role;

comment on function public.seo_hub_page(text[], integer, text) is
  'SEO hub sayfası: /{şehir}[/ilce][/bolum][/kategori] için yayındaki gerçek içerik. Yalnızca is_active + seo_enabled şehirler. Boş/geçersiz yol ok=false döner.';
