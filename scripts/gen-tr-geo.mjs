import { writeFileSync } from 'node:fs';

const PLATES = {
  'Adana':1,'Adıyaman':2,'Afyonkarahisar':3,'Ağrı':4,'Amasya':5,'Ankara':6,'Antalya':7,
  'Artvin':8,'Aydın':9,'Balıkesir':10,'Bilecik':11,'Bingöl':12,'Bitlis':13,'Bolu':14,
  'Burdur':15,'Bursa':16,'Çanakkale':17,'Çankırı':18,'Çorum':19,'Denizli':20,
  'Diyarbakır':21,'Edirne':22,'Elazığ':23,'Erzincan':24,'Erzurum':25,'Eskişehir':26,
  'Gaziantep':27,'Giresun':28,'Gümüşhane':29,'Hakkari':30,'Hatay':31,'Isparta':32,
  'Mersin':33,'İstanbul':34,'İzmir':35,'Kars':36,'Kastamonu':37,'Kayseri':38,
  'Kırklareli':39,'Kırşehir':40,'Kocaeli':41,'Konya':42,'Kütahya':43,'Malatya':44,
  'Manisa':45,'Kahramanmaraş':46,'Mardin':47,'Muğla':48,'Muş':49,'Nevşehir':50,
  'Niğde':51,'Ordu':52,'Rize':53,'Sakarya':54,'Samsun':55,'Siirt':56,'Sinop':57,
  'Sivas':58,'Tekirdağ':59,'Tokat':60,'Trabzon':61,'Tunceli':62,'Şanlıurfa':63,
  'Uşak':64,'Van':65,'Yozgat':66,'Zonguldak':67,'Aksaray':68,'Bayburt':69,
  'Karaman':70,'Kırıkkale':71,'Batman':72,'Şırnak':73,'Bartın':74,'Ardahan':75,
  'Iğdır':76,'Yalova':77,'Karabük':78,'Kilis':79,'Osmaniye':80,'Düzce':81,
};

const res = await fetch('https://turkiyeapi.dev/api/v1/provinces?limit=100');
const json = await res.json();
const provinces = json.data;
if (!Array.isArray(provinces) || provinces.length !== 81) {
  throw new Error(`Beklenen 81 il, gelen: ${provinces?.length}`);
}
const missing = provinces.filter((p) => !PLATES[p.name]);
if (missing.length) throw new Error('plaka eşleşmeyen: ' + missing.map(p=>p.name).join(','));
console.log('81 il ok, plaka=id dogrulandi. İlçe sayısı:', provinces.reduce((s,p)=>s+p.districts.length,0));

const slug = (s) =>
  s.toLowerCase('tr-TR')
    .replaceAll('ç','c').replaceAll('ğ','g').replaceAll('ı','i')
    .replaceAll('ö','o').replaceAll('ş','s').replaceAll('ü','u')
    .replace(/[^a-z0-9]+/g,'').slice(0,80);
const q = (s) => `'${String(s).replaceAll("'","''")}'`;

const cityRows = provinces.map((p) =>
  `(${PLATES[p.name]},${q(p.name)},${q(slug(p.name))},'TR','Europe/Istanbul',${p.coordinates.latitude},${p.coordinates.longitude},false,'turkiyeapi.dev',${q(p.region?.tr ?? '')},false,false)`
).join(',\n');

const districtRows = provinces.flatMap((p) =>
  p.districts.map((d) =>
    `(${d.id},(select id from public.cities where plate_code=${PLATES[p.name]}),${q(d.name)},${q(slug(d.name))},${d.population ?? 'null'},${d.area ?? 'null'},${q(`${d.name}, ${p.name}, Türkiye`)},'turkiyeapi.dev')`
  )
).join(',\n');

