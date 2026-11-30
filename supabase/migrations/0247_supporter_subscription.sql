-- ---------------------------------------------------------------------------
-- 0247 — Trabzone Destekçisi: abonelik + 14 günlük deneme + sunucu yetkileri
--
-- Model:
--   * Deneme hakkı profiles.trial_* alanlarında tutulur; hesap başına bir kez.
--   * Ödenen üyelikler mevcut premium_subscriptions / premium_payments
--     tablolarında tutulur; mağaza alanları (platform, transaction, product)
--     bu tablolar genişletilerek eklenir.
--   * Anlık yetki tek noktadan okunur: profiles.supporter_expires_at
--     (deneme bitişi veya ödeme dönem sonu). tz_is_supporter() bunu ve
--     abonelik satırlarını birlikte değerlendirir.
--   * Yazma yolları (gönderi, yorum, mesaj, arama, reels, hikâye) sunucuda
--     tz_require_supporter() ile korunur; arayüz gizlemesi tek başına yeterli
--     değildir.
-- ---------------------------------------------------------------------------

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Şema genişletme
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz,
  add column if not exists trial_3d_notified_at timestamptz,
  add column if not exists trial_1d_notified_at timestamptz,
  add column if not exists supporter_expires_at timestamptz;

comment on column public.profiles.trial_started_at is
  'Destekçi denemesinin başladığı an. Boşsa deneme hiç kullanılmamış demektir.';
comment on column public.profiles.trial_ends_at is
  'Destekçi denemesinin bittiği an (başlangıç + 14 gün).';
comment on column public.profiles.supporter_expires_at is
  'Destekçi haklarının geçerli olduğu son an (deneme veya ödeme dönem sonu).';

alter table public.premium_subscriptions
  add column if not exists platform text,
  add column if not exists store_transaction_id text,
  add column if not exists original_transaction_id text,
  add column if not exists product_id text,
  add column if not exists environment text,
  add column if not exists last_verified_at timestamptz;

alter table public.premium_payments
  add column if not exists platform text,
  add column if not exists transaction_id text;

-- Abonelik durum kümesi: trial/active/expired/canceled/payment_pending/refunded
-- ile mevcut past_due durumu korunur.
alter table public.premium_subscriptions
  drop constraint if exists premium_subscriptions_status_check;
alter table public.premium_subscriptions
  add constraint premium_subscriptions_status_check
  check (status = any (array[
    'trial', 'active', 'past_due', 'canceled', 'expired',
    'payment_pending', 'refunded'
  ]));

-- Mağaza tarafındaki tekil işlem anahtarları (yenileme aynı
-- original_transaction_id'yi taşır; her dönem yeni transaction_id alır).
create unique index if not exists premium_subscriptions_store_tx_uidx
  on public.premium_subscriptions (platform, store_transaction_id)
  where store_transaction_id is not null;

create unique index if not exists premium_subscriptions_orig_tx_uidx
  on public.premium_subscriptions (user_id, platform, original_transaction_id)
  where original_transaction_id is not null;

create unique index if not exists premium_payments_tx_uidx
  on public.premium_payments (platform, transaction_id)
  where transaction_id is not null;

create index if not exists profiles_supporter_expiry_idx
  on public.profiles (supporter_expires_at)
  where supporter_expires_at is not null;

-- ---------------------------------------------------------------------------
-- 2. Mevcut kullanıcılara tek seferlik 14 günlük deneme
-- ---------------------------------------------------------------------------

update public.profiles
   set trial_started_at = now(),
       trial_ends_at   = now() + interval '14 days',
       supporter_expires_at = greatest(
         coalesce(supporter_expires_at, '-infinity'::timestamptz),
         now() + interval '14 days'
       )
 where trial_started_at is null
   and account_status <> 'deleted';

-- ---------------------------------------------------------------------------
-- 3. Çekirdek yetki fonksiyonları
-- ---------------------------------------------------------------------------

-- Kullanıcının o an Destekçi sayılıp sayılmadığı.
-- Tek doğruluk kaynağı: profiles.supporter_expires_at + abonelik satırları.
create or replace function public.tz_is_supporter(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select
      (p.supporter_expires_at is not null and p.supporter_expires_at > now())
      or exists (
        select 1
        from public.premium_subscriptions s
        where s.user_id = p.id
          and s.status in ('active', 'past_due', 'canceled')
          and s.current_period_end is not null
          and s.current_period_end > now()
      )
    from public.profiles p
    where p.id = p_user_id
  ), false);
$$;

revoke all on function public.tz_is_supporter(uuid) from public, anon;
grant execute on function public.tz_is_supporter(uuid) to authenticated, service_role;

