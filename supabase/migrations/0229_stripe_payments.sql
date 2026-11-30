-- ---------------------------------------------------------------------------
-- 0229 — Stripe ön ödeme altyapısı (otel rezervasyonları)
--
-- Akış:
--   1. Misafir teklifi seçer, sunucu rezervasyon taslağını (acc_liteapi_bookings,
--      status='intent') oluşturur.
--   2. `acc_payment_start` taslaktaki tutarı **veritabanından** okur; istemciden
--      gelen tutara asla güvenilmez.
--   3. Stripe Checkout oturumu açılır, `session_id` kaydedilir.
--   4. Ödeme onayı webhook ile veya dönüşte sunucunun Stripe'tan oturumu
--      sorgulamasıyla doğrulanır; `acc_payment_mark` idempotent yazar.
--
-- Tüm yazma fonksiyonları yalnızca service_role tarafından çağrılabilir.
-- ---------------------------------------------------------------------------

create table if not exists public.acc_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  booking_id uuid references public.acc_liteapi_bookings(id) on delete cascade,
  provider text not null default 'stripe',
  status text not null default 'pending'
    check (status in (
      'pending', 'open', 'paid', 'failed', 'expired',
      'refunded', 'partially_refunded', 'disputed'
    )),
  amount_cents bigint not null check (amount_cents > 0),
  currency text not null default 'TRY',
  session_id text,
  payment_intent_id text,
  checkout_url text,
  refunded_cents bigint not null default 0,
  expires_at timestamptz,
  paid_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists acc_payments_session_uidx
  on public.acc_payments (session_id) where session_id is not null;
create unique index if not exists acc_payments_intent_uidx
  on public.acc_payments (payment_intent_id) where payment_intent_id is not null;
create index if not exists acc_payments_booking_idx
  on public.acc_payments (booking_id, created_at desc);
create index if not exists acc_payments_user_idx
  on public.acc_payments (user_id, created_at desc);

drop trigger if exists acc_payments_updated_at on public.acc_payments;
create trigger acc_payments_updated_at
  before update on public.acc_payments
  for each row execute function public.set_updated_at();

alter table public.acc_payments enable row level security;

