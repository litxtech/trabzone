-- =====================================================================
-- 0242 — Yolculuk "Keşfet" akışı ve otomatik süre sonu
--
-- 1) `ride_expire_stale` — kalkış zamanı geçmiş sürücü ilanlarını ve son
--    kalkış penceresi kapanmış yolcu taleplerini otomatik olarak
--    `expired` durumuna çeker. pg_cron bu fonksiyonu dakikada bir çağırır;
--    böylece zamanı geçen paylaşımlar listeden kendiliğinden kalkar.
--
--    İlan güncellemesi 0226'daki `ride_offers_live` trigger'ını tetikler;
--    açık ekranlar kartı yeniden yüklemeden düşürür.
--
-- 2) `ride_discover_requests` — Keşfet akışındaki "yolcu talepleri"
--    bölümünü besler. Açık talepleri, yolcunun herkese açık profil
--    özetiyle birlikte döndürür. Sürücü ilanları mevcut `ride_search`
--    RPC'sinden gelmeye devam eder; akış istemcide birleştirilir.
-- =====================================================================

set search_path = public, extensions;

-- ---------------------------------------------------------------------
-- 1. Zamanı geçen paylaşımları otomatik kapat
-- ---------------------------------------------------------------------
create or replace function public.ride_expire_stale(p_grace_minutes int default 5)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_grace interval := make_interval(mins => greatest(coalesce(p_grace_minutes, 5), 0));
  v_offers int := 0;
  v_requests int := 0;
  v_expired_offer_ids uuid[];
begin
  -- Kalkış saati geçen ilanlar. `full` ilanlar da kapanır: kalkış anı
  -- geçtikten sonra koltuk durumu ne olursa olsun ilan artık canlı değildir.
  with expired as (
    update public.ride_offers o
       set status = 'expired', updated_at = now()
     where o.status in ('published', 'full')
       and o.depart_at < now() - v_grace
    returning o.id
  )
  select coalesce(array_agg(id), '{}'::uuid[]), count(*) into v_expired_offer_ids, v_offers
  from expired;

  -- Bu ilanlar için sırada bekleyen yolcuları da kapat.
  if coalesce(array_length(v_expired_offer_ids, 1), 0) > 0 then
    update public.ride_waitlists w
       set status = 'expired', updated_at = now()
     where w.offer_id = any (v_expired_offer_ids)
       and w.status in ('waiting', 'offered');

    update public.ride_waitlist_offers wo
       set status = 'expired'
     where wo.status = 'offered'
       and wo.waitlist_id in (
         select w.id from public.ride_waitlists w where w.offer_id = any (v_expired_offer_ids)
       );
  end if;

  -- Son kalkış penceresi veya talebin kendi son kullanma tarihi geçen
  -- yolcu talepleri. `earliest_depart` geçmiş olsa bile `latest_depart`
  -- gelecekteyse talep hâlâ geçerlidir; yalnızca pencere kapanınca kapatılır.
  with expired as (
    update public.ride_requests r
       set status = 'expired', updated_at = now()
     where r.status = 'open'
       and (r.latest_depart < now() - v_grace or r.expires_at < now())
    returning 1
  )
  select count(*) into v_requests from expired;

  return jsonb_build_object(
    'offers', v_offers,
    'requests', v_requests,
    'at', now()
  );
end;
$$;

revoke all on function public.ride_expire_stale(int) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Keşfet — açık yolcu talepleri
-- ---------------------------------------------------------------------
create or replace function public.ride_discover_requests(
  p_scope text default 'all',
  p_limit int default 20,
  p_offset int default 0
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_items jsonb;
  v_total int;
begin
  -- Akış her açıldığında süresi geçenler temizlenir; cron gecikse bile
  -- kullanıcı zamanı geçmiş bir paylaşımı görmez.
  perform public.ride_expire_stale(5);

  with candidates as (
    select
      r.*,
      p.username,
      p.first_name,
      p.avatar_path,
      p.is_verified,
      public.ride_identity_verified(r.passenger_id) as identity_verified
    from public.ride_requests r
    join public.profiles p on p.id = r.passenger_id
    where r.status = 'open'
      and r.latest_depart >= now() - interval '5 minutes'
      and r.expires_at > now()
      and (p_scope is null or p_scope = 'all' or r.scope = p_scope)
  ),
  page as (
    select
      jsonb_build_object(
        'kind', 'request',
        'id', c.id,
        'scope', c.scope,
        'origin_label', c.origin_label,
        'origin_city', c.origin_city,
        'origin_district', c.origin_district,
        'dest_label', c.dest_label,
        'dest_city', c.dest_city,
        'dest_district', c.dest_district,
        'earliest_depart', c.earliest_depart,
        'latest_depart', c.latest_depart,
        'party_size', c.party_size,
        'luggage', c.luggage,
        'preferences', c.preferences,
        'mandatory', c.mandatory,
        'notes', c.notes,
        'status', c.status,
        'created_at', c.created_at,
        'expires_at', c.expires_at,
        'is_mine', c.passenger_id = v_uid,
        'passenger', jsonb_build_object(
          'id', c.passenger_id,
          'username', c.username,
          'first_name', c.first_name,
          'avatar_path', c.avatar_path,
          'is_verified', c.is_verified,
          'identity_verified', c.identity_verified
        )
      ) as item,
      c.earliest_depart as sort_at
    from candidates c
    order by c.earliest_depart asc, c.created_at desc
    limit v_limit offset v_offset
  ),
  totals as (
    select count(*) as total from candidates
  )
  select
    coalesce((select jsonb_agg(item order by sort_at) from page), '[]'::jsonb),
    (select total from totals)
  into v_items, v_total;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset
  );
end;
$$;

grant execute on function public.ride_discover_requests(text, int, int) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Dakikada bir otomatik temizlik
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule(jobname) from cron.job where jobname = 'ride-expire-stale';
    exception when others then null;
    end;
    perform cron.schedule('ride-expire-stale', '* * * * *', 'select public.ride_expire_stale(5)');
  end if;
end $$;