-- Abonelik gerektiren işlem kapısı. Adminler denetim için muaftır.
create or replace function public.tz_require_supporter(p_user_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.is_admin() then
    return;
  end if;

  if not public.tz_is_supporter(p_user_id) then
    raise exception 'subscription_required' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.tz_require_supporter(uuid) from public, anon;
grant execute on function public.tz_require_supporter(uuid) to authenticated, service_role;

-- Abonelik satırı değişince profiles.supporter_expires_at'i yeniden hesaplar.
create or replace function public.supporter_refresh_entitlement(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paid timestamptz;
begin
  select max(s.current_period_end)
    into v_paid
  from public.premium_subscriptions s
  where s.user_id = p_user_id
    and s.status in ('active', 'past_due', 'canceled')
    and s.current_period_end is not null
    and s.current_period_end > now();

  update public.profiles p
     set supporter_expires_at = case
           when v_paid is null and p.trial_ends_at is null then null
           when v_paid is null then p.trial_ends_at
           when p.trial_ends_at is null or p.trial_ends_at < v_paid then v_paid
           else p.trial_ends_at
         end
   where p.id = p_user_id;
end;
$$;

revoke all on function public.supporter_refresh_entitlement(uuid) from public, anon, authenticated;
grant execute on function public.supporter_refresh_entitlement(uuid) to service_role;

create or replace function public.supporter_subscriptions_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.supporter_refresh_entitlement(old.user_id);
    return old;
  end if;
  perform public.supporter_refresh_entitlement(new.user_id);
  return new;
end;
$$;

drop trigger if exists supporter_subscriptions_touch on public.premium_subscriptions;
create trigger supporter_subscriptions_touch
  after insert or update or delete on public.premium_subscriptions
  for each row execute function public.supporter_subscriptions_touch();

revoke all on function public.supporter_subscriptions_touch() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Yeni kullanıcıda deneme hakkı (kayıt başına bir kez)
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
  v_first    text;
  v_last     text;
  v_birth    text;
  v_date     date;
begin
  -- A verified, available username is claimed afterwards through
  -- complete_registration(); the placeholder only satisfies NOT NULL/UNIQUE.
  v_username := 'u_' || substr(replace(new.id::text, '-', ''), 1, 10);
  v_first    := coalesce(nullif(trim(new.raw_user_meta_data ->> 'first_name'), ''), 'Trabzone');
  v_last     := coalesce(nullif(trim(new.raw_user_meta_data ->> 'last_name'), ''), 'Üyesi');

  insert into public.profiles (
    id, username, first_name, last_name,
    trial_started_at, trial_ends_at, supporter_expires_at
  )
  values (
    new.id, v_username, v_first, v_last,
    now(), now() + interval '14 days', now() + interval '14 days'
  );

  insert into public.profile_private (user_id) values (new.id);
  insert into public.profile_settings (user_id) values (new.id);
  insert into public.user_preferences (user_id) values (new.id);

  insert into public.user_role_assignments (user_id, role_key)
  values (new.id, 'user')
  on conflict do nothing;

  -- Kayıt formunda beyan edilen doğum tarihi varsa yaş kaydı burada kurulur.
  -- 13 yaş altı beyanlar `age_below_minimum` ile kaydı reddeder.
  v_birth := nullif(trim(coalesce(new.raw_user_meta_data ->> 'birth_date', '')), '');
  if v_birth is not null then
    begin
      v_date := v_birth::date;
    exception when others then
      v_date := null;
    end;

    if v_date is not null then
      perform public.safety_apply_birth_date(new.id, v_date, 'signup');
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. İstemcinin okuyacağı üyelik durumu
-- ---------------------------------------------------------------------------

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
begin
  select p.trial_started_at, p.trial_ends_at, p.supporter_expires_at
    into v_trial_s, v_trial_e, v_exp
  from public.profiles p
  where p.id = v_uid;

  select s.* into v_sub
  from public.premium_subscriptions s
  where s.user_id = v_uid
  order by s.created_at desc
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
    'payments', v_payments
  );
end;
$$;

revoke all on function public.supporter_my_status() from public, anon;
grant execute on function public.supporter_my_status() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Mağaza doğrulaması sonrası kayıt (yalnızca service_role / edge function)
-- ---------------------------------------------------------------------------

-- p_payload:
--   user_id, platform ('ios'|'android'), product_id,
--   transaction_id, original_transaction_id, environment,
--   expires_at (timestamptz), status ('active'|'expired'|'refunded'|'payment_pending'|'canceled'),
--   auto_renew boolean, amount_cents bigint, currency text, purchased_at timestamptz
create or replace function public.supporter_apply_verified_purchase(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user       uuid := nullif(p_payload ->> 'user_id', '')::uuid;
  v_platform   text := lower(coalesce(nullif(p_payload ->> 'platform', ''), ''));
  v_product    text := nullif(p_payload ->> 'product_id', '');
  v_tx         text := nullif(p_payload ->> 'transaction_id', '');
  v_orig_tx    text := nullif(p_payload ->> 'original_transaction_id', '');
  v_env        text := nullif(p_payload ->> 'environment', '');
  v_expires    timestamptz := nullif(p_payload ->> 'expires_at', '')::timestamptz;
  v_status     text := lower(coalesce(nullif(p_payload ->> 'status', ''), 'active'));
  v_auto_renew boolean := coalesce((p_payload ->> 'auto_renew')::boolean, true);
  v_amount     bigint := coalesce(nullif(p_payload ->> 'amount_cents', '')::bigint, 0);
  v_currency   text := upper(coalesce(nullif(p_payload ->> 'currency', ''), 'TRY'));
  v_purchased  timestamptz := coalesce(nullif(p_payload ->> 'purchased_at', '')::timestamptz, now());
  v_sub        public.premium_subscriptions%rowtype;
  v_sub_id     uuid;
  v_now_status text;
begin
  if v_user is null then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  if v_platform not in ('ios', 'android') then
    raise exception 'invalid_platform' using errcode = '22023';
  end if;
  if v_tx is null then
    raise exception 'missing_transaction_id' using errcode = '22023';
  end if;

  -- İade/iptal: dönem sonuna kadar haklar korunur; status 'canceled' yazılır,
  -- current_period_end expires_at'ten gelir. 'refunded' anında düşürür.
  v_now_status := case
    when v_status in ('refunded', 'expired') then 'refunded'
    when v_status = 'payment_pending' then 'payment_pending'
    when v_status = 'canceled' or not v_auto_renew then 'canceled'
    else 'active'
  end;
  if v_now_status = 'refunded' and v_status = 'expired' then
    v_now_status := 'expired';
  end if;

  -- Abonelik satırı: orijinal işlem anahtarıyla eşle; yoksa transaction ile.
  select s.* into v_sub
  from public.premium_subscriptions s
  where s.user_id = v_user
    and s.platform = v_platform
    and (
      (v_orig_tx is not null and s.original_transaction_id = v_orig_tx)
      or (v_orig_tx is null and s.store_transaction_id = v_tx)
    )
  order by s.created_at desc
  limit 1;

  if v_sub.id is null then
    insert into public.premium_subscriptions (
      user_id, plan, status, started_at, current_period_end, auto_renew,
      canceled_at, platform, store_transaction_id, original_transaction_id,
      product_id, environment, last_verified_at
    )
    values (
      v_user, 'destekci', v_now_status, v_purchased, v_expires, v_auto_renew,
      case when v_now_status = 'canceled' then now() else null end,
      v_platform, v_tx, coalesce(v_orig_tx, v_tx), v_product, v_env, now()
    )
    returning * into v_sub;
  else
    update public.premium_subscriptions s
       set status = v_now_status,
           current_period_end = coalesce(v_expires, s.current_period_end),
           auto_renew = case when v_status = 'canceled' then false else v_auto_renew end,
           canceled_at = case
             when v_now_status = 'canceled' and s.canceled_at is null then now()
             else s.canceled_at
           end,
           store_transaction_id = v_tx,
           original_transaction_id = coalesce(v_orig_tx, s.original_transaction_id),
           product_id = coalesce(v_product, s.product_id),
           environment = coalesce(v_env, s.environment),
           last_verified_at = now(),
           updated_at = now()
     where s.id = v_sub.id
    returning * into v_sub;
  end if;

  v_sub_id := v_sub.id;

  -- Ödeme kaydı: aynı transaction ikinci kez yazılmaz (idempotent).
  if v_now_status in ('active', 'canceled', 'past_due') and v_amount > 0 then
    insert into public.premium_payments (
      user_id, subscription_id, amount_cents, currency, status,
      is_renewal, provider, platform, transaction_id, paid_at
    )
    select
      v_user, v_sub_id, v_amount, v_currency, 'succeeded',
      exists (
        select 1 from public.premium_payments pay
        where pay.subscription_id = v_sub_id and pay.status = 'succeeded'
      ),
      v_platform, v_platform, v_tx, coalesce(v_purchased, now())
    where not exists (
      select 1 from public.premium_payments pay
      where pay.platform = v_platform and pay.transaction_id = v_tx
    );
  end if;

  perform public.supporter_refresh_entitlement(v_user);

  return jsonb_build_object(
    'subscription_id', v_sub_id,
    'status', v_sub.status,
    'is_supporter', public.tz_is_supporter(v_user)
  );
end;
$$;

revoke all on function public.supporter_apply_verified_purchase(jsonb) from public, anon, authenticated;
grant execute on function public.supporter_apply_verified_purchase(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Deneme bitiş bildirimleri (3 gün ve 1 gün kala, günde bir kez)
-- ---------------------------------------------------------------------------

create or replace function public.supporter_trial_notices()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row     record;
  v_sent    integer := 0;
  v_days    integer;
begin
  for v_row in
    select p.id, p.trial_ends_at
    from public.profiles p
    where p.trial_ends_at is not null
      and p.trial_ends_at > now()
      and p.trial_ends_at <= now() + interval '3 days'
      and p.account_status = 'active'
      and not exists (
        select 1 from public.premium_subscriptions s
        where s.user_id = p.id
          and s.status in ('active', 'past_due', 'canceled')
          and s.current_period_end > now()
      )
  loop
    v_days := greatest(1, ceil(extract(epoch from (v_row.trial_ends_at - now())) / 86400))::int;

    if v_days <= 1 and v_row.trial_1d_notified_at is null then
      perform public.tz_notify(
        v_row.id, null, 'system',
        'Ücretsiz deneme süreniz yarın bitiyor',
        'Trabzone Destekçisi üyeliğinizi başlatmazsanız mesajlaşma, arama ve paylaşım özellikleri kapanacaktır. Üyelik istemezseniz ücretsiz kullanıma devam edebilirsiniz.',
        'subscription', v_row.id::text, '/subscription'
      );
      update public.profiles set trial_1d_notified_at = now() where id = v_row.id;
      v_sent := v_sent + 1;
    elsif v_days <= 3 and v_row.trial_3d_notified_at is null then
      perform public.tz_notify(
        v_row.id, null, 'system',
        'Ücretsiz denemenizin bitmesine 3 gün kaldı',
        'Deneme süreniz dolduğunda tüm özellikleri kullanmaya devam etmek için Trabzone Destekçisi üyeliğinizi başlatabilirsiniz.',
        'subscription', v_row.id::text, '/subscription'
      );
      update public.profiles set trial_3d_notified_at = now() where id = v_row.id;
      v_sent := v_sent + 1;
    end if;
  end loop;

  return v_sent;
end;
$$;

revoke all on function public.supporter_trial_notices() from public, anon, authenticated;
grant execute on function public.supporter_trial_notices() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'supporter-trial-notices',
      '17 9 * * *',
      'select public.supporter_trial_notices()'
    );
  end if;
exception when others then
  raise notice 'cron schedule skipped: %', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- 8. Sunucu tarafı yazma kapıları
-- ---------------------------------------------------------------------------

-- 8a. Gönderi oluşturma
CREATE OR REPLACE FUNCTION public.feed_create_post(p_body text DEFAULT NULL::text, p_media jsonb DEFAULT '[]'::jsonb, p_visibility text DEFAULT 'public'::text, p_city text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid      uuid := public.tz_require_uid();
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_media    jsonb := coalesce(p_media, '[]'::jsonb);
  v_vis      text := coalesce(nullif(trim(p_visibility), ''), 'public');
  v_item     jsonb;
  v_count    integer := 0;
  v_post_id  uuid;
  v_type     text;
  v_thumb    text;
  v_index    integer := 0;
begin
  perform public.tz_require_supporter(v_uid);
  if v_vis not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(v_media);
  if v_count > 10 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  if v_body is null and v_count = 0 then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  -- Ã‡ocuk hesabÄ±: herkese aÃ§Ä±k paylaÅŸÄ±m ve konum etiketi sunucuda kapatÄ±lÄ±r.
  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
    p_city := null;
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  insert into public.posts (author_id, body, visibility, city)
  values (v_uid, v_body, v_vis, nullif(trim(coalesce(p_city, '')), ''))
  returning id into v_post_id;

  for v_item in select * from jsonb_array_elements(v_media)
  loop
    v_type := v_item ->> 'media_type';
    if v_type not in ('image', 'video') then
      raise exception 'invalid_media_type' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_item ->> 'storage_path', v_uid);

    v_thumb := nullif(trim(coalesce(v_item ->> 'thumbnail_path', '')), '');
    if v_thumb is not null then
      perform public.tz_validate_media_path(v_thumb, v_uid);
    end if;

    insert into public.post_media (
      post_id, storage_path, thumbnail_path, media_type, width, height, duration_ms, sort_order
    )
    values (
      v_post_id,
      v_item ->> 'storage_path',
      v_thumb,
      v_type,
      nullif(v_item ->> 'width', '')::integer,
      nullif(v_item ->> 'height', '')::integer,
      nullif(v_item ->> 'duration_ms', '')::integer,
      v_index
    );

    v_index := v_index + 1;
  end loop;

  return jsonb_build_object('id', v_post_id);
end;
$function$;


-- 8b. Yorum ekleme (post + reel + match; yanıtlar dahil)
CREATE OR REPLACE FUNCTION public.comment_add(p_content_type text, p_content_id uuid, p_body text, p_parent uuid DEFAULT NULL::uuid, p_media jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid        uuid := public.tz_require_uid();
  v_type       text := coalesce(nullif(trim(p_content_type), ''), 'post');
  v_body       text := nullif(trim(coalesce(p_body, '')), '');
  v_media      jsonb := coalesce(p_media, '[]'::jsonb);
  v_owner      uuid;
  v_locked     boolean := false;
  v_parent     uuid := p_parent;
  v_parent_author uuid;
  v_parent_root uuid;
  v_policy     text;
  v_id         uuid;
  v_actor      text;
  v_count      integer;
  v_route      text;
  v_item       jsonb;
  v_i          integer := 0;
  v_media_item jsonb;
begin
  perform public.tz_require_supporter(v_uid);
  if v_type = 'match' then
    return public.sports_comment_add(p_content_id, p_body, p_parent, p_media, v_uid);
  end if;

  if v_type not in ('post', 'reel') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  if jsonb_typeof(v_media) <> 'array' or jsonb_array_length(v_media) > 4 then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  if (v_body is null or char_length(v_body) = 0) and jsonb_array_length(v_media) = 0 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;
  if v_body is not null and char_length(v_body) > 1000 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;

  if v_type = 'post' then
    if not public.can_view_post(p_content_id) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;
    select p.author_id, p.comments_locked into v_owner, v_locked
    from public.posts p where p.id = p_content_id;
    v_route := '/post/' || p_content_id::text;
  else
    if not public.can_view_reel(p_content_id) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;
    select r.author_id, r.comments_locked into v_owner, v_locked
    from public.reels r where r.id = p_content_id;
    v_route := '/reel/' || p_content_id::text;
  end if;

  if v_locked and v_owner <> v_uid then
    raise exception 'comments_locked' using errcode = '42501';
  end if;

  select c.comment_policy into v_policy
  from public.child_protection_settings c
  where c.user_id = v_owner;

  if found and v_owner <> v_uid then
    if v_policy = 'nobody' then
      raise exception 'comments_disabled' using errcode = '42501';
    end if;
    if v_policy = 'friends' and not public.are_friends(v_uid, v_owner) then
      raise exception 'comments_friends_only' using errcode = '42501';
    end if;
  end if;

  if v_parent is not null then
    if v_type = 'post' then
      select c.author_id, c.parent_id into v_parent_author, v_parent_root
      from public.post_comments c
      where c.id = p_parent and c.post_id = p_content_id and c.moderation_status = 'visible';

      if v_parent_author is null then
        raise exception 'invalid_parent' using errcode = '22023';
      end if;
      v_parent := coalesce(v_parent_root, p_parent);
    else
      select c.author_id, c.parent_id into v_parent_author, v_parent_root
      from public.reel_comments c
      where c.id = p_parent and c.reel_id = p_content_id and c.moderation_status = 'visible';

      if v_parent_author is null then
        raise exception 'invalid_parent' using errcode = '22023';
      end if;
      v_parent := coalesce(v_parent_root, p_parent);
    end if;
  end if;

  perform public.safety_check_rate('comment_create', 120, interval '1 day');

  if v_type = 'post' then
    insert into public.post_comments (post_id, author_id, parent_id, body)
    values (p_content_id, v_uid, v_parent, coalesce(v_body, ''))
    returning id into v_id;
  else
    insert into public.reel_comments (reel_id, author_id, parent_id, body)
    values (p_content_id, v_uid, v_parent, coalesce(v_body, ''))
    returning id into v_id;
  end if;

  for v_media_item in select * from jsonb_array_elements(v_media)
  loop
    if jsonb_typeof(v_media_item) <> 'object' then
      raise exception 'invalid_media' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_media_item->>'storage_path', v_uid);
    if nullif(v_media_item->>'thumbnail_path', '') is not null then
      perform public.tz_validate_media_path(v_media_item->>'thumbnail_path', v_uid);
    end if;

    insert into public.comment_media (
      comment_id, content_type, media_type, storage_path, thumbnail_path,
      width, height, duration_ms, sort_order
    )
    values (
      v_id,
      v_type,
      case when v_media_item->>'media_type' = 'video' then 'video' else 'image' end,
      v_media_item->>'storage_path',
      nullif(v_media_item->>'thumbnail_path', ''),
      nullif(v_media_item->>'width', '')::integer,
      nullif(v_media_item->>'height', '')::integer,
      nullif(v_media_item->>'duration_ms', '')::integer,
      v_i
    );
    v_i := v_i + 1;
  end loop;

  select pr.username into v_actor from public.profiles pr where pr.id = v_uid;

  if v_owner <> v_uid then
    perform public.tz_notify(
      v_owner,
      v_uid,
      'comment',
      coalesce(v_actor, 'Yeni yorum'),
      left(coalesce(v_body, 'Medya'), 120),
      v_type,
      p_content_id::text,
      v_route
    );
  end if;

  -- YanÄ±t bildirimi `comment` tÃ¼rÃ¼yle gÃ¶nderilir: `comment_reply` notifications_kind_check
  -- listesinde olmadÄ±ÄŸÄ±ndan Ã¶nceki sÃ¼rÃ¼mde yanÄ±t eklemek hata veriyordu.
  if v_parent_author is not null and v_parent_author <> v_uid and v_parent_author <> v_owner then
    perform public.tz_notify(
      v_parent_author,
      v_uid,
      'comment',
      coalesce(v_actor, 'Bir kullanÄ±cÄ±') || ' yorumuna yanÄ±t verdi',
      left(coalesce(v_body, 'Medya'), 120),
      v_type,
      p_content_id::text,
      v_route || '?comment=' || v_id::text
    );
  end if;

  v_item := public.tz_comment_with_replies(v_type, v_id, v_uid, 3);
  return v_item;
end;
$function$;


-- 8c. Eski feed yorumu yazma yolu (geriye dönük uyumluluk)
CREATE OR REPLACE FUNCTION public.feed_add_comment(p_post_id uuid, p_body text, p_parent uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_body   text := nullif(trim(coalesce(p_body, '')), '');
  v_owner  uuid;
  v_policy text;
  v_id     uuid;
  v_username text;
begin
  perform public.tz_require_supporter(v_uid);
  if not public.can_view_post(p_post_id) then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  if v_body is null or char_length(v_body) > 1000 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;

  select p.author_id into v_owner from public.posts p where p.id = p_post_id;

  -- Cocuk korumali hesaplarda yorum politikasi uygulanir.
  select c.comment_policy into v_policy
  from public.child_protection_settings c
  where c.user_id = v_owner;

  if found and v_owner <> v_uid then
    if v_policy = 'nobody' then
      raise exception 'comments_disabled' using errcode = '42501';
    end if;
    if v_policy = 'friends' and not public.are_friends(v_uid, v_owner) then
      raise exception 'comments_friends_only' using errcode = '42501';
    end if;
  end if;

  if p_parent is not null and not exists (
    select 1 from public.post_comments c
    where c.id = p_parent and c.post_id = p_post_id
  ) then
    raise exception 'invalid_parent' using errcode = '22023';
  end if;

  perform public.safety_check_rate('comment_create', 120, interval '1 day');

  insert into public.post_comments (post_id, author_id, parent_id, body)
  values (p_post_id, v_uid, p_parent, v_body)
  returning id into v_id;

  select pr.username || ' yorum yaptÄ±' into v_username
  from public.profiles pr where pr.id = v_uid;

  perform public.tz_notify(
    v_owner, v_uid, 'comment', coalesce(v_username, 'Yeni yorum'),
    left(v_body, 120), 'post', p_post_id::text, '/post/' || p_post_id::text
  );

  return jsonb_build_object('id', v_id);
end;
$function$;


-- 8d. Eski reels yorumu yazma yolu
CREATE OR REPLACE FUNCTION public.reel_add_comment(p_reel_id uuid, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid      uuid := public.tz_require_uid();
  v_body     text := trim(coalesce(p_body, ''));
  v_author   uuid;
  v_policy   text;
  v_comment  uuid;
  v_username text;
begin
  perform public.tz_require_supporter(v_uid);
  if not public.can_view_reel(p_reel_id) then
    raise exception 'reel_not_found' using errcode = '22023';
  end if;

  if char_length(v_body) < 1 or char_length(v_body) > 1000 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;

  select r.author_id into v_author from public.reels r where r.id = p_reel_id;

  -- Ã‡ocuk korumalÄ± hesaplarda yorum politikasÄ± uygulanÄ±r.
  if v_author is not null and v_author <> v_uid and public.safety_is_child_protected(v_author) then
    select c.comment_policy into v_policy
    from public.child_protection_settings c
    where c.user_id = v_author;

    if coalesce(v_policy, 'friends') = 'nobody' then
      raise exception 'comments_disabled' using errcode = '42501';
    end if;

    if coalesce(v_policy, 'friends') = 'friends' and not public.are_friends(v_uid, v_author) then
      raise exception 'comments_friends_only' using errcode = '42501';
    end if;
  end if;

  perform public.safety_check_rate('reel_comment', 120, interval '1 hour');

  insert into public.reel_comments (reel_id, author_id, body)
  values (p_reel_id, v_uid, v_body)
  returning id into v_comment;

  if v_author <> v_uid then
    select pr.username || ' Reels videona yorum yaptÄ±' into v_username
    from public.profiles pr where pr.id = v_uid;
    perform public.tz_notify(
      v_author, v_uid, 'comment', coalesce(v_username, 'Reels videona yorum yapÄ±ldÄ±'), null,
      'reel', p_reel_id::text, '/reels'
    );
  end if;

  return public.tz_reel_comment_json(v_comment, v_uid);
end;
$function$;


-- 8e. Özel mesaj gönderme
CREATE OR REPLACE FUNCTION public.chat_send_message(p_conversation_id uuid, p_kind text DEFAULT 'text'::text, p_body text DEFAULT NULL::text, p_media_path text DEFAULT NULL::text, p_media_meta jsonb DEFAULT '{}'::jsonb, p_reply_to uuid DEFAULT NULL::uuid, p_media jsonb DEFAULT '[]'::jsonb, p_client_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid      uuid := public.tz_require_uid();
  v_media    jsonb := coalesce(p_media, '[]'::jsonb);
  v_kind     text := coalesce(nullif(trim(p_kind), ''), 'text');
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_meta     jsonb := coalesce(p_media_meta, '{}'::jsonb);
  v_first    text := p_media_path;
  v_existing uuid;
  v_id       uuid;
  v_conv     public.conversations%rowtype;
  v_peer     uuid;
  v_preview  text;
  v_member   record;
  v_sender   text;
  v_item     jsonb;
  v_i        integer := 0;
begin
  perform public.tz_require_supporter(v_uid);
  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  -- Idempotent retry: return the message that was already stored.
  if p_client_id is not null then
    select m.id into v_existing
    from public.messages m
    where m.sender_id = v_uid
      and m.client_id = p_client_id
      and m.conversation_id = p_conversation_id
    limit 1;

    if v_existing is not null then
      return public.tz_message_json(v_existing, v_uid);
    end if;
  end if;

  if jsonb_typeof(v_media) <> 'array' or jsonb_array_length(v_media) > 10 then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  if jsonb_array_length(v_media) > 0 then
    v_item := v_media -> 0;
    if v_kind = 'text' then
      v_kind := case when v_item->>'media_type' in ('image', 'video', 'audio', 'file')
        then v_item->>'media_type' else 'file' end;
    end if;
  end if;

  if v_kind not in ('text', 'image', 'video', 'audio', 'file') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 4000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if v_kind = 'text' and v_body is null then
    raise exception 'empty_message' using errcode = '22023';
  end if;

  if v_kind <> 'text' then
    if jsonb_array_length(v_media) = 0 then
      if v_first is null or split_part(v_first, '/', 1) <> p_conversation_id::text then
        raise exception 'invalid_media_path' using errcode = '22023';
      end if;
    else
      for v_item in select value from jsonb_array_elements(v_media)
      loop
        if jsonb_typeof(v_item) <> 'object'
           or nullif(v_item->>'storage_path', '') is null
           or split_part(v_item->>'storage_path', '/', 1) <> p_conversation_id::text then
          raise exception 'invalid_media_path' using errcode = '22023';
        end if;

        if nullif(v_item->>'thumbnail_path', '') is not null
           and split_part(v_item->>'thumbnail_path', '/', 1) <> p_conversation_id::text then
          raise exception 'invalid_media_path' using errcode = '22023';
        end if;
      end loop;

      v_first := v_media -> 0 ->> 'storage_path';
      v_meta := jsonb_build_object(
        'mime', v_media -> 0 ->> 'mime',
        'name', v_media -> 0 ->> 'name',
        'size', v_media -> 0 -> 'size',
        'width', v_media -> 0 -> 'width',
        'height', v_media -> 0 -> 'height',
        'duration', v_media -> 0 -> 'duration_ms',
        'thumb_path', v_media -> 0 ->> 'thumbnail_path'
      );
    end if;
  end if;

  if jsonb_typeof(v_meta) <> 'object' or pg_column_size(v_meta) > 4096 then
    raise exception 'invalid_media_meta' using errcode = '22023';
  end if;

  select * into v_conv from public.conversations where id = p_conversation_id;

  if v_conv.kind = 'direct' then
    v_peer := public.tz_direct_peer(p_conversation_id, v_uid);
    if v_peer is null or public.is_blocked(v_uid, v_peer) or not public.safety_can_message(v_uid, v_peer) then
      raise exception 'messaging_not_allowed' using errcode = '42501';
    end if;
  else
    -- Grup: engelli bir Ã¼yeyle aynÄ± odada yazÄ±ÅŸma engellenir.
    if exists (
      select 1
      from public.conversation_members m
      where m.conversation_id = p_conversation_id
        and m.left_at is null
        and m.user_id <> v_uid
        and public.is_blocked(v_uid, m.user_id)
    ) then
      raise exception 'blocked' using errcode = '42501';
    end if;
  end if;

  if p_reply_to is not null and not exists (
    select 1 from public.messages m
    where m.id = p_reply_to and m.conversation_id = p_conversation_id
  ) then
    raise exception 'invalid_reply' using errcode = '22023';
  end if;

  perform public.safety_check_rate('message_send', 120, interval '1 minute');

  insert into public.messages (
    conversation_id, sender_id, kind, body, media_path, media_meta, reply_to_id, client_id
  )
  values (
    p_conversation_id, v_uid, v_kind, v_body,
    case when v_kind = 'text' then null else v_first end,
    case when v_kind = 'text' then '{}'::jsonb else v_meta end,
    p_reply_to, p_client_id
  )
  returning id into v_id;

  if v_kind <> 'text' and jsonb_array_length(v_media) > 0 then
    for v_item in select value from jsonb_array_elements(v_media)
    loop
      insert into public.message_media (
        message_id, media_type, storage_path, thumbnail_path, width, height, duration_ms, sort_order
      )
      values (
        v_id,
        case when v_item->>'media_type' in ('image', 'video', 'audio', 'file')
          then v_item->>'media_type' else 'file' end,
        v_item->>'storage_path',
        nullif(v_item->>'thumbnail_path', ''),
        nullif(v_item->>'width', '')::integer,
        nullif(v_item->>'height', '')::integer,
        nullif(v_item->>'duration_ms', '')::integer,
        v_i
      );
      v_i := v_i + 1;
    end loop;
  end if;

  v_preview := case v_kind
    when 'text' then left(coalesce(v_body, ''), 140)
    when 'image' then 'FotoÄŸraf'
    when 'video' then 'Video'
    when 'audio' then 'Sesli mesaj'
    else 'Dosya'
  end;

  update public.conversations
     set last_message_at = now(),
         last_message_preview = v_preview,
         last_message_sender_id = v_uid,
         updated_at = now()
   where id = p_conversation_id;

  insert into public.message_receipts (message_id, user_id, delivered_at, read_at)
  values (v_id, v_uid, now(), now())
  on conflict do nothing;

  select p.username || ' mesaj gÃ¶nderdi' into v_sender
  from public.profiles p where p.id = v_uid;

  for v_member in
    select m.user_id
    from public.conversation_members m
    where m.conversation_id = p_conversation_id
      and m.user_id <> v_uid
      and m.left_at is null
  loop
    perform public.tz_notify(
      v_member.user_id, v_uid, 'message',
      coalesce(v_sender, 'Yeni mesaj'), v_preview,
      'conversation', p_conversation_id::text, '/chat/' || p_conversation_id::text
    );
  end loop;

  return public.tz_message_json(v_id, v_uid);
end;
$function$;


-- 8f. Sesli/görüntülü arama başlatma
CREATE OR REPLACE FUNCTION public.call_start(p_conversation_id uuid, p_kind text DEFAULT 'audio'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_kind   text := coalesce(nullif(trim(p_kind), ''), 'audio');
  v_conv   public.conversations%rowtype;
  v_peer   uuid;
  v_room   text;
  v_id     uuid;
  v_name   text;
begin
  perform public.tz_require_supporter(v_uid);
  if v_kind not in ('audio', 'video') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  select * into v_conv from public.conversations where id = p_conversation_id;
  if v_conv.kind <> 'direct' then
    raise exception 'group_calls_unsupported' using errcode = '22023';
  end if;

  v_peer := public.tz_direct_peer(p_conversation_id, v_uid);
  if v_peer is null then
    raise exception 'callee_missing' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, v_peer) or not public.safety_can_call(v_uid, v_peer) then
    raise exception 'calling_not_allowed' using errcode = '42501';
  end if;

  -- YalnÄ±zca aramalarÄ± engelleme: karÅŸÄ± taraf beni arayamaz.
  if exists (
    select 1 from public.call_blocks b
    where b.blocker_id = v_peer and b.blocked_id = v_uid
  ) then
    raise exception 'calling_not_allowed' using errcode = '42501';
  end if;

  perform public.safety_check_rate('call_start', 20, interval '1 hour');
  perform public.tz_sweep_stale_calls();

  -- Ayni arama tekrar tetiklenirse eski halkayi kapat.
  update public.call_sessions c
     set status = 'missed', ended_at = now()
   where c.caller_id = v_uid and c.callee_id = v_peer and c.status = 'ringing';

  v_room := 'tz_' || replace(gen_random_uuid()::text, '-', '');

  insert into public.call_sessions (
    conversation_id, caller_id, callee_id, kind, room_name, caller_heartbeat_at
  )
  values (p_conversation_id, v_uid, v_peer, v_kind, v_room, now())
  returning id into v_id;

  select trim(concat_ws(' ', p.first_name, p.last_name)) into v_name
  from public.profiles p where p.id = v_uid;

  perform public.tz_notify(
    v_peer, v_uid, 'message',
    coalesce(v_name, 'Bir kullanÄ±cÄ±') || ' seni arÄ±yor',
    case when v_kind = 'video' then 'GÃ¶rÃ¼ntÃ¼lÃ¼ arama' else 'Sesli arama' end,
    'call', v_id::text, '/call/' || v_id::text
  );

  return jsonb_build_object('id', v_id, 'room_name', v_room, 'status', 'ringing');
end;
$function$;


-- 8g. Reels paylaşımı
CREATE OR REPLACE FUNCTION public.reel_create(p_video_path text, p_cover_path text DEFAULT NULL::text, p_caption text DEFAULT NULL::text, p_audio_title text DEFAULT NULL::text, p_duration_ms integer DEFAULT NULL::integer, p_width integer DEFAULT NULL::integer, p_height integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid     uuid := public.tz_require_uid();
  v_caption text := nullif(trim(coalesce(p_caption, '')), '');
  v_audio   text := nullif(trim(coalesce(p_audio_title, '')), '');
  v_cover   text := nullif(trim(coalesce(p_cover_path, '')), '');
  v_reel_id uuid;
begin
  perform public.tz_require_supporter(v_uid);
  perform public.tz_validate_media_path(p_video_path, v_uid);
  if v_cover is not null then
    perform public.tz_validate_media_path(v_cover, v_uid);
  end if;

  if v_caption is not null and char_length(v_caption) > 2200 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;

  if v_audio is not null and char_length(v_audio) > 120 then
    raise exception 'invalid_audio' using errcode = '22023';
  end if;

  -- SÃ¼re sÄ±nÄ±rÄ± yok: yalnÄ±zca anlamsÄ±z negatif deÄŸerler reddedilir.
  if p_duration_ms is not null and p_duration_ms < 0 then
    raise exception 'invalid_media_meta' using errcode = '22023';
  end if;

  perform public.safety_check_rate('reel_create', 20, interval '1 day');

  insert into public.reels (
    author_id, video_path, cover_path, caption, audio_title,
    duration_ms, width, height, status
  )
  values (
    v_uid, p_video_path, v_cover, v_caption, v_audio,
    p_duration_ms, p_width, p_height, 'ready'
  )
  returning id into v_reel_id;

  return public.tz_reel_json(v_reel_id, v_uid);
end;
$function$;


-- 8h. Hikâye paylaşımı
CREATE OR REPLACE FUNCTION public.story_create(p_media_path text, p_media_type text, p_caption text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid   uuid := public.tz_require_uid();
  v_type  text := coalesce(nullif(trim(p_media_type), ''), 'image');
  v_cap   text := nullif(trim(coalesce(p_caption, '')), '');
  v_id    uuid;
  v_count integer;
begin
  perform public.tz_require_supporter(v_uid);
  if v_type not in ('image', 'video') then
    raise exception 'invalid_media_type' using errcode = '22023';
  end if;

  if v_cap is not null and char_length(v_cap) > 200 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;

  perform public.tz_validate_media_path(p_media_path, v_uid);
  perform public.safety_check_rate('story_create', 30, interval '1 day');

  select count(*) into v_count
  from public.stories s
  where s.author_id = v_uid and s.expires_at > now() and s.moderation_status = 'visible';

  if v_count >= 20 then
    raise exception 'story_limit' using errcode = '22023';
  end if;

  insert into public.stories (author_id, media_path, media_type, caption)
  values (v_uid, p_media_path, v_type, v_cap)
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$function$;


-- ---------------------------------------------------------------------------
-- 9. Yorum sıralaması: Destekçiler önce (varsayılan), kronoloji korunur.
--    p_sort: 'supporters' (varsayılan) | 'newest'
-- ---------------------------------------------------------------------------

drop function if exists public.comment_list(text, uuid, integer, integer);

create or replace function public.comment_list(
  p_content_type text,
  p_content_id   uuid,
  p_limit        integer default 20,
  p_offset       integer default 0,
  p_sort         text default 'supporters'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_type   text := coalesce(nullif(trim(p_content_type), ''), 'post');
  v_limit  integer := least(greatest(coalesce(p_limit, 20), 1), 60);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_sort   text := coalesce(nullif(trim(p_sort), ''), 'supporters');
  v_items  jsonb;
  v_more   boolean := false;
begin
  if v_sort not in ('supporters', 'newest') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  if v_type = 'match' then
    return public.sports_comment_list(p_content_id, v_uid, p_limit, v_offset);
  end if;

  if v_type = 'post' then
    if not public.can_view_post(p_content_id) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;

    select coalesce(jsonb_agg(
      public.tz_comment_with_replies('post', x.id, v_uid, 3)
      order by x.ord, x.created_at desc
    ), '[]'::jsonb)
    into v_items
    from (
      select c.id, c.created_at,
             case when v_sort = 'supporters' and public.tz_is_supporter(c.author_id)
                  then 0 else 1 end as ord
      from public.post_comments c
      where c.post_id = p_content_id
        and c.parent_id is null
        and c.moderation_status = 'visible'
        and not public.is_blocked(v_uid, c.author_id)
      order by ord, c.created_at desc
      limit v_limit + 1 offset v_offset
    ) x;

    v_more := jsonb_array_length(v_items) > v_limit;
    if v_more then
      select coalesce(jsonb_agg(value order by ord), '[]'::jsonb)
        into v_items
      from (
        select value, ord
        from jsonb_array_elements(v_items) with ordinality as t(value, ord)
        order by ord
        limit v_limit
      ) trimmed;
    end if;
  elsif v_type = 'reel' then
    if not public.can_view_reel(p_content_id) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;

    select coalesce(jsonb_agg(
      public.tz_comment_with_replies('reel', x.id, v_uid, 3)
      order by x.ord, x.created_at desc
    ), '[]'::jsonb)
    into v_items
    from (
      select c.id, c.created_at,
             case when v_sort = 'supporters' and public.tz_is_supporter(c.author_id)
                  then 0 else 1 end as ord
      from public.reel_comments c
      where c.reel_id = p_content_id
        and c.parent_id is null
        and c.moderation_status = 'visible'
        and not public.is_blocked(v_uid, c.author_id)
      order by ord, c.created_at desc
      limit v_limit + 1 offset v_offset
    ) x;

    v_more := jsonb_array_length(v_items) > v_limit;
    if v_more then
      select coalesce(jsonb_agg(value order by ord), '[]'::jsonb)
        into v_items
      from (
        select value, ord
        from jsonb_array_elements(v_items) with ordinality as t(value, ord)
        order by ord
        limit v_limit
      ) trimmed;
    end if;
  else
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb), 'has_more', v_more);
end;
$$;
-- ---------------------------------------------------------------------------
-- 10. Rozet bayrağı: sosyal alanların JSON çıktısına is_supporter eklenir
-- ---------------------------------------------------------------------------

-- 10a. Yorum JSON'u (post + reel)
CREATE OR REPLACE FUNCTION public.tz_comment_json(p_content_type text, p_comment_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  if p_content_type = 'match' then
    return public.sports_comment_json(p_comment_id, p_me);
  end if;

  if p_content_type = 'post' then
    select jsonb_build_object(
      'id', c.id,
      'content_type', 'post',
      'content_id', c.post_id,
      'parent_id', c.parent_id,
      'body', c.body,
      'created_at', c.created_at,
      'updated_at', c.updated_at,
      'edited_at', c.edited_at,
      'like_count', c.like_count,
      'liked', exists (
        select 1 from public.comment_likes l
        where l.comment_id = c.id and l.content_type = 'post' and l.user_id = p_me
      ),
      'reply_count', (
        select count(*) from public.post_comments r
        where r.parent_id = c.id and r.moderation_status = 'visible'
      ),
      'is_mine', c.author_id = p_me,
      'can_edit', c.author_id = p_me,
      'can_delete', c.author_id = p_me or p.author_id = p_me or public.is_admin(),
      'moderation_status', c.moderation_status,
      'author_id', pr.id,
      'author_username', pr.username,
      'author_first_name', pr.first_name,
      'author_last_name', pr.last_name,
      'author_avatar_path', pr.avatar_path,
      'author_is_verified', pr.is_verified,
      'author_is_supporter', public.tz_is_supporter(pr.id),
      'media', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'media_type', m.media_type,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'sort_order', m.sort_order
          ) order by m.sort_order
        )
        from public.comment_media m
        where m.content_type = 'post' and m.comment_id = c.id
      ), '[]'::jsonb)
    )
    into v
    from public.post_comments c
      join public.profiles pr on pr.id = c.author_id
      join public.posts p on p.id = c.post_id
    where c.id = p_comment_id;

    return v;
  end if;

  if p_content_type = 'reel' then
    select jsonb_build_object(
      'id', c.id,
      'content_type', 'reel',
      'content_id', c.reel_id,
      'parent_id', c.parent_id,
      'body', c.body,
      'created_at', c.created_at,
      'updated_at', c.updated_at,
      'edited_at', c.edited_at,
      'like_count', c.like_count,
      'liked', exists (
        select 1 from public.comment_likes l
        where l.comment_id = c.id and l.content_type = 'reel' and l.user_id = p_me
      ),
      'reply_count', (
        select count(*) from public.reel_comments r
        where r.parent_id = c.id and r.moderation_status = 'visible'
      ),
      'is_mine', c.author_id = p_me,
      'can_edit', c.author_id = p_me,
      'can_delete', c.author_id = p_me or r.author_id = p_me or public.is_admin(),
      'moderation_status', c.moderation_status,
      'author_id', pr.id,
      'author_username', pr.username,
      'author_first_name', pr.first_name,
      'author_last_name', pr.last_name,
      'author_avatar_path', pr.avatar_path,
      'author_is_verified', pr.is_verified,
      'author_is_supporter', public.tz_is_supporter(pr.id),
      'media', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'media_type', m.media_type,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'sort_order', m.sort_order
          ) order by m.sort_order
        )
        from public.comment_media m
        where m.content_type = 'reel' and m.comment_id = c.id
      ), '[]'::jsonb)
    )
    into v
    from public.reel_comments c
      join public.profiles pr on pr.id = c.author_id
      join public.reels r on r.id = c.reel_id
    where c.id = p_comment_id;
  end if;

  return v;
