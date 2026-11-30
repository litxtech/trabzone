-- 0252_multi_city_seo.sql
-- Karadeniz çok-şehir SEO altyapısı.
--
-- 1) cities tablosuna `region` ve `seo_enabled` alanları eklenir. `seo_enabled`
--    yalnızca içerik/altyapısı hazır olan şehirler için admin tarafından
--    açılır; SEO motoru bu bayrağı kontrol eder.
-- 2) Rize, Giresun, Ordu, Artvin, Gümüşhane illeri ve ilçeleri eklenir.
--    Kaynak: turkiyeapi.dev (0047_geo_seed.sql ile aynı kamuya açık kaynak).
--    Trabzon verilerine dokunulmaz.
-- 3) `tz_in_trabzon_bbox` aktif servis bölgelerine göre çalışacak şekilde
--    genişletilir; CHECK kısıtları Türkiye sınırlarına açılır (asıl kontrol
--    service_regions + geo guard tetikleyicilerinde kalır).
-- 4) `seo_hub_page` ve `seo_hub_urls` şehir parametresi alacak şekilde
--    yeniden yazılır. Mevcut /trabzon URL'leri geriye dönük uyumludur.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Şehir şema genişletmesi
-- ---------------------------------------------------------------------------

alter table public.cities
  add column if not exists region text,
  add column if not exists seo_enabled boolean not null default false;

update public.cities
   set region = 'Karadeniz', seo_enabled = true
 where plate_code = 61;

comment on column public.cities.seo_enabled is
  'true ise şehir ve ilçe hub sayfaları SEO''ya açılır. İçerik altyapısı hazır olmadan açılmaz.';
comment on column public.cities.region is
  'Coğrafi bölge (ör. Karadeniz). UI ve SEO metaverisi için.';

-- ---------------------------------------------------------------------------
-- 2. Karadeniz şehirleri ve ilçeleri
-- ---------------------------------------------------------------------------

insert into public.cities (plate_code, name, slug, country_code, timezone, center_lat, center_lng, is_active, seo_enabled, region, data_source)
values
  (53, 'Rize',      'rize',      'TR', 'Europe/Istanbul', 41.02083, 40.52361, true, false, 'Karadeniz', 'turkiyeapi.dev'),
  (45, 'Giresun',   'giresun',   'TR', 'Europe/Istanbul', 40.91667, 38.40000, true, false, 'Karadeniz', 'turkiyeapi.dev'),
  (52, 'Ordu',      'ordu',      'TR', 'Europe/Istanbul', 40.98333, 37.88333, true, false, 'Karadeniz', 'turkiyeapi.dev'),
  (08, 'Artvin',    'artvin',    'TR', 'Europe/Istanbul', 41.18222, 41.81889, true, false, 'Karadeniz', 'turkiyeapi.dev'),
  (29, 'Gümüşhane', 'gumushane', 'TR', 'Europe/Istanbul', 40.45000, 39.48333, true, false, 'Karadeniz', 'turkiyeapi.dev')
on conflict (plate_code) do update
  set name = excluded.name, slug = excluded.slug, is_active = true,
      region = excluded.region, data_source = excluded.data_source;

-- İlçe slug'ı SQL tarafında üretilir (Türkçe karakterler ASCII'ye çevrilir).
insert into public.districts (id, city_id, name, slug, population, data_source)
select v.id, c.id, v.name,
       trim(both '-' from regexp_replace(
         translate(lower(translate(v.name, 'İ', 'I')), 'çğıöşü', 'cgiosu'),
         '[^a-z0-9]+', '-', 'g')),
       v.population, 'turkiyeapi.dev'
