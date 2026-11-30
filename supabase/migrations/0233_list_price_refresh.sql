-- ---------------------------------------------------------------------------
-- 0233 — Liste kartları için "gecelik başlangıç" fiyatını tazele
--
-- Sağlayıcı fiyatları 5 dakikalık önbellekle canlı çekilir; liste ekranındaki
-- kartlarda da fiyat görünmelidir. En düşük **satış** (marj dahil, gecelik)
-- fiyatı `external_price_from_cents` alanına yazar. Yalnızca servis rolü.
-- ---------------------------------------------------------------------------

create or replace function public.acc_liteapi_set_property_price(
  p_property_id uuid,
  p_price_cents bigint,
  p_currency text default null
)
returns void
language sql
security definer
set search_path = public
as $$
  update public.acc_properties
  set
    external_price_from_cents = greatest(0, coalesce(p_price_cents, 0)),
    external_currency = coalesce(
      nullif(upper(left(coalesce(p_currency, ''), 3)), ''),
      external_currency
    )
  where id = p_property_id
    and source = 'liteapi'
    and coalesce(p_price_cents, 0) > 0;
$$;

revoke all on function public.acc_liteapi_set_property_price(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.acc_liteapi_set_property_price(uuid, bigint, text) to service_role;
