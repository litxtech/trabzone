-- ---------------------------------------------------------------------------
-- 0232 — Platform marjı (sağlayıcı maliyeti + %15) ile rezervasyon taslağı
--
-- Sağlayıcıdan gelen tutar Trabzone'un maliyetidir. Misafire gösterilen ve
-- Stripe ile tahsil edilen tutar `price_cents`; maliyet `base_price_cents`;
-- aradaki fark `markup_cents` olarak saklanır. Marj istemciye gönderilmez,
-- yalnızca yönetim raporlarında kullanılır.
-- ---------------------------------------------------------------------------

alter table public.acc_liteapi_bookings
  add column if not exists base_price_cents bigint,
  add column if not exists markup_cents bigint not null default 0,
  add column if not exists markup_bps int;

create index if not exists acc_liteapi_bookings_margin_idx
  on public.acc_liteapi_bookings (created_at desc)
  where status = 'confirmed';

create or replace function public.acc_liteapi_create_booking_intent_priced(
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
  p_base_price_cents bigint,
  p_markup_cents bigint,
  p_markup_bps int,
  p_offer_snapshot jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prop public.acc_properties%rowtype;
  v_base bigint := coalesce(p_base_price_cents, p_price_cents);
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
  -- Satış fiyatı maliyetin altına inemez; marj negatif olamaz.
  if v_base > p_price_cents then
    raise exception 'invalid_markup' using errcode = '22023';
  end if;

  insert into public.acc_liteapi_bookings (
    user_id, property_id, external_hotel_id, offer_id, status,
    check_in, check_out, adults, children, guest,
    price_cents, base_price_cents, markup_cents, markup_bps, currency,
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
    v_base,
    greatest(0, coalesce(p_markup_cents, p_price_cents - v_base)),
    p_markup_bps,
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

revoke all on function public.acc_liteapi_create_booking_intent_priced(
  uuid, uuid, text, text, date, date, int, int, jsonb, bigint, text, text, boolean, bigint, bigint, int, jsonb
) from public;
grant execute on function public.acc_liteapi_create_booking_intent_priced(
  uuid, uuid, text, text, date, date, int, int, jsonb, bigint, text, text, boolean, bigint, bigint, int, jsonb
) to service_role;

-- ---------------------------------------------------------------------------
-- Yönetim: marj özeti (yalnızca servis rolü / yönetici)
-- ---------------------------------------------------------------------------
create or replace function public.acc_liteapi_margin_summary(
  p_from date,
  p_to date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_items jsonb;
  v_totals jsonb;
begin
  if not public.is_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(entry order by entry->>'day' desc), '[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
      'day', date_trunc('day', b.created_at)::date,
      'bookings', count(*),
      'base_cents', coalesce(sum(b.base_price_cents), 0),
      'revenue_cents', coalesce(sum(b.price_cents), 0),
      'markup_cents', coalesce(sum(b.markup_cents), 0)
    ) as entry
    from public.acc_liteapi_bookings b
    where b.status = 'confirmed'
      and b.created_at >= p_from::timestamptz
      and b.created_at < (p_to + 1)::timestamptz
    group by 1
  ) rows;

  select jsonb_build_object(
    'bookings', count(*),
    'base_cents', coalesce(sum(base_price_cents), 0),
    'revenue_cents', coalesce(sum(price_cents), 0),
    'markup_cents', coalesce(sum(markup_cents), 0)
  ) into v_totals
  from public.acc_liteapi_bookings
  where status = 'confirmed'
    and created_at >= p_from::timestamptz
    and created_at < (p_to + 1)::timestamptz;

  return jsonb_build_object('from', p_from, 'to', p_to, 'totals', v_totals, 'days', v_items);
end;
$$;

revoke all on function public.acc_liteapi_margin_summary(date, date) from public, anon;
grant execute on function public.acc_liteapi_margin_summary(date, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fiyat ısıtma (önbellek tazeleme) için hedef tesisler
-- Yalnızca yayınlanmış, sağlayıcıya bağlı tesisler; öncelik sırası yok.
-- ---------------------------------------------------------------------------
create or replace function public.acc_liteapi_warm_targets(p_limit int default 12)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_agg(jsonb_build_object('property_id', p.id, 'name', p.name) order by p.updated_at desc),
    '[]'::jsonb
  )
  from (
    select id, name, updated_at
    from public.acc_properties
    where source = 'liteapi'
      and status = 'published'
      and external_id is not null
    order by updated_at desc
    limit greatest(1, least(coalesce(p_limit, 12), 50))
  ) p;
$$;

revoke all on function public.acc_liteapi_warm_targets(int) from public;
grant execute on function public.acc_liteapi_warm_targets(int) to service_role;