end;
$function$;


-- 10b. Gönderi JSON'u
CREATE OR REPLACE FUNCTION public.tz_post_json(p_post_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(p.author_id),
    'author_is_child_protected', public.safety_is_child_protected(p.author_id),
    'body', p.body,
    'visibility', p.visibility,
    'city', p.city,
    'moderation_status', p.moderation_status,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'save_count', p.save_count,
    'share_count', p.share_count,
    'view_count', coalesce(c.unique_views, 0),
    'view_legacy_count', coalesce(c.legacy_views, 0),
    'is_edited', p.is_edited,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'liked', exists (
      select 1 from public.post_likes l where l.post_id = p.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.post_saves s where s.post_id = p.id and s.user_id = p_me
    ),
    'is_mine', p.author_id = p_me,
    'news', public.ai_news_post_meta(p.id),
    'source', public.news_source_post_meta(p.id),
    'live_news', public.tz_live_news_brief(p.id, p_me),
    'media', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'media_type', m.media_type,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'display_fit', m.display_fit
          )
          order by m.sort_order, m.created_at
        )
        from public.post_media m
        where m.post_id = p.id
      ),
      '[]'::jsonb
    )
  )
  from public.posts p
    join public.profiles pr on pr.id = p.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = p.id
  where p.id = p_post_id;
