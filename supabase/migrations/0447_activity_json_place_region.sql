-- 0447: activity_json'a mekân bölge bilgisi (ilçe/şehir) + kapak/kategori.
-- /checkins sayfası check-in'leri ilçeye göre grupluyor; district/city
-- places üzerinden gelir, kullanıcı konumu değildir — kamusal mekân verisi.
-- place_cover_path / place_category daha önce yalnızca tz_post_json'daydı;
-- activity_list'in döndüğü activity_json'da da olunca CheckinsRail
-- kapakları gerçek mekân görseliyle doluyor.

create or replace function public.activity_json(p_post_id uuid, p_me uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_a   public.activities%rowtype;
  v_me_join text;
  v_pending integer;
  v_place_name text;
  v_place_lat double precision;
  v_place_lng double precision;
  v_place_district text;
  v_place_city text;
  v_place_cover text;
  v_place_category text;
begin
  select * into v_a from public.activities where post_id = p_post_id;
  if not found then
    return null;
  end if;

  select jr.status into v_me_join
    from public.activity_join_requests jr
   where jr.activity_post_id = p_post_id
     and jr.requester_id = p_me
     and jr.status in ('pending', 'accepted')
   order by jr.created_at desc
   limit 1;

  select count(*) into v_pending
    from public.activity_join_requests jr
   where jr.activity_post_id = p_post_id
     and jr.status = 'pending';

  if v_a.place_id is not null then
    select pl.name, pl.lat, pl.lng, d.name, c.name, pl.cover_path, pc.name
      into v_place_name, v_place_lat, v_place_lng,
           v_place_district, v_place_city, v_place_cover, v_place_category
      from public.places pl
      left join public.districts d on d.id = pl.district_id
      left join public.cities c on c.id = pl.city_id
      left join public.place_categories pc on pc.id = pl.category_id
     where pl.id = v_a.place_id;
  end if;

  return jsonb_build_object(
    'post', public.tz_post_json(p_post_id, p_me),
    'activity', jsonb_build_object(
      'id', v_a.post_id,
      'user_id', v_a.user_id,
      'items', v_a.items,
      'place_label', v_a.place_label,
      'place_id', v_a.place_id,
      'place_name', v_place_name,
      'place_district', v_place_district,
      'place_city', v_place_city,
      'place_cover_path', v_place_cover,
      'place_category', v_place_category,
      'share_location', v_a.share_location,
      'duration_minutes', v_a.duration_minutes,
      'expires_at', v_a.expires_at,
      'ended_at', v_a.ended_at,
      'is_active', (v_a.ended_at is null and v_a.expires_at > now()),
      'join_count', v_a.join_count,
      'place_active_now', case
        when v_a.place_id is not null then public.place_active_now(v_a.place_id)
      end,
      'created_at', v_a.created_at,
      -- Mekân bağlıysa kamu mekân koordinatı; değilse yalnızca
      -- share_location rızası verilmiş konum veya sahibinin kendi görüşü.
      'place_lat', coalesce(
        v_place_lat,
        case when v_a.share_location or p_me = v_a.user_id then v_a.place_lat end
      ),
      'place_lng', coalesce(
        v_place_lng,
        case when v_a.share_location or p_me = v_a.user_id then v_a.place_lng end
      ),
      'viewer_join_status', v_me_join,
      'pending_requests', case when p_me = v_a.user_id then v_pending end
    )
  );
end
$$;
