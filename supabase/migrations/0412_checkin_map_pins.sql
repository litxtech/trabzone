-- 0412_checkin_map_pins.sql
-- "Ben buradayım" check-in'leri haritada pinlenebilir:
--   * Aktivite bir places kaydına bağlıysa mekânın kamuya açık (bulanık,
--     ~111 m) koordinatı places.public_lat/public_lng döner — işletme
--     konumu zaten herkese açık veri.
--   * Mekân bağlı değilse koordinat yalnızca kullanıcı share_location=true
--     ile konum paylaşmayı seçtiyse döner (oluşturma sırasında 3 haneye
--     yuvarlanır ~111 m). Rıza yoksa koordinat yine yalnızca sahibine düşer.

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
    select pl.name, pl.public_lat, pl.public_lng
      into v_place_name, v_place_lat, v_place_lng
      from public.places pl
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
      'share_location', v_a.share_location,
      'duration_minutes', v_a.duration_minutes,
      'expires_at', v_a.expires_at,
      'ended_at', v_a.ended_at,
      'is_active', (v_a.ended_at is null and v_a.expires_at > now()),
      'join_count', v_a.join_count,
      'created_at', v_a.created_at,
      -- Mekân bağlıysa kamu (bulanık) mekân koordinatı; değilse yalnızca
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