drop policy if exists acc_payments_read on public.acc_payments;
create policy acc_payments_read on public.acc_payments
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- Webhook tekrar gönderimlerini ayıklamak için olay defteri.
create table if not exists public.acc_payment_events (
  event_id text primary key,
  type text not null,
  payment_id uuid references public.acc_payments(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.acc_payment_events enable row level security;

drop policy if exists acc_payment_events_admin_read on public.acc_payment_events;
create policy acc_payment_events_admin_read on public.acc_payment_events
  for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Ödeme başlatma: tutar rezervasyon taslağından gelir.
-- ---------------------------------------------------------------------------
create or replace function public.acc_payment_start(p_booking_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.acc_liteapi_bookings%rowtype;
  v_existing public.acc_payments%rowtype;
  v_id uuid;
begin
  if p_user_id is null then
    raise exception 'auth_required' using errcode = '42501';
  end if;

  select * into v_booking
  from public.acc_liteapi_bookings
  where id = p_booking_id
  for update;

  if not found then
    raise exception 'booking_not_found' using errcode = 'P0002';
  end if;
  if v_booking.user_id is distinct from p_user_id then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_booking.status <> 'intent' then
    raise exception 'booking_not_payable' using errcode = '22023';
  end if;
  if coalesce(v_booking.price_cents, 0) <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;

  -- Aynı rezervasyon için açık bir ödeme varsa onu döndür (çift oturum açmayı önler).
  select * into v_existing
  from public.acc_payments
  where booking_id = p_booking_id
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

  insert into public.acc_payments (
    user_id, booking_id, status, amount_cents, currency, metadata
  )
  values (
    p_user_id, p_booking_id, 'pending', v_booking.price_cents,
    upper(left(coalesce(v_booking.currency, 'TRY'), 3)),
    jsonb_build_object('external_hotel_id', v_booking.external_hotel_id)
  )
  returning id into v_id;

  return jsonb_build_object(
    'payment_id', v_id,
    'status', 'pending',
    'amount_cents', v_booking.price_cents,
    'currency', upper(left(coalesce(v_booking.currency, 'TRY'), 3)),
    'checkout_url', null,
    'session_id', null
  );
end;
$$;

revoke all on function public.acc_payment_start(uuid, uuid) from public;
grant execute on function public.acc_payment_start(uuid, uuid) to service_role;

create or replace function public.acc_payment_attach_session(
  p_payment_id uuid,
  p_session_id text,
  p_checkout_url text,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.acc_payments
  set session_id = p_session_id,
      checkout_url = p_checkout_url,
      expires_at = p_expires_at,
      status = 'open'
  where id = p_payment_id
    and status in ('pending', 'open');

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.acc_payment_attach_session(uuid, text, text, timestamptz) from public;
grant execute on function public.acc_payment_attach_session(uuid, text, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- Durum yazımı (idempotent): aynı Stripe olayı iki kez işlenmez.
-- ---------------------------------------------------------------------------
create or replace function public.acc_payment_mark(
  p_payment_id uuid,
  p_status text,
  p_payment_intent_id text default null,
  p_paid_cents bigint default null,
  p_event_id text default null,
  p_event_type text default null,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text := case
    when p_status in (
      'pending', 'open', 'paid', 'failed', 'expired',
      'refunded', 'partially_refunded', 'disputed'
    ) then p_status
    else null
  end;
  v_existing text;
begin
  if v_status is null then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  if p_event_id is not null then
    select event_id into v_existing from public.acc_payment_events where event_id = p_event_id;
    if found then
      return jsonb_build_object('ok', true, 'duplicate', true, 'status', v_status);
    end if;
    insert into public.acc_payment_events (event_id, type, payment_id, payload)
    values (p_event_id, coalesce(p_event_type, 'unknown'), p_payment_id, coalesce(p_payload, '{}'::jsonb))
    on conflict (event_id) do nothing;
  end if;

  update public.acc_payments
  set status = v_status,
      payment_intent_id = coalesce(p_payment_intent_id, payment_intent_id),
      paid_at = case when v_status = 'paid' then coalesce(paid_at, now()) else paid_at end,
      metadata = metadata || jsonb_build_object('last_status', v_status, 'last_cents', p_paid_cents)
  where id = p_payment_id;

  return jsonb_build_object('ok', true, 'duplicate', false, 'status', v_status);
end;
$$;

revoke all on function public.acc_payment_mark(uuid, text, text, bigint, text, text, jsonb) from public;
grant execute on function public.acc_payment_mark(uuid, text, text, bigint, text, text, jsonb) to service_role;

create or replace function public.acc_payment_record_refund(
  p_payment_id uuid,
  p_refunded_cents bigint,
  p_event_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_amount bigint;
  v_refunded bigint;
  v_status text;
begin
  if p_event_id is not null and exists (
    select 1 from public.acc_payment_events where event_id = p_event_id
  ) then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  select amount_cents, refunded_cents into v_amount, v_refunded
  from public.acc_payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0002';
  end if;

  v_refunded := greatest(0, least(v_amount, coalesce(v_refunded, 0) + greatest(0, p_refunded_cents)));
  v_status := case when v_refunded >= v_amount then 'refunded' else 'partially_refunded' end;

  update public.acc_payments
  set refunded_cents = v_refunded, status = v_status
  where id = p_payment_id;

  if p_event_id is not null then
    insert into public.acc_payment_events (event_id, type, payment_id, payload)
    values (p_event_id, 'refund.recorded', p_payment_id, jsonb_build_object('refunded_cents', v_refunded))
    on conflict (event_id) do nothing;
  end if;

  return jsonb_build_object('ok', true, 'refunded_cents', v_refunded, 'status', v_status);
end;
$$;

revoke all on function public.acc_payment_record_refund(uuid, bigint, text) from public;
grant execute on function public.acc_payment_record_refund(uuid, bigint, text) to service_role;

-- ---------------------------------------------------------------------------
-- Okuma yardımcıları
-- ---------------------------------------------------------------------------
create or replace function public.acc_payment_get(p_payment_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(p) from public.acc_payments p where p.id = p_payment_id;
$$;

create or replace function public.acc_payment_by_booking(p_booking_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(p)
  from public.acc_payments p
  where p.booking_id = p_booking_id
  order by p.created_at desc
  limit 1;
$$;

create or replace function public.acc_payment_by_session(p_session_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(p) from public.acc_payments p where p.session_id = p_session_id limit 1;
$$;

create or replace function public.acc_payment_by_intent(p_payment_intent_id text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(p) from public.acc_payments p where p.payment_intent_id = p_payment_intent_id limit 1;
$$;

revoke all on function public.acc_payment_get(uuid) from public;
revoke all on function public.acc_payment_by_booking(uuid) from public;
revoke all on function public.acc_payment_by_session(text) from public;
revoke all on function public.acc_payment_by_intent(text) from public;
grant execute on function public.acc_payment_get(uuid) to service_role;
grant execute on function public.acc_payment_by_booking(uuid) to service_role;
grant execute on function public.acc_payment_by_session(text) to service_role;
grant execute on function public.acc_payment_by_intent(text) to service_role;