from (values
  -- Rize (53)
  (1146::bigint, 53, 'Ardeşen', 43519),
  (1228::bigint, 53, 'Çamlıhemşin', 7051),
  (1241::bigint, 53, 'Çayeli', 42032),
  (1908::bigint, 53, 'Derepazarı', 6772),
  (1332::bigint, 53, 'Fındıklı', 16388),
  (1796::bigint, 53, 'Güneysu', 15013),
  (1943::bigint, 53, 'Hemşin', 2299),
  (1405::bigint, 53, 'İkizdere', 6287),
  (1949::bigint, 53, 'İyidere', 8495),
  (1428::bigint, 53, 'Kalkandere', 13350),
  (1586::bigint, 53, 'Merkez', 153597),
  (1569::bigint, 53, 'Pazar', 32144),
  -- Giresun (45)
  (1133::bigint, 45, 'Alucra', 8473),
  (1212::bigint, 45, 'Bulancak', 70397),
  (1893::bigint, 45, 'Çamoluk', 5709),
  (1894::bigint, 45, 'Çanakçı', 5783),
  (1272::bigint, 45, 'Dereli', 20100),
  (1912::bigint, 45, 'Doğankent', 7327),
  (1320::bigint, 45, 'Espiye', 39182),
  (1324::bigint, 45, 'Eynesil', 12548),
  (1361::bigint, 45, 'Görele', 31536),
  (1930::bigint, 45, 'Güce', 8194),
  (1465::bigint, 45, 'Keşap', 20859),
  (1352::bigint, 45, 'Merkez', 143915),
  (1837::bigint, 45, 'Piraziz', 15109),
  (1654::bigint, 45, 'Şebinkarahisar', 19130),
  (1678::bigint, 45, 'Tirebolu', 32124),
  (1854::bigint, 45, 'Yağlıdere', 14688),
  -- Ordu (52)
  (1119::bigint, 52, 'Akkuş', 20465),
  (2103::bigint, 52, 'Altınordu', 239714),
  (1158::bigint, 52, 'Aybastı', 19784),
  (1891::bigint, 52, 'Çamaş', 8407),
  (1897::bigint, 52, 'Çatalpınar', 12888),
  (1900::bigint, 52, 'Çaybaşı', 11656),
  (1328::bigint, 52, 'Fatsa', 129844),
  (1358::bigint, 52, 'Gölköy', 24780),
  (1795::bigint, 52, 'Gülyalı', 8881),
  (1797::bigint, 52, 'Gürgentepe', 12499),
  (1947::bigint, 52, 'İkizce', 12537),
  (1950::bigint, 52, 'Kabadüz', 6794),
  (1951::bigint, 52, 'Kabataş', 9949),
  (1482::bigint, 52, 'Korgan', 26428),
  (1493::bigint, 52, 'Kumru', 27638),
  (1525::bigint, 52, 'Mesudiye', 11829),
  (1573::bigint, 52, 'Perşembe', 30053),
  (1696::bigint, 52, 'Ulubey', 18027),
  (1706::bigint, 52, 'Ünye', 135914),
  -- Artvin (8)
  (1145::bigint, 8, 'Ardanuç', 10889),
  (1147::bigint, 8, 'Arhavi', 22025),
  (1202::bigint, 8, 'Borçka', 21628),
  (1395::bigint, 8, 'Hopa', 27844),
  (2105::bigint, 8, 'Kemalpaşa', 9263),
  (1152::bigint, 8, 'Merkez', 35710),
  (1828::bigint, 8, 'Murgul', 6457),
  (1653::bigint, 8, 'Şavşat', 16151),
  (1736::bigint, 8, 'Yusufeli', 17564),
  -- Gümüşhane (29)
  (1458::bigint, 29, 'Kelkit', 38520),
  (1822::bigint, 29, 'Köse', 6107),
  (1971::bigint, 29, 'Kürtün', 11327),
  (1369::bigint, 29, 'Merkez', 54697),
  (1660::bigint, 29, 'Şiran', 18377),
  (1684::bigint, 29, 'Torul', 9779)
) as v(id, plate, name, population)
join public.cities c on c.plate_code = v.plate
on conflict (id) do update
  set name = excluded.name, slug = excluded.slug, population = excluded.population;

-- Servis bölgeleri: henüz aktif DEĞİL (launch_phase='phase_2'). Şehir
-- operasyonu başlatıldığında is_active=true yapılır; geo guard yalnızca
-- aktif bölgeleri kabul eder.
insert into public.service_regions (city_id, name, is_active, launch_phase, min_lat, max_lat, min_lng, max_lng, notes)
select c.id, c.name, false, 'phase_2',
       b.min_lat, b.max_lat, b.min_lng, b.max_lng,
       'Karadeniz Faz 2 hizmet kutusu; il sınırı değil, yaklaşık çalışma alanı.'
from (values
  (53, 40.50, 41.30, 40.25, 41.40),
  (45, 40.20, 41.10, 37.90, 39.30),
  (52, 40.30, 41.20, 37.20, 38.80),
  (08, 40.70, 41.70, 40.90, 42.40),
  (29, 39.80, 40.90, 38.20, 40.10)
) as b(plate, min_lat, max_lat, min_lng, max_lng)
join public.cities c on c.plate_code = b.plate
on conflict (city_id) do update
  set name = excluded.name, min_lat = excluded.min_lat, max_lat = excluded.max_lat,
      min_lng = excluded.min_lng, max_lng = excluded.max_lng;

