-- 0383_ride_recurring_drop.sql — Düzenli yolculuk (recurring) özelliğinin kaldırılması
--
-- İstemci tarafındaki ekran, bileşenler, hook'lar ve RPC sarmalayıcıları
-- kaldırıldı. Bu migration veritabanı tarafını temizler:
--   * `ride-recurring-run` pg_cron işi (planları otomatik ilana çeviriyordu)
--   * ride_recurring_* ve ride_admin_recurring RPC'leri
--   * ride_offers.recurring_id / recurrence_date bağlantı alanları
--   * ride_recurring_schedules tablosu (plan kayıtları silinir)
--   * ride_admin_overview içindeki recurring_active sayacı
--   * ride_admin_offers çıktısındaki recurring_id alanı
--   * drawer.menu ayarındaki 'ride-recurring' öğesi
--
-- NOT: Geri alınamaz. Daha önce üretilmiş ride_offers kayıtları normal
-- ilan olarak yaşamaya devam eder; yalnızca plan üretimi durur.

-- ---------------------------------------------------------------------
-- 1. Zamanlanmış iş
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule(jobname) from cron.job where jobname = 'ride-recurring-run';
    exception when others then null;
    end;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. RPC'ler
-- ---------------------------------------------------------------------
drop function if exists public.ride_recurring_list();
drop function if exists public.ride_recurring_save(jsonb);
drop function if exists public.ride_recurring_remove(uuid);
drop function if exists public.ride_recurring_pause_day(uuid, date);
drop function if exists public.ride_recurring_run();
drop function if exists public.ride_admin_recurring(boolean, integer, integer);

-- ---------------------------------------------------------------------
-- 3. ride_admin_overview — recurring_active sayacı olmadan (0037 ile aynı)
-- ---------------------------------------------------------------------
create or replace function public.ride_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('ride.view', false);
  v_today timestamptz := date_trunc('day', now());