const sql = `-- 0356_turkiye_geo.sql
-- Tum Turkiye: 81 il + tum ilceler (turkiyeapi.dev). Yeni iller is_active=false
-- kalir: kesfet hizmet bolgesi degismez; ilan formu geo_cities() ile hepsini
-- listeler. Konum dogrulamasi Trabzon bbox'tan Turkiye bbox'ina genisletildi.

-- Var olan sehir kaydinda yanlis plaka: Giresun 45 -> 28 (45 Manisa'nin).
update public.cities set plate_code = 28 where slug = 'giresun' and plate_code = 45;

insert into public.cities
  (plate_code, name, slug, country_code, timezone, center_lat, center_lng, is_active, data_source, region, seo_enabled, news_enabled)
values
${cityRows}
on conflict (plate_code) do update
set name = excluded.name,
    center_lat = excluded.center_lat,
    center_lng = excluded.center_lng;

insert into public.districts
  (id, city_id, name, slug, population, area_km2, geocode_label, data_source)
values
${districtRows}
on conflict do nothing;

-- Turkiye geneli kaba sınır (Trabzon bbox'inin ilan akislarindaki yerini alir).
create or replace function public.tz_in_turkiye_bbox(p_lat double precision, p_lng double precision)
returns boolean
language sql
immutable
as $fn$
  select p_lat between 35.80 and 42.30 and p_lng between 25.50 and 44.90;
$fn$;

-- Ilan formu icin tum iller (aktiflikten bagimsiz — ilan her ile verilebilir).
create or replace function public.geo_cities()
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $fn$
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id,
      'name', c.name,
      'slug', c.slug,
      'plate_code', c.plate_code,
      'lat', c.center_lat,
      'lng', c.center_lng,
      'is_active', c.is_active
    ) order by c.plate_code)
    from public.cities c
  ), '[]'::jsonb);
end;
$fn$;

-- Secilen ilin ilce + mahalleleri (explore_bootstrap ile ayni sekilde).
create or replace function public.geo_city_districts(p_city_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $fn$
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id,
      'name', d.name,
      'slug', d.slug,
      'lat', d.center_lat,
      'lng', d.center_lng,
      'neighborhoods', coalesce((
        select jsonb_agg(jsonb_build_object('id', n.id, 'name', n.name, 'slug', n.slug)
                         order by n.name)
        from public.neighborhoods n where n.district_id = d.id
      ), '[]'::jsonb)
    ) order by d.name)
    from public.districts d where d.city_id = p_city_id
  ), '[]'::jsonb);
end;
$fn$;

-- Marketplace konum dogrulamasi: Trabzon bbox -> Turkiye bbox.
create or replace function public.tz_market_apply_location(p_payload jsonb, p_uid uuid)
 returns jsonb
 language plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_district_id bigint := nullif(p_payload ->> 'district_id', '')::bigint;
  v_neighborhood_id bigint := nullif(p_payload ->> 'neighborhood_id', '')::bigint;
  v_city_id uuid := nullif(p_payload ->> 'city_id', '')::uuid;
  v_lat double precision := nullif(p_payload ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p_payload ->> 'lng', '')::double precision;
  v_district record;
begin
  if v_district_id is not null then
    select d.id, d.name, d.city_id into v_district
    from public.districts d where d.id = v_district_id;

    if not found then
      raise exception 'invalid_district' using errcode = '22023';
    end if;

    v_city_id := coalesce(v_city_id, v_district.city_id);
  end if;

  if v_neighborhood_id is not null and not exists (
    select 1 from public.neighborhoods n
    where n.id = v_neighborhood_id
      and (v_district_id is null or n.district_id = v_district_id)
  ) then
    raise exception 'invalid_neighborhood' using errcode = '22023';
  end if;

  if v_lat is not null and v_lng is not null
     and not public.tz_in_turkiye_bbox(v_lat, v_lng) then
    raise exception 'outside_service_area' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'city_id', v_city_id,
    'district_id', v_district_id,
    'neighborhood_id', v_neighborhood_id,
    'district', v_district.name,
    'lat', case when v_lat is not null and v_lng is not null then v_lat else null end,
    'lng', case when v_lat is not null and v_lng is not null then v_lng else null end
  );
end;
$function$;

-- Emlak geo guard trigger'i: Trabzon bbox -> Turkiye bbox.
create or replace function public.re_listings_geo_guard()
 returns trigger
 language plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_district_city uuid;
  v_hood_district bigint;
  v_category_kind text;
begin
  if not public.tz_in_turkiye_bbox(new.lat, new.lng) then
    raise exception 'outside_service_area' using errcode = '22023';
  end if;

  select city_id into v_district_city from public.districts where id = new.district_id;
  if v_district_city is null or v_district_city <> new.city_id then
    raise exception 'invalid_district' using errcode = '22023';
  end if;

  if new.neighborhood_id is not null then
    select district_id into v_hood_district
    from public.neighborhoods where id = new.neighborhood_id;
    if v_hood_district is null or v_hood_district <> new.district_id then
      raise exception 'invalid_neighborhood' using errcode = '22023';
    end if;
  end if;

  select listing_kind into v_category_kind
  from public.real_estate_categories where id = new.category_id;
  if v_category_kind is null or v_category_kind <> new.listing_kind then
    raise exception 'invalid_listing_category' using errcode = '22023';
  end if;

  new.geog := st_setsrid(st_makepoint(new.lng, new.lat), 4326)::geography;

  if new.hide_exact_location then
    -- ~110 m hassasiyet: konut kapi numarasi ve kesin konum sizmaz.
    new.public_lat := round(new.lat::numeric, 3)::double precision;
    new.public_lng := round(new.lng::numeric, 3)::double precision;
  else
    new.public_lat := new.lat;
    new.public_lng := new.lng;
  end if;
  new.public_geog := st_setsrid(st_makepoint(new.public_lng, new.public_lat), 4326)::geography;

  if new.status = 'published' and new.published_at is null then
    raise exception 'publish_requires_published_at' using errcode = '22023';
  end if;

  return new;
end;
$function$;
`;

writeFileSync('supabase/migrations/0356_turkiye_geo.sql', sql);
console.log('yazildi: supabase/migrations/0356_turkiye_geo.sql', sql.length, 'byte');
