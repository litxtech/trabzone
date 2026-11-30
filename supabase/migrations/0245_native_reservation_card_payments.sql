-- ---------------------------------------------------------------------------
-- 0245 — Trabzone tesislerinde kart ile ön ödeme
--
-- Ön ödemeli Stripe akışı bugüne kadar yalnızca sağlayıcıdan (LiteAPI) çekilen
-- otellerde çalışıyordu; çünkü ödeme kaydı `acc_liteapi_bookings` tablosuna
-- bağlıydı. Bu migration aynı altyapıyı Trabzone'a kayıtlı tesislerin
-- rezervasyonlarına (`acc_reservations`) açar.
--
-- Akış:
--   1. Misafir anında onaylı bir oda için "Kart ile öde" seçer, rezervasyon
--      `acc_book` ile oluşturulur.
--   2. `acc_payment_start_reservation` tutarı **veritabanındaki** rezervasyondan
--      okur ve 20 dakikalık ödeme bekleme süresi başlatır. Ödeme gelmezse
--      `acc_expire_holds` odayı stoğa iade eder.
--   3. Stripe Checkout oturumu açılır; kart bilgisi Trabzone sunucusuna girmez.
--   4. Ödeme onaylandığında `acc_reservation_mark_paid` rezervasyonu "ödendi"
--      olarak işaretler, odayı kesinleştirir ve folio kaydını yazar.
--      Bekleme süresi içinde rezervasyon kapanmışsa tutar otomatik iade edilir
--      (sunucu tarafı, `server/stripe/payments.js`).
--
-- Tüm yazma fonksiyonları yalnızca service_role tarafından çağrılabilir.
-- ---------------------------------------------------------------------------

alter table public.acc_payments
  add column if not exists reservation_id uuid references public.acc_reservations(id) on delete cascade;