$function$;


-- 10c. Reels JSON + reels yorumu
CREATE OR REPLACE FUNCTION public.tz_reel_json(p_reel_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', r.id,
    'author_id', r.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(r.author_id),
    'video_path', r.video_path,
    'cover_path', r.cover_path,
    'storage_bucket', r.storage_bucket,
    'live_news_id', r.live_news_id,
    'live_news', public.tz_live_news_brief(r.live_news_id, p_me),
    'caption', r.caption,
    'audio_title', r.audio_title,
    'duration_ms', r.duration_ms,
    'width', r.width,
    'height', r.height,
    'like_count', r.like_count,
    'comment_count', r.comment_count,
    'save_count', r.save_count,
    'share_count', r.share_count,
    'view_count', coalesce(c.unique_views, r.view_count),
    'status', r.status,
    'is_edited', r.is_edited,
    'created_at', r.created_at,
    'liked', exists (
      select 1 from public.reel_likes l where l.reel_id = r.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.reel_saves s where s.reel_id = r.id and s.user_id = p_me
    ),
    'is_mine', r.author_id = p_me,
    'following_author', public.is_following(r.author_id)
  )
  from public.reels r
    join public.profiles pr on pr.id = r.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = r.live_news_id
  where r.id = p_reel_id;
$function$;


