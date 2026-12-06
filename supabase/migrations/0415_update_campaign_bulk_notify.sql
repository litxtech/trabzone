-- 0415 — Güncelleme kampanyası: güncellemeyen hesaplara toplu bildirim
--
-- Kampanya kartı bir kez kapatıldığında kullanıcıyı tekrar rahatsız etmez
-- (dismiss kalıcı, postpone süreli). Bu migration admin'in istediği anda
-- yalnızca hedef sürüme geçmemiş hesaplara toplu bildirim gönderebilmesini
-- sağlar: admin_notify_outdated_users, user_devices.app_version üzerinden
-- eski sürümde kalan hesapları bulur, notifications tablosuna yazar;
-- notifications_push_enqueue trigger'ı cihaz başına push_deliveries
-- üretip mevcut push hattıyla gönderir.
--
-- "Güncellememiş" tanımı: hesabın kampanya platformundaki aktif
-- cihazlarının HİÇBİRİ hedef sürümde değil (yeni sürümlü tek cihazı bile
-- varsa hesap güncellenmiş sayılır, bildirim gönderilmez).

set search_path = public;

-- ---------------------------------------------------------------------------
-- 1. Semver karşılaştırma (istemci tarafındaki compareVersions ile aynı kurallar)
--    'v1.2.0-beta' → 1.2.0; eksik bölüm 0; sayısal olmayan parça 0.
-- ---------------------------------------------------------------------------
create or replace function public.tz_version_cmp(a text, b text)
returns integer
language plpgsql
immutable
set search_path = public
as $$
declare
  v_clean_a text := split_part(regexp_replace(coalesce(a, ''), '^v', '', 'i'), '-', 1);
  v_clean_b text := split_part(regexp_replace(coalesce(b, ''), '^v', '', 'i'), '-', 1);
  v_pa      text[] := string_to_array(v_clean_a, '.');
  v_pb      text[] := string_to_array(v_clean_b, '.');
  v_len     integer := greatest(
                         coalesce(array_length(v_pa, 1), 0),
                         coalesce(array_length(v_pb, 1), 0));
  v_i       integer;
  v_na      integer;
  v_nb      integer;
begin
  for v_i in 1..v_len loop
    v_na := coalesce(
              nullif(regexp_replace(coalesce(v_pa[v_i], '0'), '[^0-9].*$', ''), '')::integer,
              0);
    v_nb := coalesce(
              nullif(regexp_replace(coalesce(v_pb[v_i], '0'), '[^0-9].*$', ''), '')::integer,
              0);
    if v_na > v_nb then return 1; end if;
    if v_na < v_nb then return -1; end if;
  end loop;
  return 0;
end;
$$;

revoke all on function public.tz_version_cmp(text, text) from public, anon;
grant execute on function public.tz_version_cmp(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Kampanyada toplu bildirim sayaçları
-- ---------------------------------------------------------------------------
alter table public.update_campaigns
  add column if not exists bulk_notified_at timestamptz,
  add column if not exists bulk_notified_count integer not null default 0;

-- ---------------------------------------------------------------------------
-- 3. Güncellemeyen hesaplara toplu bildirim
--    Sonuç: { notified, campaign_id, target_version, platform }
-- ---------------------------------------------------------------------------
create or replace function public.admin_notify_outdated_users(
  p_campaign_id uuid,
  p_title text default null,
  p_body text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_campaign  public.update_campaigns;
  v_platform  text;
  v_title     text;
  v_body      text;
  v_notified  integer := 0;
begin
  perform public.tz_admin_require('settings.manage');
  perform public.earthquake_rate_check('update_bulk_notify', 10, 3600);

  select * into v_campaign from public.update_campaigns where id = p_campaign_id;
  if not found then
    raise exception 'campaign_not_found' using errcode = '22023';
  end if;
  if v_campaign.status not in ('published', 'paused') then
    raise exception 'campaign_not_active' using errcode = '22023';
  end if;

  v_platform := coalesce(nullif(v_campaign.platform, ''), 'all');
  v_title := coalesce(
    nullif(trim(p_title), ''),
    v_campaign.title,
    'Yeni sürüm yayında');
  -- Bildirim gövdesi kısa tutulur: açıklama 160 karakterde kesilir.
  v_body := left(
    coalesce(
      nullif(trim(p_body), ''),
      v_campaign.description,
      format('v%s sürümü yayında. Yenilikler için uygulamayı güncelleyin.', v_campaign.target_version)),
    160);

  -- Hedef: kampanya platformunda aktif cihazı olan ve o platformdaki hiçbir
  -- cihazı hedef sürüme ulaşmamış hesaplar. app_version NULL olan eski
  -- kayıtlar sürüm bilinmediği için "güncellememiş" kabul edilir.
  with per_user as (
    select d.user_id,
           bool_or(
             d.app_version is not null
             and public.tz_version_cmp(d.app_version, v_campaign.target_version) >= 0
           ) as has_updated
      from public.user_devices d
     where d.invalidated_at is null
       and (v_platform = 'all' or d.platform = v_platform)
     group by d.user_id
  )
  insert into public.notifications (user_id, kind, title, body, entity_type, entity_id, route)
  select u.user_id, 'system', v_title, v_body, 'update_campaign', v_campaign.id::text, '/'
    from per_user u
   where not u.has_updated;

  get diagnostics v_notified = row_count;

  update public.update_campaigns
     set bulk_notified_at = now(),
         bulk_notified_count = bulk_notified_count + v_notified,
         updated_at = now()
   where id = v_campaign.id;

  return jsonb_build_object(
    'notified', v_notified,
    'campaign_id', v_campaign.id,
    'target_version', v_campaign.target_version,
    'platform', v_platform);
end;
$$;

revoke all on function public.admin_notify_outdated_users(uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_notify_outdated_users(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Admin listesi: toplu bildirim sayaçları + canlı eski-sürüm sayısı
-- ---------------------------------------------------------------------------
create or replace function public.admin_get_update_campaigns()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  perform public.tz_admin_require('settings.view');

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'title', c.title,
        'description', c.description,
        'image_url', c.image_url,
        'target_version', c.target_version,
        'min_version', c.min_version,
        'platform', c.platform,
        'user_segment', c.user_segment,
        'is_forced', c.is_forced,
        'status', c.status,
        'action_label', c.action_label,
        'postpone_hours', c.postpone_hours,
        'ios_url', c.ios_url,
        'android_url', c.android_url,
        'starts_at', c.starts_at,
        'ends_at', c.ends_at,
        'created_at', c.created_at,
        'bulk_notified_at', c.bulk_notified_at,
        'bulk_notified_count', c.bulk_notified_count,
        'outdated_count', (
          select count(*)
            from (
              select d.user_id
                from public.user_devices d
               where d.invalidated_at is null
                 and (c.platform = 'all' or c.platform is null or d.platform = c.platform)
               group by d.user_id
              having not bool_or(
                       d.app_version is not null
                       and public.tz_version_cmp(d.app_version, c.target_version) >= 0)
            ) outdated
        ),
        'dismissed_count', (
          select count(*) from public.update_campaign_interactions i
           where i.campaign_id = c.id and i.dismissed = true
        ),
        'postponed_count', (
          select count(*) from public.update_campaign_interactions i
           where i.campaign_id = c.id and i.postponed_until is not null
        )
      ) order by c.created_at desc
    ),
    '[]'::jsonb
  ) into v_result
  from public.update_campaigns c;

  return v_result;
end;
$$;

revoke all on function public.admin_get_update_campaigns() from public;
grant execute on function public.admin_get_update_campaigns() to authenticated, service_role;