create index if not exists acc_payments_reservation_idx
  on public.acc_payments (reservation_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Ödeme başlatma: tutar rezervasyondan gelir.
-- ---------------------------------------------------------------------------
create or replace function public.acc_payment_start_reservation(
  p_reservation_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res public.acc_reservations%rowtype;
  v_existing public.acc_payments%rowtype;
  v_remaining bigint;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'auth_required' using errcode = '42501';
  end if;

  select * into v_res
  from public.acc_reservations
  where id = p_reservation_id
  for update;

  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_res.guest_user_id is distinct from p_user_id then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_res.status not in ('pending', 'confirmed', 'awaiting_checkin') then
    raise exception 'booking_not_payable' using errcode = '22023';
  end if;
  if v_res.payment_status = 'paid' then
    raise exception 'booking_not_payable' using errcode = '22023';
  end if;

  v_remaining := greatest(
    coalesce(v_res.total_cents, 0) - coalesce(v_res.paid_cents, 0),
    0
  );
  if v_remaining <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  -- Aynı rezervasyon için açık bir ödeme varsa onu döndür (çift oturum açılmaz).
  select * into v_existing
  from public.acc_payments
  where reservation_id = p_reservation_id
    and status in ('pending', 'open')
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'payment_id', v_existing.id,
      'status', v_existing.status,
      'amount_cents', v_existing.amount_cents,
      'currency', v_existing.currency,
      'checkout_url', v_existing.checkout_url,
      'session_id', v_existing.session_id
    );
  end if;

  -- Anında onaylı rezervasyon ödeme tamamlanana kadar "bekliyor" durumuna
  -- alınır: ödeme gelmezse süre dolunca oda otomatik olarak serbest kalır.
  if v_res.booking_mode = 'instant' and v_res.status = 'confirmed' then
    update public.acc_reservations
       set status = 'pending',
           hold_expires_at = now() + interval '20 minutes',
           confirmed_at = null
     where id = v_res.id;

    insert into public.acc_reservation_status_history
      (reservation_id, from_status, to_status, note)
    values (
      v_res.id, 'confirmed', 'pending',
      'Kart ile ön ödeme bekleniyor; oda 20 dakika süreyle tutulur.'
    );
  elsif v_res.hold_expires_at is null then
    update public.acc_reservations
       set hold_expires_at = now() + interval '20 minutes'
     where id = v_res.id;
  end if;

  insert into public.acc_payments (
    user_id, reservation_id, status, amount_cents, currency, metadata
  )
  values (
    p_user_id,
    p_reservation_id,
    'pending',
    v_remaining,
    upper(left(coalesce(v_res.currency, 'TRY'), 3)),
    jsonb_build_object(
      'property_id', v_res.property_id,
      'reservation_code', v_res.code
    )
  )
  returning id into v_id;

  return jsonb_build_object(
    'payment_id', v_id,
    'status', 'pending',
    'amount_cents', v_remaining,
    'currency', upper(left(coalesce(v_res.currency, 'TRY'), 3)),
    'checkout_url', null,
    'session_id', null
  );
end;
$$;

revoke all on function public.acc_payment_start_reservation(uuid, uuid) from public;
grant execute on function public.acc_payment_start_reservation(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Ödeme onayı: rezervasyonu kesinleştirir (idempotent).
--
-- Rezervasyon bu arada iptal/süresi dolmuş ise `ok=false` döner ve çağıran
-- katman tutarı Stripe üzerinden iade eder. Bu yüzden burada exception
-- fırlatılmaz: webhook tekrar denemeleri 502 döngüsüne girmemeli.
-- ---------------------------------------------------------------------------
create or replace function public.acc_reservation_mark_paid(
  p_reservation_id uuid,
  p_payment_id uuid default null,
  p_paid_cents bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res public.acc_reservations%rowtype;
  v_old_status text;
  v_old_paid bigint;
  v_paid bigint;
  v_new_paid bigint;
  v_payment_status text;
begin
  select * into v_res
  from public.acc_reservations
  where id = p_reservation_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'reservation_not_found');
  end if;

  if v_res.status in ('expired', 'cancelled', 'declined', 'no_show') then
    return jsonb_build_object(
      'ok', false,
      'reason', 'reservation_closed',
      'reservation_status', v_res.status
    );
  end if;

  if v_res.payment_status = 'paid' then
    return jsonb_build_object(
      'ok', true,
      'already', true,
      'reservation_status', v_res.status,
      'payment_status', 'paid'
    );
  end if;

  v_paid := greatest(coalesce(p_paid_cents, v_res.total_cents, 0), 0);
  v_new_paid := least(v_res.total_cents, greatest(v_res.paid_cents, v_paid));
  v_payment_status := case
    when v_new_paid >= v_res.total_cents then 'paid'
    when v_new_paid > 0 then 'partial'
    else 'unpaid'
  end;

  v_old_status := v_res.status;
  v_old_paid := v_res.paid_cents;

  update public.acc_reservations
     set paid_cents = v_new_paid,
         payment_status = v_payment_status,
         status = case
           when booking_mode = 'instant' and status = 'pending' then 'confirmed'
           else status
         end,
         confirmed_at = case
           when booking_mode = 'instant' and status = 'pending' then coalesce(confirmed_at, now())
           else confirmed_at
         end,
         hold_expires_at = case
           when booking_mode = 'instant' and status = 'pending' then null
           else hold_expires_at
         end
   where id = p_reservation_id
   returning * into v_res;

  if v_old_status <> v_res.status then
    insert into public.acc_reservation_status_history
      (reservation_id, from_status, to_status, note)
    values (
      v_res.id, v_old_status, v_res.status,
      'Kart ile ön ödeme alındı; rezervasyon kesinleşti.'
    );
  end if;

  -- Tahsilat kaydı: otel panelindeki gelir/folio raporlarında görünür.
  if p_payment_id is not null and not exists (
    select 1 from public.acc_folio_items f
    where f.reservation_id = v_res.id
      and f.kind = 'payment'
      and f.note = 'stripe:' || p_payment_id::text
  ) then
    insert into public.acc_folio_items (
      property_id, reservation_id, kind, category, description,
      amount_cents, currency, occurred_on, method, note
    ) values (
      v_res.property_id, v_res.id, 'payment', 'pos',
      'Kart ile ön ödeme (Stripe)',
      greatest(coalesce(p_paid_cents, v_new_paid - v_old_paid), 0),
      v_res.currency, current_date, 'card', 'stripe:' || p_payment_id::text
    );
  end if;

  insert into public.acc_activity (property_id, actor_id, action, entity_type, entity_id, detail)
  values (
    v_res.property_id, null, 'reservation.paid_online', 'reservation', v_res.id::text,
    jsonb_build_object(
      'payment_id', p_payment_id,
      'paid_cents', v_new_paid,
      'payment_status', v_payment_status
    )
  );

  return jsonb_build_object(
    'ok', true,
    'already', false,
    'reservation_status', v_res.status,
    'payment_status', v_payment_status,
    'paid_cents', v_new_paid
  );
end;
$$;

revoke all on function public.acc_reservation_mark_paid(uuid, uuid, bigint) from public;
grant execute on function public.acc_reservation_mark_paid(uuid, uuid, bigint) to service_role;

-- ---------------------------------------------------------------------------
-- Okuma yardımcıları
-- ---------------------------------------------------------------------------
create or replace function public.acc_payment_by_reservation(p_reservation_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(p)
  from public.acc_payments p
  where p.reservation_id = p_reservation_id
  order by p.created_at desc
  limit 1;
$$;

revoke all on function public.acc_payment_by_reservation(uuid) from public;
grant execute on function public.acc_payment_by_reservation(uuid) to service_role;

create or replace function public.acc_reservation_payment_state(p_reservation_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', r.id,
    'code', r.code,
    'status', r.status,
    'payment_status', r.payment_status,
    'paid_cents', r.paid_cents,
    'total_cents', r.total_cents,
    'currency', r.currency,
    'property_name', p.name,
    'check_in', r.check_in,
    'check_out', r.check_out
  )
  from public.acc_reservations r
  join public.acc_properties p on p.id = r.property_id
  where r.id = p_reservation_id;
$$;

revoke all on function public.acc_reservation_payment_state(uuid) from public;
grant execute on function public.acc_reservation_payment_state(uuid) to service_role;
