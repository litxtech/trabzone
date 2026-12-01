-- 0317: supporter_my_status abonelik satırı seçimini düzelir.
--
-- Sorun: `v_sub` `created_at desc limit 1` ile EN SON oluşan satırı alıyordu.
-- Kullanıcının birden fazla premium_subscriptions satırı olduğunda (tekrar
-- satın alma denemesi, payment_pending'de kalan kayıt, eski iade/expired
-- satırı) en yeni satır aktif abonelik olmayabiliyor ve fonksiyon
-- `member_type='trial'` / `is_trial=true` döndürüyordu — üye olmasına
-- rağmen deneme ekranı görünmeye devam ediyordu.
--
-- Çözüm: "temsilî" satır artık yetki sırasına göre seçilir:
--   1) aktif/past_due ve süresi dolmamış      → asıl üyelik
--   2) canceled ama süresi dolmamış          → iptal edilmiş aktif üyelik
--   3) diğer aktif-türevi satırlar           → son işlem bilgilendirme için
--   4) payment_pending                        → doğrulama bekliyor
--   5) geri kalan (expired/refunded vb.)      → en yeni
-- Böylece eski/bozuk bir satır aktif üyeliği gölgeleyemez.

create or replace function public.supporter_my_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_trial_s  timestamptz;
  v_trial_e  timestamptz;
  v_exp      timestamptz;
  v_sub      record;
  v_status   text;
  v_type     text;
  v_payments jsonb;
  v_subs     jsonb;
begin
  select p.trial_started_at, p.trial_ends_at, p.supporter_expires_at
    into v_trial_s, v_trial_e, v_exp
  from public.profiles p
  where p.id = v_uid;

  -- Temsilî abonelik satırı: önce bugünkü yetkiyi veren, sonra en güncel.
  select s.* into v_sub
  from public.premium_subscriptions s
  where s.user_id = v_uid
  order by
    case
      when s.status in ('active', 'past_due')
           and s.current_period_end is not null
           and s.current_period_end > now() then 0
      when s.status = 'canceled'
           and s.current_period_end is not null
           and s.current_period_end > now() then 1
      when s.status in ('active', 'past_due', 'canceled') then 2
      when s.status = 'payment_pending' then 3
      else 4
    end,
    s.current_period_end desc nulls last,
    s.created_at desc
  limit 1;

  if public.tz_is_supporter(v_uid) then
    if v_sub.id is not null
       and v_sub.status in ('active', 'past_due', 'canceled')
       and v_sub.current_period_end is not null
       and v_sub.current_period_end > now() then
      v_type := case when v_sub.auto_renew then 'supporter' else 'canceled_active' end;
      v_status := case when v_sub.auto_renew then 'active' else 'canceled' end;
    else
      v_type := 'trial';
      v_status := 'trial';
    end if;
  elsif v_sub.id is not null and v_sub.status = 'payment_pending' then
    v_type := 'none';
    v_status := 'payment_pending';
  elsif v_sub.id is not null and v_sub.status = 'refunded' then
    v_type := 'none';
    v_status := 'refunded';
  elsif v_sub.id is not null and v_sub.status = 'canceled' then
    v_type := 'none';
    v_status := 'expired';
  else
    v_type := 'none';
    v_status := 'expired';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', pay.id,
      'amount_cents', pay.amount_cents,
      'currency', pay.currency,
      'status', pay.status,
      'platform', pay.platform,
      'is_renewal', pay.is_renewal,
      'paid_at', pay.paid_at,
      'created_at', pay.created_at
    ) order by pay.created_at desc
  ), '[]'::jsonb)
  into v_payments
  from (
    select * from public.premium_payments pay
    where pay.user_id = v_uid
    order by pay.created_at desc
    limit 20
  ) pay;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', h.id,
      'status', h.status,
      'platform', h.platform,
      'product_id', h.product_id,
      'auto_renew', h.auto_renew,
      'started_at', h.started_at,
      'current_period_end', h.current_period_end,
      'canceled_at', h.canceled_at,
      'created_at', h.created_at
    ) order by h.created_at desc
  ), '[]'::jsonb)
  into v_subs
  from (
    select * from public.premium_subscriptions hs
    where hs.user_id = v_uid
    order by hs.created_at desc
    limit 10
  ) h;

  return jsonb_build_object(
    'status', v_status,
    'member_type', v_type,
    'is_supporter', public.tz_is_supporter(v_uid),
    'is_trial', v_type = 'trial',
    'trial_started_at', v_trial_s,
    'trial_ends_at', v_trial_e,
    'trial_days_left', case
      when v_trial_e is null then null
      else greatest(0, ceil(extract(epoch from (v_trial_e - now())) / 86400))::int
    end,
    'supporter_expires_at', v_exp,
    'subscription', case when v_sub.id is null then null else jsonb_build_object(
      'id', v_sub.id,
      'plan', v_sub.plan,
      'status', v_sub.status,
      'platform', v_sub.platform,
      'product_id', v_sub.product_id,
      'auto_renew', v_sub.auto_renew,
      'started_at', v_sub.started_at,
      'current_period_end', v_sub.current_period_end,
      'canceled_at', v_sub.canceled_at,
      'last_verified_at', v_sub.last_verified_at
    ) end,
    'payments', v_payments,
    'subscriptions', v_subs
  );
end;
$$;

revoke all on function public.supporter_my_status() from public, anon;
grant execute on function public.supporter_my_status() to authenticated;
