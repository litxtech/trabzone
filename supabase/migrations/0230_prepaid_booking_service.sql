-- ---------------------------------------------------------------------------
-- 0230 — Ön ödemeli (Stripe) rezervasyon akışı için servis rolü yardımcıları
--
-- 0227'deki `acc_liteapi_create_booking_intent` fonksiyonu `auth.uid()` ister;
-- sunucu ise service_role ile çalıştığı için auth.uid() boş kalır. Ön ödemeli
-- akışta taslak, sunucunun doğruladığı kullanıcı kimliğiyle oluşturulmalıdır.
--
-- Bu dosya:
--   1. `acc_liteapi_create_booking_intent_service` — kullanıcı kimliği açıkça
--      verilen, yalnızca service_role'un çağırabildiği taslak oluşturucu.
--   2. `acc_liteapi_booking_get` — taslağı Stripe webhook'unda okumak için.
-- ---------------------------------------------------------------------------

create or replace function public.acc_liteapi_create_booking_intent_service(
  p_user_id uuid,
  p_property_id uuid,
  p_external_hotel_id text,
  p_offer_id text,
  p_check_in date,
  p_check_out date,
  p_adults int,
  p_children int,
  p_guest jsonb,
  p_price_cents bigint,
  p_currency text,
  p_payment_type text,
  p_payment_at_property boolean,
  p_offer_snapshot jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prop public.acc_properties%rowtype;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'auth_required' using errcode = '42501';
  end if;

  select * into v_prop from public.acc_properties where id = p_property_id;
  if not found then
    raise exception 'property_not_found' using errcode = 'P0002';
  end if;
  if v_prop.source <> 'liteapi' then
    raise exception 'not_external_property' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.acc_provider_settings
    where provider = 'liteapi' and active and booking_enabled
  ) then
    raise exception 'booking_disabled' using errcode = '42501';
  end if;
  if p_check_out <= p_check_in then
    raise exception 'invalid_dates' using errcode = '22007';
  end if;
  if coalesce(p_price_cents, 0) <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  insert into public.acc_liteapi_bookings (
    user_id, property_id, external_hotel_id, offer_id, status,
    check_in, check_out, adults, children, guest, price_cents, currency,
    payment_type, payment_at_property, commission_rate, commission_cents,
    offer_snapshot
  )
  values (
    p_user_id, p_property_id, p_external_hotel_id, p_offer_id, 'intent',
    p_check_in, p_check_out,
    greatest(1, coalesce(p_adults, 1)),
    greatest(0, coalesce(p_children, 0)),
    coalesce(p_guest, '{}'::jsonb),
    p_price_cents,
    upper(left(coalesce(nullif(p_currency, ''), 'TRY'), 3)),
    p_payment_type,
    coalesce(p_payment_at_property, false),
    0, 0,
    coalesce(p_offer_snapshot, '{}'::jsonb)
  )
  returning id into v_id;

  return jsonb_build_object(
    'booking_id', v_id,
    'status', 'intent',
    'price_cents', p_price_cents,
    'currency', upper(left(coalesce(nullif(p_currency, ''), 'TRY'), 3))
  );
end;
$$;

revoke all on function public.acc_liteapi_create_booking_intent_service(
  uuid, uuid, text, text, date, date, int, int, jsonb, bigint, text, text, boolean, jsonb
) from public;
grant execute on function public.acc_liteapi_create_booking_intent_service(
  uuid, uuid, text, text, date, date, int, int, jsonb, bigint, text, text, boolean, jsonb
) to service_role;

create or replace function public.acc_liteapi_booking_get(p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(b) from public.acc_liteapi_bookings b where b.id = p_booking_id;
$$;

revoke all on function public.acc_liteapi_booking_get(uuid) from public;
grant execute on function public.acc_liteapi_booking_get(uuid) to service_role;

-- Sağlayıcıya rezervasyon gönderme hakkını atomik olarak alır. Aynı taslak için
-- iki webhook olayı yarışırsa yalnızca biri `true` alır; böylece çift rezervasyon
-- (ve çift ücret) oluşmaz.
create or replace function public.acc_liteapi_booking_claim_provider(p_booking_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated int;
begin
  update public.acc_liteapi_bookings
  set status = 'pending_provider'
  where id = p_booking_id
    and status = 'intent';

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.acc_liteapi_booking_claim_provider(uuid) from public;
grant execute on function public.acc_liteapi_booking_claim_provider(uuid) to service_role;
