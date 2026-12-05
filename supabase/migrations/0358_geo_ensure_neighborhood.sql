-- 0358_geo_ensure_neighborhood.sql
-- Mahalle seed'i yalniz Trabzon'da var (0047); diger illerin ilcelerinde
-- neighborhoods bos. Haritadan secimde reverse geocode mahalle adini cozer;
-- DB'de yoksa bu RPC ile tembel-seed edilir (data_source='mapbox').
-- Boylece mahalle secici, kullanilan bolgelerde gercek kayitlarla dolar.

-- Tembel-seed mahalle id'leri icin ayri aralik: turkiyeapi seed id'leri
-- (~1100-500k) ile cakismaz.
create sequence if not exists public.neighborhoods_geo_seq
  as bigint start with 900000001;

-- Turkce-uyumlu basit slug uretici (geo tablolari icin).
create or replace function public.geo_slugify(p_text text)
returns text
language plpgsql
immutable
set search_path = 'public'
as $fn$
declare
  v text;
begin
  v := lower(btrim(p_text));
  v := translate(v, 'çğıöşüâîû', 'cgiosuaiu');
  v := regexp_replace(v, '[^a-z0-9]+', '-', 'g');
  v := btrim(v, '-');
  return nullif(v, '');
end;
$fn$;

-- Ilce + mahalle adi verilir; kayit yoksa olusturur, varsa/varsa doner.
create or replace function public.geo_ensure_neighborhood(
  p_district_id bigint,
  p_name text,
  p_lat double precision default null,
  p_lng double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $fn$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_slug text;
  v_row record;
begin
  if not exists (select 1 from public.districts d where d.id = p_district_id) then
    raise exception 'invalid_district' using errcode = '22023';
  end if;

  -- Mapbox "Cumhuriyet Mahallesi" gibi eklerle donebilir; kanonik ada indirgenir.
  v_name := btrim(regexp_replace(v_name, '\s+(mahallesi|mahalle|mah\.?|mh\.?)$', '', 'i'));

  if char_length(v_name) < 1 or char_length(v_name) > 100 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;

  v_slug := public.geo_slugify(v_name);
  if v_slug is null then
    raise exception 'invalid_name' using errcode = '22023';
  end if;

  select n.id, n.name, n.slug
    into v_row
    from public.neighborhoods n
   where n.district_id = p_district_id
     and (n.slug = v_slug or lower(n.name) = lower(v_name))
   limit 1;

  if not found then
    insert into public.neighborhoods
      (id, district_id, name, slug, center_lat, center_lng, data_source)
    values
      (nextval('public.neighborhoods_geo_seq'), p_district_id, v_name, v_slug,
       p_lat, p_lng, 'mapbox')
    on conflict (district_id, slug) do nothing
    returning id, name, slug into v_row;

    if v_row is null then
      select n.id, n.name, n.slug
        into v_row
        from public.neighborhoods n
       where n.district_id = p_district_id and n.slug = v_slug;
    end if;
  end if;

  return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'slug', v_row.slug);
end;
$fn$;

revoke all on function public.geo_ensure_neighborhood(bigint, text, double precision, double precision) from public, anon;
grant execute on function public.geo_ensure_neighborhood(bigint, text, double precision, double precision) to authenticated;
