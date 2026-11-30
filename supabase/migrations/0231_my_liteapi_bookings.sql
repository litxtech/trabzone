-- ---------------------------------------------------------------------------
-- 0231 — Misafirin ön ödemeli (LiteAPI) rezervasyonlarını listeleme
--
-- Sağlayıcı rezervasyonları `acc_reservations` tablosunda tutulmaz (bkz. 0227).
-- Bu yüzden misafirin kendi dış rezervasyonlarını ve Stripe ödeme durumlarını
-- tek çağrıda görebilmesi için kullanıcıya kapsanmış bir okuma fonksiyonu.
-- ---------------------------------------------------------------------------

create or replace function public.acc_my_liteapi_bookings()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(entry order by entry->>'created_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', b.id,
      'status', b.status,
      'check_in', b.check_in,
      'check_out', b.check_out,
      'adults', b.adults,
      'children', b.children,
      'nights', greatest(1, b.check_out - b.check_in),
      'price_cents', b.price_cents,
      'currency', b.currency,
      'room_name', coalesce(b.offer_snapshot->>'roomName', 'Oda'),
      'board_name', b.offer_snapshot->>'boardName',
      'refundable', case
        when b.offer_snapshot->>'refundable' = 'true' then true
        when b.offer_snapshot->>'refundable' = 'false' then false
        else null
      end,
      'payment_at_property', b.payment_at_property,
      'provider_booking_id', b.provider_booking_id,
      'error', b.error,
      'created_at', b.created_at,
      'property', jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'district', coalesce(p.district, p.external_district),
        'cover_path', p.cover_path,
        'phone', p.phone
      ),
      'payment', (
        select jsonb_build_object(
          'id', pay.id,
          'status', pay.status,
          'amount_cents', pay.amount_cents,
          'refunded_cents', pay.refunded_cents,
          'currency', pay.currency,
          'checkout_url', pay.checkout_url
        )
        from public.acc_payments pay
        where pay.booking_id = b.id
        order by pay.created_at desc
        limit 1
      )
    ) as entry
    from public.acc_liteapi_bookings b
    join public.acc_properties p on p.id = b.property_id
    where b.user_id = auth.uid()
  ) rows;
$$;

revoke all on function public.acc_my_liteapi_bookings() from public, anon;
grant execute on function public.acc_my_liteapi_bookings() to authenticated, service_role;
