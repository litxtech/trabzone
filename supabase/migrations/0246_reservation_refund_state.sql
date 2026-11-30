-- ---------------------------------------------------------------------------
-- 0246 — Trabzone rezervasyonunda Stripe iadesinin rezervasyona yansıması
--
-- `server/stripe/payments.js` iadeyi Stripe'ta yaptıktan sonra rezervasyonun
-- `payment_status` / `paid_cents` alanlarını da günceller. Böylece otel
-- panelindeki tahsilat ve gelir raporları gerçek durumu gösterir.
-- ---------------------------------------------------------------------------

create or replace function public.acc_reservation_mark_refunded(
  p_reservation_id uuid,
  p_amount_cents bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_res public.acc_reservations%rowtype;
  v_refund bigint;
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

  v_refund := least(
    greatest(coalesce(p_amount_cents, v_res.paid_cents, 0), 0),
    coalesce(v_res.paid_cents, 0)
  );
  v_new_paid := greatest(coalesce(v_res.paid_cents, 0) - v_refund, 0);
  v_payment_status := case
    when v_new_paid <= 0 then 'refunded'
    else 'partial'
  end;

  update public.acc_reservations
     set paid_cents = v_new_paid,
         payment_status = v_payment_status
   where id = p_reservation_id;

  if v_refund > 0 then
    insert into public.acc_folio_items (
      property_id, reservation_id, kind, category, description,
      amount_cents, currency, occurred_on, method, note
    ) values (
      v_res.property_id, v_res.id, 'refund', 'pos',
      'Kart ile ön ödeme iadesi (Stripe)',
      v_refund, v_res.currency, current_date, 'card',
      'stripe-refund:' || v_res.id::text
    );
  end if;

  insert into public.acc_activity (property_id, actor_id, action, entity_type, entity_id, detail)
  values (
    v_res.property_id, null, 'reservation.refunded_online', 'reservation', v_res.id::text,
    jsonb_build_object('refunded_cents', v_refund, 'payment_status', v_payment_status)
  );

  return jsonb_build_object(
    'ok', true,
    'paid_cents', v_new_paid,
    'payment_status', v_payment_status
  );
end;
$$;

revoke all on function public.acc_reservation_mark_refunded(uuid, bigint) from public;
grant execute on function public.acc_reservation_mark_refunded(uuid, bigint) to service_role;
