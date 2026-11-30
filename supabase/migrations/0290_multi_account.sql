-- ---------------------------------------------------------------------------
-- 0290 — Çoklu hesap: push hedefi + paylaşılan cihaz token'ı
--
-- Instagram tarzı çoklu hesap yönetimi için iki sunucu değişikliği:
--
--   1. PUSH HEDEFİ: `push_claim` artık her teslimatın `data` yüküne
--      `user_id` (hedef hesap), `notification_type`, `destination_type` ve
--      `destination_id` ekler. Uygulama bildirime dokununca hedef hesabın
--      kayıtlı oturumu varsa otomatik hesaba geçip doğru sayfayı açar;
--      hesap kayıtlı değilse giriş ekranına düşer. Eski anahtarlar
--      (`kind`, `entity_type`, `entity_id`, `route`) geriye dönük uyumluluk
--      için korunur.
--
--   2. PAYLAŞIMLI TOKEN: `push_device_register` aynı Expo push token'ını
--      başka hesaptan SİLMEZ. Çoklu hesapta aynı fiziksel cihaz birden çok
--      hesabın bildirimlerini almalıdır; her hesap kendi `user_devices`
--      satırını ve kendi teslimatlarını üretir. Eski davranış ikinci
--      hesabın kaydında birinci hesabın cihaz satırını siliyor ve o
--      hesabın bekleyen teslimatlarını yetim bırakıyordu.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Claim: bildirim yüküne hedef hesap + yönlendirme alanları
-- ---------------------------------------------------------------------------
create or replace function public.push_claim(p_limit integer default 300)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.push_settings;
  v_limit integer := least(greatest(coalesce(p_limit, 300), 1), 1000);
  v_expired integer;
  v_dead integer;
  v_items jsonb;
begin
  select * into s from public.push_settings where id = 1;

  -- 24 saati geçen, silinen veya kullanıcı tarafından okunmuş bildirimler
  -- artık gönderilmez.
  update public.push_deliveries d
     set status = 'expired', provider_result = jsonb_build_object('reason', 'expired_before_send')
    from public.notifications n
   where n.id = d.notification_id
     and d.status = 'pending'
     and (d.created_at < now() - interval '24 hours'
          or n.deleted_at is not null
          or n.read_at is not null);
  get diagnostics v_expired = row_count;

  -- Kuyruğa girdikten sonra token'ı geçersizleşen ya da bildirimleri kapatılan
  -- cihazlar boşuna sağlayıcıya gönderilmez.
  update public.push_deliveries d
     set status = 'expired',
         provider_result = jsonb_build_object('reason', 'device_no_longer_eligible')
    from public.user_devices ud
   where ud.id = d.device_id
     and d.status = 'pending'
     and (ud.push_token is null
          or ud.invalidated_at is not null
          or not ud.notifications_enabled);
  get diagnostics v_dead = row_count;
  v_expired := v_expired + v_dead;

  -- Çökmüş dispatch'lerin kilitleri düşer (5 dk).
  update public.push_deliveries
     set status = 'pending', claimed_at = null
   where status = 'sending' and claimed_at < now() - interval '5 minutes';

  if not s.enabled then
    return jsonb_build_object('paused', true, 'expired', v_expired, 'items', '[]'::jsonb);
  end if;

  with c as (
    select id
      from public.push_deliveries
     where status = 'pending' and next_attempt_at <= now()
     order by priority, created_at
     limit v_limit
     for update skip locked
  ), u as (
    update public.push_deliveries d
       set status = 'sending', claimed_at = now(), attempts = attempts + 1
      from c
     where d.id = c.id
    returning d.*
  ), badges as (
    -- Uygulama içi sayaçla birebir aynı tanım: sohbet türleri hariç.
    select n.user_id, least(count(*), 999)::integer as unread
      from public.notifications n
     where n.read_at is null
       and n.deleted_at is null
       and n.kind not in ('message', 'market_message', 'accommodation_message')
       and n.user_id in (select user_id from u)
     group by n.user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'delivery_id', u.id,
           'token', ud.push_token,
           'platform', ud.platform,
           'title', n.title,
           'body', n.body,
           'route', n.route,
           'kind', n.kind,
           'priority', u.priority,
           'sound', coalesce(p.sound_enabled, true),
           'badge', coalesce(b.unread, 0),
           'data', jsonb_build_object(
             'type', 'notification',
             -- Çoklu hesap: hedef hesap + bildirim kimliği + yönlendirme.
             'user_id', u.user_id,
             'target_user_id', u.user_id,
             'notification_id', n.id,
             'kind', n.kind,
             'notification_type', n.kind,
             'entity_type', n.entity_type,
             'entity_id', n.entity_id,
             'destination_type', n.entity_type,
             'destination_id', n.entity_id,
             'campaign_id', n.campaign_id,
             'route', n.route)
         )), '[]'::jsonb)
    into v_items
    from u
    join public.notifications n on n.id = u.notification_id
    join public.user_devices ud on ud.id = u.device_id
    left join public.notification_preferences p on p.user_id = u.user_id
    left join badges b on b.user_id = u.user_id;

  return jsonb_build_object('paused', false, 'expired', v_expired, 'items', v_items);