-- ---------------------------------------------------------------------------
-- 3. Coğrafi koruma: tek Trabzon kutusu -> tüm aktif servis bölgeleri
-- ---------------------------------------------------------------------------
-- Fonksiyon adı geriye dönük uyumluluk için korunur; artık "aktif herhangi bir
-- service_regions kaydının bounding box'ı içinde mi" sorusunu yanıtlar.

create or replace function public.tz_in_trabzon_bbox(
  p_lat double precision,
  p_lng double precision
)
returns boolean
language sql
stable
as $$
  select p_lat is not null and p_lng is not null
     and exists (
       select 1
       from public.service_regions sr
       where sr.is_active
         and p_lat between sr.min_lat and sr.max_lat
         and p_lng between sr.min_lng and sr.max_lng
     );
$$;

comment on function public.tz_in_trabzon_bbox(double precision, double precision) is
  'Servis alanı kontrolü: nokta aktif herhangi bir service_regions kutusu içinde mi. (Ad geriye dönük uyumluluk için korundu.)';

-- CHECK kısıtları Türkiye geneline açılır; bölge bazlı asıl kontrol
-- service_regions + geo guard tetikleyicilerinde kalır.
alter table public.places drop constraint if exists places_lat_check;
alter table public.places drop constraint if exists places_lng_check;
alter table public.places
  add constraint places_lat_check check (lat between 35 and 43),
  add constraint places_lng_check check (lng between 25 and 45);

alter table public.real_estate_listings drop constraint if exists re_listings_lat_check;
alter table public.real_estate_listings drop constraint if exists re_listings_lng_check;
alter table public.real_estate_listings
  add constraint re_listings_lat_check check (lat between 35 and 43),
  add constraint re_listings_lng_check check (lng between 25 and 45);

alter table public.marketplace_listings drop constraint if exists marketplace_listings_coords_check;
alter table public.marketplace_listings
  add constraint marketplace_listings_coords_check check (
    (lat is null and lng is null)
    or (lat between 35 and 43 and lng between 25 and 45)
  );