CREATE OR REPLACE FUNCTION public.tz_reel_comment_json(p_comment_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', c.id,
    'reel_id', c.reel_id,
    'author_id', c.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(c.author_id),
    'body', c.body,
    'created_at', c.created_at,
    'is_mine', c.author_id = p_me,
    'can_delete', c.author_id = p_me
      or exists (
        select 1 from public.reels r where r.id = c.reel_id and r.author_id = p_me
      )
      or public.is_admin()
  )
  from public.reel_comments c
    join public.profiles pr on pr.id = c.author_id
  where c.id = p_comment_id;
$function$;


-- 10d. Mesajlaşma: konuşma listesi + üye listesi + mesaj göndereni
CREATE OR REPLACE FUNCTION public.chat_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$

declare

  v_uid uuid := public.tz_require_uid();

begin

  return jsonb_build_object(

    'items', coalesce(

      (

        select jsonb_agg(item order by pinned_at desc nulls last, sort_at desc nulls last)

        from (

          select

            jsonb_build_object(

              'id', c.id,

              'kind', c.kind,

              'title', case

                when c.kind = 'group' then c.title

                else coalesce(

                  nullif(trim(concat_ws(' ', peer.first_name, peer.last_name)), ''),

                  peer.username,

                  'Trabzone Ãœyesi'

                )

              end,

              'avatar_path', case

                when c.kind = 'group' then c.avatar_path

                else peer.avatar_path

              end,

              'peer_id', peer.id,

              'peer_username', peer.username,

              'peer_verified', coalesce(peer.is_verified, false),
              'peer_is_supporter', public.tz_is_supporter(peer.id),

              'last_message_at', c.last_message_at,

              'last_message_preview', c.last_message_preview,

              'last_message_sender_id', c.last_message_sender_id,

              'is_muted', coalesce(mine.is_muted, false),

              'is_pinned', mine.pinned_at is not null,

              'unread_count', (

                select count(*)

                from public.messages msg

                where msg.conversation_id = c.id

                  and msg.sender_id <> v_uid

                  and msg.deleted_at is null

                  and msg.created_at > coalesce(mine.last_read_at, mine.joined_at)

              )

            ) as item,

            mine.pinned_at,

            coalesce(c.last_message_at, c.created_at) as sort_at

          from public.conversations c

            join public.conversation_members mine

              on mine.conversation_id = c.id

             and mine.user_id = v_uid

             and mine.left_at is null

            left join lateral (

              select p.id, p.username, p.first_name, p.last_name, p.avatar_path, p.is_verified

              from public.conversation_members om

                join public.profiles p on p.id = om.user_id

              where om.conversation_id = c.id

                and om.user_id <> v_uid

                and om.left_at is null

              limit 1

            ) peer on true

          where c.kind = 'group'

             or (

               peer.id is not null

               and not public.is_blocked(v_uid, peer.id)

             )

        ) rows

      ),

      '[]'::jsonb

    )

  );