end;
$$;

revoke all on function public.push_claim(integer) from public, anon, authenticated;
grant execute on function public.push_claim(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Cihaz kaydı: token artık hesaplar arasında paylaşılır
-- ---------------------------------------------------------------------------
create or replace function public.push_device_register(
  p_token text,
  p_platform text,
  p_device_id text default null,
  p_app_version text default null,
  p_os_version text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_token text := trim(coalesce(p_token, ''));
  v_platform text := lower(trim(coalesce(p_platform, '')));
  v_device text := left(nullif(trim(coalesce(p_device_id, '')), ''), 120);
  v_id uuid;
begin
  if v_platform not in ('ios', 'android') then
    raise exception 'invalid_platform' using errcode = '22023';
  end if;
  if v_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$' then
    raise exception 'invalid_push_token' using errcode = '22023';
  end if;
  perform public.earthquake_rate_check('push_device_register', 20, 3600);

  -- NOT: Aynı token başka bir hesapta kayıtlıysa artık SİLİNMEZ. Çoklu
  -- hesapta aynı cihaz birden çok hesabın bildirimlerini almalıdır; her
  -- hesap kendi user_devices satırı ve teslimatları üzerinden çalışır.
  -- (user_devices üzerinde push_token tekilliği yoktur; unique kısıt
  -- (user_id, push_token) çiftine uygulanır.)

  -- Aynı kurulum yeni token aldıysa eski token artık ölüdür: sağlayıcıya
  -- boşuna gönderilmesin. (FCM/APNs token yenilemesi bu yolla temizlenir.)
  -- Bu temizlik yalnızca KAYIT OLUNAN hesabın satırlarına uygulanır.
  if v_device is not null then
    update public.user_devices
       set push_token = null,
           invalidated_at = now(),
           invalid_reason = 'replaced',
           updated_at = now()
     where user_id = v_uid
       and device_id = v_device
       and push_token is not null
       and push_token <> v_token;
  end if;

  insert into public.user_devices
    (user_id, platform, push_token, provider, device_id, app_version, os_version, notifications_enabled,
     invalidated_at, invalid_reason, last_error, last_seen_at, updated_at)
  values
    (v_uid, v_platform, v_token, 'expo', v_device, left(p_app_version, 40), left(p_os_version, 40), true,
     null, null, null, now(), now())
  on conflict (user_id, push_token) do update
    set platform = excluded.platform,
        device_id = coalesce(excluded.device_id, public.user_devices.device_id),
        app_version = coalesce(excluded.app_version, public.user_devices.app_version),
        os_version = coalesce(excluded.os_version, public.user_devices.os_version),
        notifications_enabled = true,
        invalidated_at = null,
        invalid_reason = null,
        last_error = null,
        last_seen_at = now(),
        updated_at = now()
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'registered', true);
end;
$$;

revoke all on function public.push_device_register(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.push_device_register(text, text, text, text, text) to authenticated, service_role;