-- ---------------------------------------------------------------------------
-- 4. Mevcut ilanların ilçe/şehir alanlarını metin ilçe adından türet
-- ---------------------------------------------------------------------------
-- Eski kayıtlar `district` metni taşır; `district_id`/`city_id` geriye dönük
-- doldurulur. Yalnızca Trabzon ilçeleriyle eşleşme yapılır (tüm mevcut içerik
-- Trabzon'dur); birden fazla şehirde aynı isimli ilçe varsa eşleşme yapılmaz.

update public.marketplace_listings l
   set district_id = d.id,
       city_id = coalesce(l.city_id, d.city_id)
  from public.districts d
  join public.cities c on c.id = d.city_id and c.plate_code = 61
 where l.district_id is null
   and l.district is not null
   and lower(d.name) = lower(l.district);

-- Yeni kayıtlarda `district` metni verilip id alanları boşsa, ilçe adının
-- aktif şehirlerde TEK bir eşleşmesi varsa otomatik türet. Belirsiz isimlerde
-- (ör. birden çok şehirde "Merkez") dokunulmaz; admin paneli çözer.
create or replace function public.tz_marketplace_derive_geo()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_matches bigint[];
begin
  if new.district_id is null and new.district is not null and btrim(new.district) <> '' then
    select array_agg(d.id order by d.id)
      into v_matches
      from public.districts d
      join public.cities c on c.id = d.city_id and c.is_active
     where lower(d.name) = lower(btrim(new.district));

    if v_matches is not null and array_length(v_matches, 1) = 1 then
      new.district_id := v_matches[1];
      if new.city_id is null then
        select d.city_id into new.city_id
          from public.districts d where d.id = new.district_id;
      end if;
    end if;
  end if;

  if new.city_id is null and new.district_id is not null then
    select d.city_id into new.city_id
      from public.districts d where d.id = new.district_id;
  end if;

  return new;
end;
$$;

drop trigger if exists marketplace_listings_geo_derive on public.marketplace_listings;
create trigger marketplace_listings_geo_derive
  before insert or update of district, city_id, district_id
  on public.marketplace_listings
  for each row execute function public.tz_marketplace_derive_geo();

-- ---------------------------------------------------------------------------
-- 5. seo_hub_page — şehir parametreli sürüm
-- ---------------------------------------------------------------------------
-- Geriye dönük uyumluluk: p_city_slug verilmezse 'trabzon' kabul edilir.
-- `seo_enabled=false` olan şehirlerde tüm hub yolları ok=false döner
-- (API katmanı 404 + noindex verir).

-- Eski iki parametreli imza kaldırılır; üç parametreli sürüm varsayılan
-- 'trabzon' ile geriye dönük uyumludur.
drop function if exists public.seo_hub_page(text[], integer);

-- Kart kapaklarında küçük görsel için opsiyonel thumbnail yolu.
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

-- ---------------------------------------------------------------------------
-- 6. seo_hub_urls — çok şehirli sitemap üretimi
-- ---------------------------------------------------------------------------
-- Yalnızca seo_enabled şehirlerin, gerçek içerik bulunan hub adresleri listelenir.
-- Pazar yolu biçimi: /{şehir}, /{şehir}/{ilçe}, /{şehir}/{bölüm}[/kategori].

create or replace function public.seo_hub_urls(
  p_limit integer default 20000,
  p_offset integer default 0
)
returns table (path text, mode text, item_count bigint, updated_at timestamptz)
language sql
stable
security definer
set search_path = public, extensions
as $$
  with recursive
  market_chain as (
    select c.id as leaf_id, c.id as anc_id, c.slug as anc_slug, c.parent_id as anc_parent_id,
           1 as depth
    from public.marketplace_categories c
    where c.is_active
    union all
    select cc.leaf_id, p.id, p.slug, p.parent_id, cc.depth + 1
    from market_chain cc
    join public.marketplace_categories p on p.id = cc.anc_parent_id
  ),
  market_root as (
    select distinct on (leaf_id) leaf_id, anc_slug as root_slug
    from market_chain
    order by leaf_id, depth desc
  ),
  -- İlanın etkin şehri: city_id -> ilçenin şehri -> tarihsel varsayılan (Trabzon)
  market_counts as (
    select l.category_id, l.district_id,
           coalesce(l.city_id, dc.city_id,
                    (select c0.id from public.cities c0 where c0.slug = 'trabzon' limit 1)) as city_id,
           count(*)::bigint as n,
           max(coalesce(l.updated_at, l.published_at, l.created_at)) as up
    from public.marketplace_listings l
    join public.profiles p on p.id = l.seller_id
    left join public.districts dc on dc.id = l.district_id
    where l.status = 'active'
      and l.moderation_status = 'visible'
      and p.account_status = 'active'
      and (l.expires_at is null or l.expires_at > now())
    group by 1, 2, 3
  ),
  market_urls as (
    select
      '/' || cty.slug || '/' || d.slug || '/'
        || r.root_slug
        || case
             when cc.anc_slug = r.root_slug then ''
             else '/' || public.tz_hub_short_slug(r.root_slug, cc.anc_slug)
           end as path,
      'market'::text as mode,
      sum(m.n)::bigint as item_count,
      max(m.up) as updated_at
    from market_counts m
    join market_chain cc on cc.leaf_id = m.category_id
    join market_root r on r.leaf_id = m.category_id
    join public.districts d on d.id = m.district_id
    join public.cities cty on cty.id = m.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
    union all
    select
      '/' || cty.slug || '/'
        || r.root_slug
        || case
             when cc.anc_slug = r.root_slug then ''
             else '/' || public.tz_hub_short_slug(r.root_slug, cc.anc_slug)
           end as path,
      'market'::text as mode,
      sum(m.n)::bigint as item_count,
      max(m.up) as updated_at
    from market_counts m
    join market_chain cc on cc.leaf_id = m.category_id
    join market_root r on r.leaf_id = m.category_id
    join public.cities cty on cty.id = m.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
  ),
  second_hand as (
    select
      '/' || cty.slug || '/' || d.slug || '/ikinci-el' as path,
      'market'::text as mode,
      sum(m.n)::bigint as item_count,
      max(m.up) as updated_at
    from market_counts m
    join public.marketplace_categories c on c.id = m.category_id and c.kind = 'product'
    join public.districts d on d.id = m.district_id
    join public.cities cty on cty.id = m.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
    union all
    select
      '/' || cty.slug || '/ikinci-el' as path,
      'market'::text as mode,
      sum(m.n)::bigint as item_count,
      max(m.up) as updated_at
    from market_counts m
    join public.marketplace_categories c on c.id = m.category_id and c.kind = 'product'
    join public.cities cty on cty.id = m.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
  ),
  realestate_chain as (
    select c.id as leaf_id, c.id as anc_id, c.slug as anc_slug, c.parent_id as anc_parent_id
    from public.real_estate_categories c
    where c.is_active
    union all
    select rc.leaf_id, p.id, p.slug, p.parent_id
    from realestate_chain rc
    join public.real_estate_categories p on p.id = rc.anc_parent_id
  ),
  realestate_counts as (
    select l.category_id, l.district_id, l.city_id,
           count(*)::bigint as n,
           max(coalesce(l.updated_at, l.published_at)) as up
    from public.real_estate_listings l
    join public.profiles p on p.id = l.owner_id
    where l.status = 'published' and p.account_status = 'active'
    group by 1, 2, 3
  ),
  realestate_urls as (
    select
      '/' || cty.slug || '/' || d.slug || '/emlak/' || rc.anc_slug as path,
      'real_estate'::text as mode,
      sum(r.n)::bigint as item_count,
      max(r.up) as updated_at
    from realestate_counts r
    join realestate_chain rc on rc.leaf_id = r.category_id
    join public.districts d on d.id = r.district_id
    join public.cities cty on cty.id = r.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
    union all
    select
      '/' || cty.slug || '/emlak/' || rc.anc_slug as path,
      'real_estate'::text as mode,
      sum(r.n)::bigint as item_count,
      max(r.up) as updated_at
    from realestate_counts r
    join realestate_chain rc on rc.leaf_id = r.category_id
    join public.cities cty on cty.id = r.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
  ),
  realestate_section as (
    select
      '/' || cty.slug || '/' || d.slug || '/emlak' as path,
      'real_estate'::text as mode,
      sum(r.n)::bigint as item_count,
      max(r.up) as updated_at
    from realestate_counts r
    join public.districts d on d.id = r.district_id
    join public.cities cty on cty.id = r.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
    union all
    select
      '/' || cty.slug || '/emlak' as path,
      'real_estate'::text as mode,
      sum(r.n)::bigint as item_count,
      max(r.up) as updated_at
    from realestate_counts r
    join public.cities cty on cty.id = r.city_id and cty.is_active and cty.seo_enabled
    group by 1, 2
  ),
  place_chain as (
    select c.id as leaf_id, c.id as anc_id, c.slug as anc_slug, c.parent_id as anc_parent_id
    from public.place_categories c
    where c.is_active
    union all
    select pc.leaf_id, p.id, p.slug, p.parent_id
    from place_chain pc
    join public.place_categories p on p.id = pc.anc_parent_id
  ),
  place_counts as (
    select l.category_id, l.district_id, l.city_id,
           count(*)::bigint as n,
           max(coalesce(l.updated_at, l.created_at)) as up
    from public.places l
    where l.status = 'published'
    group by 1, 2, 3
  ),
  place_section_map as (
    select 'isletmeler'::text as section_slug
    union all
    select 'turizm-konaklama'::text
  ),
  place_urls as (
    select
      '/' || cty.slug || '/' || d.slug || '/' || s.section_slug || '/' || pc.anc_slug as path,
      'places'::text as mode,
      sum(p.n)::bigint as item_count,
      max(p.up) as updated_at
    from place_counts p
    join place_chain pc on pc.leaf_id = p.category_id
    cross join place_section_map s
    join public.districts d on d.id = p.district_id
    join public.cities cty on cty.id = p.city_id and cty.is_active and cty.seo_enabled
    where pc.anc_id = any (public.tz_place_section_ids(s.section_slug))
      and p.category_id = any (public.tz_place_section_ids(s.section_slug))
    group by 1, 2
    union all
    select
      '/' || cty.slug || '/' || s.section_slug || '/' || pc.anc_slug as path,
      'places'::text as mode,
      sum(p.n)::bigint as item_count,
      max(p.up) as updated_at
    from place_counts p
    join place_chain pc on pc.leaf_id = p.category_id
    cross join place_section_map s
    join public.cities cty on cty.id = p.city_id and cty.is_active and cty.seo_enabled
    where pc.anc_id = any (public.tz_place_section_ids(s.section_slug))
      and p.category_id = any (public.tz_place_section_ids(s.section_slug))
    group by 1, 2
  ),
  turizm_section as (
    select
      '/' || cty.slug || '/' || d.slug || '/turizm-konaklama' as path,
      'places'::text as mode,
      sum(p.n)::bigint as item_count,
      max(p.up) as updated_at
    from place_counts p
    join public.districts d on d.id = p.district_id
    join public.cities cty on cty.id = p.city_id and cty.is_active and cty.seo_enabled
    where p.category_id = any (public.tz_place_section_ids('turizm-konaklama'))
    group by 1, 2
    union all
    select
      '/' || cty.slug || '/turizm-konaklama' as path,
      'places'::text as mode,
      sum(p.n)::bigint as item_count,
      max(p.up) as updated_at
    from place_counts p
    join public.cities cty on cty.id = p.city_id and cty.is_active and cty.seo_enabled
    where p.category_id = any (public.tz_place_section_ids('turizm-konaklama'))
    group by 1, 2
  ),
  isletmeler_section as (
    select
      '/' || cty.slug || '/' || d.slug || '/isletmeler' as path,
      'places'::text as mode,
      sum(p.n)::bigint as item_count,
      max(p.up) as updated_at
    from place_counts p
    join public.districts d on d.id = p.district_id
    join public.cities cty on cty.id = p.city_id and cty.is_active and cty.seo_enabled
    where p.category_id = any (public.tz_place_section_ids('isletmeler'))
    group by 1, 2
    union all
    select
      '/' || cty.slug || '/isletmeler' as path,
      'places'::text as mode,
      sum(p.n)::bigint as item_count,
      max(p.up) as updated_at
    from place_counts p
    join public.cities cty on cty.id = p.city_id and cty.is_active and cty.seo_enabled
    where p.category_id = any (public.tz_place_section_ids('isletmeler'))
    group by 1, 2
  ),
  combined as (
    select * from market_urls
    union all select * from second_hand
    union all select * from realestate_urls
    union all select * from realestate_section
    union all select * from place_urls
    union all select * from turizm_section
    union all select * from isletmeler_section
  ),
  merged as (
    select c.path, min(c.mode) as mode, sum(c.item_count)::bigint as item_count,
           max(c.updated_at) as updated_at
    from combined c
    group by c.path
  ),
  -- Şehir ana sayfaları: seo_enabled şehirlerde gerçek içerik varsa listelenir.
  city_rows as (
    select
      '/' || c.slug as path,
      'city'::text as mode,
      (
        (
          select count(*)
          from public.marketplace_listings l
          join public.profiles p on p.id = l.seller_id
          left join public.districts dc on dc.id = l.district_id
          where l.status = 'active'
            and l.moderation_status = 'visible'
            and p.account_status = 'active'
            and (l.expires_at is null or l.expires_at > now())
            and coalesce(l.city_id, dc.city_id,
                         (select c0.id from public.cities c0 where c0.slug = 'trabzon' limit 1)) = c.id
        )
        + (
          select count(*)
          from public.real_estate_listings r
          join public.profiles p on p.id = r.owner_id
          where r.status = 'published'
            and p.account_status = 'active'
            and r.city_id = c.id
        )
        + (
          select count(*)
          from public.places pl
          where pl.status = 'published'
            and pl.city_id = c.id
        )
      )::bigint as item_count,
      greatest(
        (
          select max(coalesce(l.updated_at, l.published_at, l.created_at))
          from public.marketplace_listings l
          join public.profiles p on p.id = l.seller_id
          left join public.districts dc on dc.id = l.district_id
          where l.status = 'active'
            and l.moderation_status = 'visible'
            and p.account_status = 'active'
            and (l.expires_at is null or l.expires_at > now())
            and coalesce(l.city_id, dc.city_id,
                         (select c0.id from public.cities c0 where c0.slug = 'trabzon' limit 1)) = c.id
        ),
        (
          select max(coalesce(r.updated_at, r.published_at))
          from public.real_estate_listings r
          join public.profiles p on p.id = r.owner_id
          where r.status = 'published'
            and p.account_status = 'active'
            and r.city_id = c.id
        ),
        (
          select max(coalesce(pl.updated_at, pl.created_at))
          from public.places pl
          where pl.status = 'published'
            and pl.city_id = c.id
        )
      ) as updated_at
    from public.cities c
    where c.is_active and c.seo_enabled
  ),
  all_urls as (
    select * from city_rows where item_count > 0
    union all
    select * from merged where item_count > 0
  )
  select u.path, u.mode, u.item_count, u.updated_at
  from all_urls u
  order by 3 desc, 1
  limit least(greatest(coalesce(p_limit, 20000), 1), 40000)
  offset greatest(coalesce(p_offset, 0), 0);
$$;
