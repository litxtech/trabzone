-- 0453: my_checkin_history'ye kapak görseli + şehir
--
-- Check-in Dünyam geçmiş sekmesi artık 2'şerli pencere (tile) görünümünde;
-- tile'ların mekân kapağını ve "İlçe, Şehir" etiketini basabilmesi için
-- activity_json/tz_post_json ile aynı yerden (places + cities) beslenir.

set search_path = public, extensions;

create or replace function public.my_checkin_history(p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql
stable
security definer
set search_path = public
as $function$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'post_id', h.post_id, 'created_at', h.created_at,
        'ended_at', h.ended_at, 'expires_at', h.expires_at,
        'is_active', (h.ended_at is null and h.expires_at > now()),
        'place_id', h.place_id, 'place_label', h.place_label,
        'place_name', h.place_name, 'district', h.district,
        'city', h.city, 'cover_path', h.cover_path,
        'category_slug', h.category_slug, 'category_name', h.category_name,
        'items', h.items,
        'first_at_place', h.first_at_place
      ) order by h.created_at desc)
      from (
        select
          a.post_id, a.created_at, a.ended_at, a.expires_at,
          a.place_id, a.place_label, a.items,
          p.name as place_name,
          p.cover_path as cover_path,
          d.name as district,
          c.name as city,
          pc.slug as category_slug, pc.name as category_name,
          (a.created_at = min(a.created_at) over (
            partition by a.user_id, a.place_id)) as first_at_place
        from public.activities a
        left join public.places p on p.id = a.place_id
        left join public.districts d on d.id = p.district_id
        left join public.cities c on c.id = p.city_id
        left join public.place_categories pc on pc.id = p.category_id
        where a.user_id = public.tz_require_uid()
        order by a.created_at desc
        limit least(greatest(coalesce(p_limit, 50), 1), 100)
        offset greatest(coalesce(p_offset, 0), 0)
      ) h
    ), '[]'::jsonb),
    'stats', public.tz_contrib_stats(public.tz_require_uid()),
    'total', (
      select count(*) from public.activities a
      where a.user_id = public.tz_require_uid()
    )
  );
$function$;