begin
  return jsonb_build_object(
    'offers', jsonb_build_object(
      'active', (select count(*) from public.ride_offers where status in ('published','full')),
      'started', (select count(*) from public.ride_offers where status = 'started'),
      'scheduled', (select count(*) from public.ride_offers where status = 'published' and mode = 'scheduled'),
      'today', (select count(*) from public.ride_offers where created_at >= v_today),
      'completed_30d', (select count(*) from public.ride_offers
        where status = 'completed' and completed_at > now() - interval '30 days')
    ),
    'reservations', jsonb_build_object(
      'requested', (select count(*) from public.ride_reservations where status = 'requested'),
      'confirmed', (select count(*) from public.ride_reservations where status = 'confirmed'),
      'active', (select count(*) from public.ride_reservations where status = 'started'),
      'today', (select count(*) from public.ride_reservations where created_at >= v_today),
      'completed_30d', (select count(*) from public.ride_reservations
        where status = 'completed' and completed_at > now() - interval '30 days'),
      'cancelled_30d', (select count(*) from public.ride_reservations
        where status in ('cancelled','rejected','expired') and updated_at > now() - interval '30 days')
    ),
    'queues', jsonb_build_object(
      'verifications', (select count(*) from public.ride_verifications where status = 'pending'),
      'vehicles', (select count(*) from public.ride_vehicles where status = 'pending'),
      'vehicle_documents', (select count(*) from public.ride_vehicle_documents where status = 'pending'),
      'disputes', (select count(*) from public.ride_disputes where status in ('open','reviewing')),
      'incidents', (select count(*) from public.ride_safety_incidents where status in ('open','acknowledged')),
      'critical_incidents', (select count(*) from public.ride_safety_incidents
        where severity = 'critical' and status <> 'resolved'),
      'waitlists', (select count(*) from public.ride_waitlists where status = 'waiting'),
      'expiring_documents', (select count(*) from public.ride_verifications
        where status = 'approved' and expires_at is not null and expires_at <= current_date + 30)
    ),
    'finance', jsonb_build_object(
      'cash_reservations_30d', (select count(*) from public.ride_reservations
        where payment_method = 'cash' and status in ('confirmed','started','completed')
          and created_at > now() - interval '30 days'),
      'cash_reported_cents_30d', (select coalesce(sum(total_cents),0) from public.ride_reservations
        where payment_method = 'cash' and status in ('confirmed','started','completed')
          and created_at > now() - interval '30 days'),
      'card_payments', (select count(*) from public.ride_payments),
      'verified_paid_cents', (select coalesce(sum(amount_cents),0) from public.ride_payments where status = 'succeeded'),
      'refund_requests', (select count(*) from public.ride_refunds where status = 'requested'),
      'refunds_total_cents', (select coalesce(sum(amount_cents),0) from public.ride_refunds
        where status in ('approved','processing','succeeded')),
      'note', 'Nakit bedeller uygulama içinde tahsil edilmez; yalnızca bildirilen rezervasyon tutarıdır.'
    ),
    'community', jsonb_build_object(
      'reviews', (select count(*) from public.ride_reviews where status = 'published'),
      'rating_avg', (select round(avg(rating)::numeric, 2) from public.ride_reviews where status = 'published'),
      'verified_members', (select count(*) from public.ride_member_profiles where identity_status = 'approved'),
      'approved_drivers', (select count(*) from public.ride_member_profiles where driver_status = 'approved'),
      'vehicles_approved', (select count(*) from public.ride_vehicles where status = 'approved' and is_active)
    ),
    'config', jsonb_build_object(
      'card_payments_enabled', public.ride_card_payments_enabled(),
      'commercial_enabled', coalesce((public.ride_setting('ride.commercial_enabled','false'::jsonb) #>> '{}')::boolean, false),
      'hold_minutes', public.ride_setting('ride.hold_minutes','60'::jsonb),
      'free_hours_intracity', public.ride_setting('ride.cancel.free_hours_intracity','1'::jsonb),
      'free_hours_intercity', public.ride_setting('ride.cancel.free_hours_intercity','4'::jsonb),
      'cost_per_km_cents', public.ride_setting('ride.cost_per_km_cents','null'::jsonb)
    )
  );
end;
$$;

grant execute on function public.ride_admin_overview() to authenticated;

-- ---------------------------------------------------------------------
-- 4. ride_admin_offers — recurring_id alanı olmadan (0037 ile aynı)
-- ---------------------------------------------------------------------
create or replace function public.ride_admin_offers(
  p_status text default null,
  p_query text default null,
  p_limit integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('ride.view', false);
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
  v_total int;
  v_items jsonb;
begin
  select count(*) into v_total
  from public.ride_offers o
  join public.profiles d on d.id = o.driver_id
  where (p_status is null or p_status = 'all' or o.status = p_status)
    and (p_query is null or p_query = ''
      or o.origin_label ilike '%' || p_query || '%'
      or o.dest_label ilike '%' || p_query || '%'
      or d.username::text ilike '%' || p_query || '%');

  select coalesce(jsonb_agg(item order by item->>'depart_at' desc), '[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
      'id', o.id,
      'scope', o.scope,
      'mode', o.mode,
      'status', o.status,
      'origin_label', o.origin_label,
      'origin_city', o.origin_city,
      'dest_label', o.dest_label,
      'dest_city', o.dest_city,
      'depart_at', o.depart_at,
      'seats_total', o.seats_total,
      'price_per_seat_cents', o.price_per_seat_cents,
      'currency', o.currency,
      'distance_meters', o.distance_meters,
      'booking_mode', o.booking_mode,
      'visibility', o.visibility,
      'route_mode', o.route_mode,
      'created_at', o.created_at,
      'driver', jsonb_build_object(
        'id', d.id, 'username', d.username, 'first_name', d.first_name,
        'last_name', d.last_name, 'avatar_path', d.avatar_path,
        'identity_status', m.identity_status, 'driver_status', m.driver_status,
        'level', m.level, 'rating_avg', m.rating_avg, 'completed_trips', m.completed_trips
      ),
      'vehicle', jsonb_build_object(
        'id', v.id, 'make', v.make, 'model', v.model, 'year', v.year,
        'plate', v.plate, 'status', v.status
      ),
      'reservations', jsonb_build_object(
        'requested', (select count(*) from public.ride_reservations r
          where r.offer_id = o.id and r.status = 'requested'),
        'confirmed', (select count(*) from public.ride_reservations r
          where r.offer_id = o.id and r.status = 'confirmed'),
        'started', (select count(*) from public.ride_reservations r
          where r.offer_id = o.id and r.status = 'started'),
        'completed', (select count(*) from public.ride_reservations r
          where r.offer_id = o.id and r.status = 'completed')
      ),
      'availability', public.ride_offer_availability(o.id)
    ) as item
    from public.ride_offers o
    join public.profiles d on d.id = o.driver_id
    join public.ride_member_profiles m on m.user_id = o.driver_id
    join public.ride_vehicles v on v.id = o.vehicle_id
    where (p_status is null or p_status = 'all' or o.status = p_status)
      and (p_query is null or p_query = ''
        or o.origin_label ilike '%' || p_query || '%'
        or o.dest_label ilike '%' || p_query || '%'
        or d.username::text ilike '%' || p_query || '%')
    order by o.depart_at desc
    limit v_limit offset v_offset
  ) q;

  return jsonb_build_object('items', v_items, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
end;
$$;

grant execute on function public.ride_admin_offers(text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 5. İlanlardaki plan bağlantısı ve plan tablosu
-- ---------------------------------------------------------------------
drop index if exists public.ride_offers_recurring_date_key;
drop index if exists public.ride_offers_recurring_idx;

alter table public.ride_offers drop column if exists recurring_id;
alter table public.ride_offers drop column if exists recurrence_date;

drop table if exists public.ride_recurring_schedules;

-- ---------------------------------------------------------------------
-- 6. Hamburger menü ayarı — 'ride-recurring' öğesini kaldır
-- ---------------------------------------------------------------------
update public.app_settings
set value = jsonb_set(
  value,
  '{items}',
  coalesce(
    (
      select jsonb_agg(item)
      from jsonb_array_elements(value -> 'items') as item
      where item ->> 'id' <> 'ride-recurring'
    ),
    '[]'::jsonb
  )
)
where key = 'drawer.menu'
  and jsonb_typeof(value -> 'items') = 'array'
  and value -> 'items' @> '[{"id":"ride-recurring"}]'::jsonb;
