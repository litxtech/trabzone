-- 0257: Multi-city haber — detay uçlarına şehir bilgisi.
--
-- ai_news_public_post ve news_post_detail çıktılarına city_slug/city_name
-- eklenir; web detay sayfası, native uygulama künye satırı ve SEO metadata
-- artık doğru şehri gösterir. Mevcut sarmalayıcı zinciri (_legacy/_ai_clean)
-- aynen korunur, yalnızca dış katman genişletilir.

begin;

create or replace function public.ai_news_public_post(p_post_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
  v_words integer;
  v_format text;
  v_city_slug text;
  v_city_name text;
  s public.ai_news_settings%rowtype;
begin
  v := public._ai_news_public_post_legacy(p_post_id);
  if v is null then
    return null;
  end if;

  select * into s from public.ai_news_settings order by (id = true) desc limit 1;

  v_words := greatest(coalesce((v ->> 'word_count')::integer, 0), 0);
  v_format := public.news_effective_format(v_words, v ->> 'body_format');

  select coalesce(e.city_slug, 'trabzon'), coalesce(c.name, 'Trabzon')
    into v_city_slug, v_city_name
  from public.ai_news_publications pub
    join public.ai_news_events e on e.id = pub.event_id
    left join public.cities c on c.id = e.city_id
  where pub.post_id = p_post_id
    and pub.status = 'published'
  limit 1;

  v_city_slug := coalesce(v_city_slug, 'trabzon');
  v_city_name := coalesce(v_city_name, 'Trabzon');

  v := jsonb_set(v, '{reading_minutes}',
    to_jsonb(greatest(1, ceil(greatest(v_words, 1) / 200.0)::integer)), true);
  v := jsonb_set(v, '{body_format}', to_jsonb(v_format), true);
  v := jsonb_set(v, '{preview_lines}',
    to_jsonb(least(greatest(coalesce(s.preview_lines, 4), 2), 6)), true);
  v := jsonb_set(v, '{city_slug}', to_jsonb(v_city_slug), true);
  v := jsonb_set(v, '{city_name}', to_jsonb(v_city_name), true);
  v := jsonb_set(v, '{body_notice}', to_jsonb(
    case
      when v_format <> 'short' then null
      when s.short_min_words is not null and v_words < s.short_min_words then
        'Kısa haber: Kaynaklarda doğrulanmış bilgi sınırlı olduğu için haber kısa formatta yayımlanmıştır. Metni uzatmak için doğrulanmamış bilgi eklenmemiştir.'
      else
        'Kısa haber: Bu metin yalnızca kaynaklarla doğrulanmış bilgilerle hazırlanmıştır. Doğrulanmamış ayrıntı eklenmemiştir.'
    end
  ), true);

  return v;
end;
$$;

revoke all on function public.ai_news_public_post(uuid) from public;
grant execute on function public.ai_news_public_post(uuid)
  to anon, authenticated, service_role;

create or replace function public.news_post_detail(p_post_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
  v_city_slug text;
  v_city_name text;
begin
  v := public._news_post_detail_ai_clean(p_post_id);
  if v is null then
    return null;
  end if;

  -- AI haberleri: olay kaydından şehir; kaynak haberleri: post.city metni.
  select coalesce(e.city_slug, 'trabzon'), coalesce(c.name, p.city, 'Trabzon')
    into v_city_slug, v_city_name
  from public.posts p
    left join public.ai_news_publications pub on pub.post_id = p.id
    left join public.ai_news_events e on e.id = pub.event_id
    left join public.cities c on c.id = e.city_id
  where p.id = p_post_id
  limit 1;

  if v_city_name is null then
    select p.city into v_city_name from public.posts p where p.id = p_post_id;
  end if;

  v := jsonb_set(v, '{city_slug}', to_jsonb(coalesce(v_city_slug, 'trabzon')), true);
  v := jsonb_set(v, '{city_name}', to_jsonb(coalesce(v_city_name, 'Trabzon')), true);

  return jsonb_set(
    v,
    '{disclosure}',
    to_jsonb(public.news_disclosure_clean(v ->> 'disclosure')),
    true
  );
end;
$$;

revoke all on function public.news_post_detail(uuid) from public, anon;
grant execute on function public.news_post_detail(uuid) to authenticated, service_role;

commit;