end;

$function$;


CREATE OR REPLACE FUNCTION public.chat_members(p_conversation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.tz_require_uid();
begin
  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'is_verified', p.is_verified,
            'is_supporter', public.tz_is_supporter(p.id),
            'role', m.role,
            'joined_at', m.joined_at
          )
          order by m.role desc, m.joined_at asc
        )
        from public.conversation_members m
          join public.profiles p on p.id = m.user_id
        where m.conversation_id = p_conversation_id
          and m.left_at is null
          and (
            (select c.kind from public.conversations c where c.id = p_conversation_id) = 'direct'
            or not public.is_blocked(v_uid, m.user_id)
          )
      ),
      '[]'::jsonb
    )
  );
end;
$function$;


-- Mesaj JSON'una gönderen rozeti
CREATE OR REPLACE FUNCTION public.tz_message_json(p_message_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$

  select jsonb_build_object(

    'id', m.id,

    'conversation_id', m.conversation_id,

    'sender_id', m.sender_id,

    'sender_username', p.username,

    'sender_first_name', p.first_name,

    'sender_last_name', p.last_name,

    'sender_avatar_path', p.avatar_path,
    'sender_is_supporter', public.tz_is_supporter(m.sender_id),

    'kind', case when m.deleted_at is null then m.kind else 'text' end,

    'body', case when m.deleted_at is null then m.body else null end,

    'media_path', case when m.deleted_at is null then m.media_path else null end,

    'media_meta', case when m.deleted_at is null then m.media_meta else '{}'::jsonb end,

    'media', case when m.deleted_at is null then coalesce((

      select jsonb_agg(jsonb_build_object(

        'id', mm.id,

        'media_type', mm.media_type,

        'storage_path', mm.storage_path,

        'thumbnail_path', mm.thumbnail_path,

        'width', mm.width,

        'height', mm.height,

        'duration_ms', mm.duration_ms,

        'sort_order', mm.sort_order

      ) order by mm.sort_order)

      from public.message_media mm

      where mm.message_id = m.id

    ), '[]'::jsonb) else '[]'::jsonb end,

    'reply_to_id', m.reply_to_id,

    'reply_preview', case when r.id is null then null else jsonb_build_object(

      'id', r.id,

      'body', case when r.deleted_at is null then r.body else null end,

      'kind', r.kind,

      'sender_username', rp.username,

      'sender_first_name', rp.first_name,

      'deleted_at', r.deleted_at,

      'has_media', (

        r.media_path is not null

        or exists (select 1 from public.message_media mm where mm.message_id = r.id)

      )

    ) end,

    'edited_at', m.edited_at,

    'deleted_at', m.deleted_at,

    'created_at', m.created_at,

    'client_id', m.client_id,

    'is_mine', m.sender_id = p_me,

    'delivery_status', case

      when m.sender_id <> p_me then 'read'

      when (select count(*)

            from public.conversation_members cm

            where cm.conversation_id = m.conversation_id

              and cm.user_id <> m.sender_id

              and cm.left_at is null) = 0 then 'sent'

      when (select count(*)

            from public.message_receipts mr

            where mr.message_id = m.id

              and mr.user_id <> m.sender_id

              and mr.read_at is not null)

           >= (select count(*)

               from public.conversation_members cm

               where cm.conversation_id = m.conversation_id

                 and cm.user_id <> m.sender_id

                 and cm.left_at is null) then 'read'

      when (select count(*)

            from public.message_receipts mr

            where mr.message_id = m.id

              and mr.user_id <> m.sender_id

              and mr.delivered_at is not null)

           >= (select count(*)

               from public.conversation_members cm

               where cm.conversation_id = m.conversation_id

                 and cm.user_id <> m.sender_id

                 and cm.left_at is null) then 'delivered'

      else 'sent'

    end

  )

  from public.messages m

    join public.profiles p on p.id = m.sender_id

    left join public.messages r on r.id = m.reply_to_id

    left join public.profiles rp on rp.id = r.sender_id

  where m.id = p_message_id;

$function$;


-- 10e. Kişi keşfi / arama sonuçları
CREATE OR REPLACE FUNCTION public.people_discover(p_query text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_sort text DEFAULT 'popular'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_query  text := nullif(trim(coalesce(p_query, '')), '');
  v_city   text := nullif(trim(coalesce(p_city, '')), '');
  v_sort   text := coalesce(nullif(trim(p_sort), ''), 'popular');
  v_limit  integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_sort not in ('popular', 'new', 'city') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', x.id,
            'username', x.username,
            'first_name', x.first_name,
            'last_name', x.last_name,
            'bio', x.bio,
            'city', x.city_visible,
            'avatar_path', x.avatar_path,
            'is_verified', x.is_verified,
            'is_supporter', x.is_supporter,
            'followers_count', x.followers_count,
            'created_at', x.created_at,
            'is_following', x.is_following,
            'profile_visibility', x.visibility
          )
          order by x.rn
        )
        from (
          select ranked.*
          from (
            select
              p.id,
              p.username,
              p.first_name,
              p.last_name,
              p.bio,
              p.avatar_path,
              p.is_verified,
              public.tz_is_supporter(p.id) as is_supporter,
              p.followers_count,
              p.created_at,
              case when coalesce(s.show_city, true) then p.city else null end as city_visible,
              coalesce(s.profile_visibility, 'public') as visibility,
              exists (
                select 1 from public.user_follows f
                where f.follower_id = v_uid and f.following_id = p.id
              ) as is_following,
              row_number() over (
                order by
                  case when v_sort = 'new' then p.created_at end desc,
                  case when v_sort = 'city' then
                    case when p.city is not null and v_city is not null
                              and lower(p.city) = lower(v_city) then 0 else 1 end
                  end asc,
                  p.followers_count desc,
                  p.username asc
              ) as rn
            from public.profiles p
              left join public.profile_settings s on s.user_id = p.id
            where p.id <> v_uid
              and p.account_status = 'active'
              and p.onboarding_completed
              and coalesce(s.discoverable, true)
              and not public.is_blocked(v_uid, p.id)
              and (v_query is null
                   or p.username ilike '%' || v_query || '%'
                   or p.first_name ilike '%' || v_query || '%'
                   or p.last_name ilike '%' || v_query || '%')
              and (v_city is null or (p.city is not null and lower(p.city) = lower(v_city)))
          ) ranked
          where ranked.rn > v_offset and ranked.rn <= v_offset + v_limit
        ) x
      ),
      '[]'::jsonb
    )
  );
