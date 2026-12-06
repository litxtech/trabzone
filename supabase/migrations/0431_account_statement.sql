-- Kazanç/cüzdan ekranı için birleşik hesap hareketleri.
-- Tek RPC'de üç dikey: pazar siparişleri (satış+alış), yolculuk
-- (sürücü kazancı+yolcu harcaması) ve emlak satış işaretlemeleri.
-- direction: 'in' = kazanç, 'out' = harcama.

create or replace function public.account_statement()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'extensions'
as $function$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'entries', coalesce((
      select jsonb_agg(entry order by (entry ->> 'occurred_at') desc)
      from (
        -- Pazar satışı (satıcı geliri; komisyon düşülmüş net tutar)
        select jsonb_build_object(
          'id', 'mso-' || o.id::text,
          'kind', 'market_sale',
          'direction', 'in',
          'title', coalesce(nullif(btrim(li.title_snapshot), ''), 'Pazar siparişi'),
          'subtitle', 'Pazar satışı · ' || o.order_no,
          'amount_cents', o.total_cents - coalesce(o.commission_cents, 0),
          'gross_cents', o.total_cents,
          'commission_cents', coalesce(o.commission_cents, 0),
          'currency', o.currency,
          'status', o.status,
          'occurred_at', coalesce(o.updated_at, o.created_at),
          'ref_id', o.id
        ) as entry
        from public.marketplace_orders o
        left join lateral (
          select oi.title_snapshot
          from public.marketplace_order_items oi
          where oi.order_id = o.id
          order by oi.unit_price_cents desc
          limit 1
        ) li on true
        where o.seller_id = v_uid
          and o.status in ('delivered', 'completed')

        union all

        -- Pazar alışverişi (alıcı gideri)
        select jsonb_build_object(
          'id', 'mbo-' || o.id::text,
          'kind', 'market_purchase',
          'direction', 'out',
          'title', coalesce(nullif(btrim(li.title_snapshot), ''), 'Pazar siparişi'),
          'subtitle', 'Pazar alışverişi · ' || o.order_no,
          'amount_cents', o.total_cents,
          'gross_cents', o.total_cents,
          'commission_cents', 0,
          'currency', o.currency,
          'status', o.status,
          'occurred_at', coalesce(o.updated_at, o.created_at),
          'ref_id', o.id
        )
        from public.marketplace_orders o
        left join lateral (
          select oi.title_snapshot
          from public.marketplace_order_items oi
          where oi.order_id = o.id
          order by oi.unit_price_cents desc
          limit 1
        ) li on true
        where o.buyer_id = v_uid
          and o.status in ('delivered', 'completed')

        union all

        -- Yolculuk sürücü kazancı
        select jsonb_build_object(
          'id', 'rde-' || r.id::text,
          'kind', 'ride_earning',
          'direction', 'in',
          'title', coalesce(nullif(btrim(o.origin_label), ''), 'Kalkış')
                   || ' → ' ||
                   coalesce(nullif(btrim(o.dest_label), ''), 'Varış'),
          'subtitle', 'Yolculuk kazancı · ' || r.seats || ' koltuk',
          'amount_cents', r.total_cents,
          'gross_cents', r.total_cents,
          'commission_cents', 0,
          'currency', coalesce(r.currency, 'TRY'),
          'status', r.status,
          'occurred_at', coalesce(r.completed_at, r.updated_at, r.created_at),
          'ref_id', r.id
        )
        from public.ride_reservations r
        join public.ride_offers o on o.id = r.offer_id
        where o.driver_id = v_uid
          and r.status = 'completed'

        union all

        -- Yolculuk yolcu harcaması
        select jsonb_build_object(
          'id', 'rpo-' || r.id::text,
          'kind', 'ride_spend',
          'direction', 'out',
          'title', coalesce(nullif(btrim(o.origin_label), ''), 'Kalkış')
                   || ' → ' ||
                   coalesce(nullif(btrim(o.dest_label), ''), 'Varış'),
          'subtitle', 'Yolculuk ödemesi · ' || r.seats || ' koltuk',
          'amount_cents', r.total_cents,
          'gross_cents', r.total_cents,
          'commission_cents', 0,
          'currency', coalesce(r.currency, 'TRY'),
          'status', r.status,
          'occurred_at', coalesce(r.completed_at, r.updated_at, r.created_at),
          'ref_id', r.id
        )
        from public.ride_reservations r
        join public.ride_offers o on o.id = r.offer_id
        where r.passenger_id = v_uid
          and r.status = 'completed'

        union all

        -- Emlak satışı/kiralaması (sahip "satıldı" olarak işaretlediğinde)
        select jsonb_build_object(
          'id', 'res-' || l.id::text,
          'kind', 'realestate_sale',
          'direction', 'in',
          'title', l.title,
          'subtitle', case l.listing_kind
                        when 'rent' then 'Emlak · kiralandı'
                        when 'transfer' then 'Emlak · devredildi'
                        else 'Emlak · satıldı'
                      end,
          'amount_cents', l.price_cents,
          'gross_cents', l.price_cents,
          'commission_cents', 0,
          'currency', coalesce(l.currency, 'TRY'),
          'status', l.status,
          'occurred_at', coalesce(l.updated_at, l.created_at),
          'ref_id', l.id
        )
        from public.real_estate_listings l
        where l.owner_id = v_uid
          and l.status = 'sold'
          and l.deleted_at is null
      ) s
    ), '[]'::jsonb)
  );
end;
$function$;