end;
$function$;


-- 10f. Profil görünümü: imza değiştiği için drop + create
--     (dönüş tablosuna is_supporter kolonu eklenir)
drop function if exists public.get_profile_view(text);

CREATE OR REPLACE FUNCTION public.get_profile_view(p_username text)
 RETURNS TABLE(id uuid, username citext, first_name text, last_name text, bio text, city text, district text, website text, avatar_path text, cover_path text, is_verified boolean, is_supporter boolean, followers_count integer, following_count integer, posts_count integer, created_at timestamp with time zone, visibility text, restricted boolean, is_me boolean, i_follow boolean, follows_me boolean, is_friend boolean, friend_request_out uuid, friend_request_in uuid, blocked boolean, blocked_by_me boolean, accepts_friend_requests boolean, news_count integer, is_news_publisher boolean, news_notifications boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me        uuid := auth.uid();
  v_target    public.profiles%rowtype;
  v_settings  public.profile_settings%rowtype;
  v_restricted boolean := false;
  v_blocked   boolean := false;
  v_by_me     boolean := false;
  v_i_follow  boolean := false;
  v_follows_me boolean := false;
  v_friends   boolean := false;
  v_news_count integer := 0;
  v_publisher boolean := false;
  v_notify    boolean := true;
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select p.* into v_target
  from public.profiles p
  where p.username = lower(trim(p_username))
  limit 1;

  if not found then
    return;
  end if;

  v_blocked := public.is_blocked(v_me, v_target.id);
  v_by_me := exists (
    select 1 from public.user_blocks b
    where b.blocker_id = v_me and b.blocked_id = v_target.id
  );

  if v_blocked and not v_by_me then
    return;
  end if;

  select s.* into v_settings
  from public.profile_settings s
  where s.user_id = v_target.id;

  if not found then
    v_settings.profile_visibility := 'public';
    v_settings.show_city := true;
    v_settings.show_district := true;
    v_settings.allow_friend_requests := true;
  end if;

  if v_blocked then
    return query
    select
      v_target.id, v_target.username, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, false, public.tz_is_supporter(v_target.id),
      0, 0, 0, v_target.created_at,
      v_settings.profile_visibility, true, v_target.id = v_me,
      false, false, false, null::uuid, null::uuid, true,
      true, false, 0, false, true;
    return;
  end if;

  v_i_follow := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_me and f.following_id = v_target.id
  );

  v_follows_me := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_target.id and f.following_id = v_me
  );

  v_friends := public.are_friends(v_me, v_target.id);

  v_restricted :=
    v_target.id <> v_me
    and (
      (v_settings.profile_visibility = 'private' and not v_friends)
      or (v_settings.profile_visibility = 'followers' and not v_i_follow and not v_friends)
    );

  v_publisher := lower(v_target.username::text) = 'trabzonehaber'
    or exists (
      select 1 from public.ai_news_settings s
      where s.id
        and coalesce(s.publisher_user_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_target.id
    );

  v_notify := coalesce((
    select np.news from public.notification_preferences np where np.user_id = v_me
  ), true);

  if not v_restricted then
    select count(*)::integer into v_news_count
    from public.posts p
    where p.author_id = v_target.id
      and p.moderation_status = 'visible'
      and (
        exists (
          select 1 from public.ai_news_publications pu
          where pu.post_id = p.id and pu.status = 'published'
        )
        or exists (
          select 1 from public.news_publication_links l
          where l.post_id = p.id and l.status = 'published'
        )
      );
  end if;

  return query
  select
    v_target.id,
    v_target.username,
    v_target.first_name,
    v_target.last_name,
    case when v_restricted then null else v_target.bio end,
    case when v_restricted or not v_settings.show_city then null else v_target.city end,
    case when v_restricted or not v_settings.show_district then null else v_target.district end,
    case when v_restricted then null else v_target.website end,
    v_target.avatar_path,
    case when v_restricted then null else v_target.cover_path end,
    v_target.is_verified,
    public.tz_is_supporter(v_target.id),
    v_target.followers_count,
    v_target.following_count,
    v_target.posts_count,
    v_target.created_at,
    v_settings.profile_visibility,
    v_restricted,
    v_target.id = v_me,
    v_i_follow,
    v_follows_me,
    v_friends,
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_me and r.receiver_id = v_target.id and r.status = 'pending'
      limit 1
    ),
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_target.id and r.receiver_id = v_me and r.status = 'pending'
      limit 1
    ),
    false,
    false,
    v_settings.allow_friend_requests,
    v_news_count,
    v_publisher,
    v_notify;
end;
$function$;


revoke all on function public.get_profile_view(text) from public, anon;
grant execute on function public.get_profile_view(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. profiles tablosu: yeni kolonların istemciye okunabilirliği
--     (profiles_select politikası zaten authenticated okumaya izin veriyor;
--      ek grant gerekmez)
-- ---------------------------------------------------------------------------
