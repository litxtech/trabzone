-- ---------------------------------------------------------------------------
-- 0241 — Yeni kayıt bildirimleri ve günlük kayıt özeti (admin)
--
-- İki olay yönetici hesaplarına (admin + super_admin) hem uygulama içi
-- bildirim hem push olarak gider:
--
--   1. Yeni hesap açıldığı anda: kişinin adı ve e-postası.
--   2. Her gün 23:59'da (Europe/Istanbul): günün toplam kayıt sayısı.
--
-- Notlar:
--   • Bildirimler `notifications` tablosuna yazılır; mevcut
--     `notifications_push_enqueue` trigger'ı cihaz kuyruğunu ve anlık
--     dispatch'i kendisi kurar.
--   • Yönetici bildirimleri sessiz saatlerden ve günlük push üst sınırından
--     muaftır: 23:59 özeti varsayılan sessiz saat (23:00–08:00) içine düşerdi.
--   • Özet bir kez gönderilir; `admin_signup_daily_reports` tablosu
--     idempotency sağlar ve geçmişi tutar.
--   • Özet cron'u UTC çalışır: 20:59 UTC = 23:59 TSİ (Türkiye sabit UTC+3).
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Bildirim türleri
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow', 'like', 'comment', 'message', 'group_invite', 'order',
  'market_message', 'support', 'security', 'system', 'mention',
  'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
  'pharmacy', 'earthquake', 'sports',
  'accommodation_reservation', 'accommodation_message', 'accommodation_review',
  'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
  'admin_new_user', 'admin_daily_signups'
));

-- ---------------------------------------------------------------------------
-- 2. Günlük özet kaydı (idempotency + geçmiş)
-- ---------------------------------------------------------------------------
create table if not exists public.admin_signup_daily_reports (
  report_date  date primary key,
  total        integer not null default 0,
  verified     integer not null default 0,
  recipients   integer not null default 0,
  created_at   timestamptz not null default now()
);

alter table public.admin_signup_daily_reports enable row level security;
revoke all on public.admin_signup_daily_reports from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Yönetici alıcıları
--
-- `is_admin()` auth.uid() üzerinden çalıştığı için trigger/cron bağlamında
-- kullanılamaz; alıcılar rol atamalarından doğrudan çözülür.
-- ---------------------------------------------------------------------------
create or replace function public.notify_admins(
  p_kind        text,
  p_title       text,
  p_body        text,
  p_entity_type text default null,
  p_entity_id   text default null,
  p_route       text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.notifications (user_id, kind, title, body, entity_type, entity_id, route)
  select distinct a.user_id, p_kind, left(p_title, 160), p_body,
         p_entity_type, p_entity_id, p_route
    from public.user_role_assignments a
    join public.profiles p on p.id = a.user_id
   where a.role_key in ('admin', 'super_admin')
     and (a.expires_at is null or a.expires_at > now())
     and p.account_status = 'active';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.notify_admins(text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.notify_admins(text, text, text, text, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. Yeni kayıt → yöneticilere bildirim (isim + e-posta)
--
-- `handle_new_user` kayıttan sonra profili oluşturur; bu trigger ondan ayrı
-- durur ki kayıt akışına dokunmasın. Bildirim yazımı başarısız olsa bile
-- kullanıcı kaydı geri alınmaz.
-- ---------------------------------------------------------------------------
create or replace function public.admin_notify_new_signup()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name  text;
  v_email text := lower(btrim(coalesce(new.email, '')));
  v_title text;
  v_body  text;
begin
  -- Demo/seed hesapları e-postasız oluşturulur; onları bildirme.
  if v_email = '' then
    return new;
  end if;

  v_name := nullif(btrim(concat_ws(' ',
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'first_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'last_name', '')), '')
  )), '');

  -- Google/Apple gibi sağlayıcılar tek "full_name"/"name" alanı gönderebilir.
  if v_name is null then
    v_name := nullif(btrim(coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      ''
    )), '');
  end if;

  if v_name is null then
    v_name := coalesce(nullif(split_part(v_email, '@', 1), ''), 'İsimsiz kullanıcı');
  end if;

  v_title := 'Yeni kayıt: ' || v_name;
  v_body  := 'E-posta: ' || v_email
             || ' · ' || to_char(now() at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI');

  begin
    perform public.notify_admins(
      'admin_new_user',
      v_title,
      v_body,
      'profile',
      new.id::text,
      '/admin/users'
    );
  exception
    when others then
      -- Kayıt akışını asla bozma; bildirim hatası yalnızca loglanır.
      raise warning 'admin yeni kayıt bildirimi gönderilemedi (%): %', new.id, sqlerrm;
  end;

  return new;
end;
$$;

revoke all on function public.admin_notify_new_signup() from public, anon, authenticated;

drop trigger if exists on_auth_user_admin_signup_notify on auth.users;
create trigger on_auth_user_admin_signup_notify
  after insert on auth.users
  for each row execute function public.admin_notify_new_signup();

-- ---------------------------------------------------------------------------
-- 5. Günlük özet: 23:59 TSİ
--
-- p_date verilmezse yerel saat 12:00'den önceyse "dün", sonraysa "bugün"
-- özetlenir. Böylece 23:59 turu kaçarsa gece yarısından sonraki yedek tur
-- yine doğru günü kapatır.
-- ---------------------------------------------------------------------------
create or replace function public.admin_daily_signup_summary(p_date date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now_local timestamp := now() at time zone 'Europe/Istanbul';
  v_day       date := coalesce(
    p_date,
    case when v_now_local::time < time '12:00'
         then v_now_local::date - 1
         else v_now_local::date
    end
  );
  v_total     integer;
  v_verified  integer;
  v_exists    boolean;
  v_recipients integer;
  v_title     text;
  v_body      text;
begin
  select exists (
    select 1 from public.admin_signup_daily_reports r where r.report_date = v_day
  ) into v_exists;

  -- Aynı gün için ikinci kez gönderilmez (cron yedeği veya elle çağrı).
  if v_exists then
    return jsonb_build_object('ok', false, 'reason', 'already_sent', 'date', v_day);
  end if;

  select count(*)::integer,
         (count(*) filter (where p.is_verified))::integer
    into v_total, v_verified
    from public.profiles p
   where p.is_demo = false
     and p.account_status <> 'deleted'
     and (p.created_at at time zone 'Europe/Istanbul')::date = v_day;

  insert into public.admin_signup_daily_reports (report_date, total, verified)
  values (v_day, v_total, v_verified)
  on conflict (report_date) do nothing;

  v_title := 'Günlük kayıt özeti: ' || v_total;
  v_body  := to_char(v_day, 'DD.MM.YYYY')
             || ' · Toplam ' || v_total || ' yeni kayıt'
             || ' (' || v_verified || ' doğrulanmış, '
             || greatest(v_total - v_verified, 0) || ' doğrulanmamış)';

  v_recipients := public.notify_admins(
    'admin_daily_signups',
    v_title,
    v_body,
    'admin_daily_signups',
    to_char(v_day, 'YYYY-MM-DD'),
    '/admin/users'
  );

  update public.admin_signup_daily_reports
     set recipients = v_recipients
   where report_date = v_day;

  return jsonb_build_object(
    'ok', true,
    'date', v_day,
    'total', v_total,
    'verified', v_verified,
    'recipients', v_recipients
  );
end;
$$;

revoke all on function public.admin_daily_signup_summary(date)
  from public, anon, authenticated;
grant execute on function public.admin_daily_signup_summary(date)
  to service_role;

-- 23:59 TSİ (20:59 UTC) + 00:09 TSİ yedek turu (21:09 UTC).
select cron.unschedule('admin-signup-summary')
where exists (select 1 from cron.job where jobname = 'admin-signup-summary');

select cron.schedule(
  'admin-signup-summary',
  '59 20 * * *',
  $$select public.admin_daily_signup_summary();$$
);

select cron.unschedule('admin-signup-summary-retry')
where exists (select 1 from cron.job where jobname = 'admin-signup-summary-retry');

select cron.schedule(
  'admin-signup-summary-retry',
  '9 21 * * *',
  $$select public.admin_daily_signup_summary();$$
);

-- ---------------------------------------------------------------------------
-- 6. Push kuyruğu: yönetici bildirimleri sessiz saat ve günlük sınırdan muaf
--
-- 0237'deki fonksiyonun aynısı; yalnızca `admin_new_user` ve
-- `admin_daily_signups` türleri istisnalara eklenir ve yüksek önceliğe alınır.
-- ---------------------------------------------------------------------------
create or replace function public.push_enqueue_from_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefs     public.notification_preferences%rowtype;
  v_has_prefs boolean;
  v_settings  public.push_settings%rowtype;
  v_suppress  text;
  v_priority  smallint;
  v_hour      integer;
  v_recent    integer;
  v_cap       integer;
  v_inserted  integer;
begin
  -- Deprem ve maç bildirimlerinin kendi teslimat hatları vardır.
  if new.kind is null or new.kind in ('earthquake', 'sports') then
    return new;
  end if;

  select * into v_prefs from public.notification_preferences where user_id = new.user_id;
  v_has_prefs := found;

  if v_has_prefs and not v_prefs.push_enabled then
    return new;
  end if;

  if v_has_prefs then
    if (new.kind = 'like' and not coalesce(v_prefs.likes, true))
       or (new.kind in ('comment', 'mention') and not coalesce(v_prefs.comments, true))
       or (new.kind in ('follow', 'group_invite') and not coalesce(v_prefs.follows, true))
       or (new.kind in ('message', 'market_message', 'accommodation_message')
           and not coalesce(v_prefs.messages, true))
       or (new.kind in ('order', 'accommodation_reservation', 'accommodation_property')
           and not coalesce(v_prefs.orders, true))
       or (new.kind = 'support' and not coalesce(v_prefs.support, true)) then
      return new;
    end if;
  end if;

  if new.kind in ('like', 'follow') and new.entity_id is not null then
    if exists (
      select 1
        from public.push_deliveries d
        join public.notifications n on n.id = d.notification_id
       where d.user_id = new.user_id
         and n.kind = new.kind
         and n.entity_id = new.entity_id
         and d.created_at > now() - interval '45 seconds'
    ) then
      v_suppress := 'coalesced';
    end if;
  end if;

  if v_suppress is null
     and new.kind not in ('security', 'message', 'market_message', 'accommodation_message',
                          'admin_new_user', 'admin_daily_signups') then
    select * into v_settings from public.push_settings where id = 1;
    v_cap := coalesce(v_settings.daily_cap, 120);
    if v_cap > 0 then
      select count(distinct d.notification_id) into v_recent
        from public.push_deliveries d
       where d.user_id = new.user_id
         and d.created_at > now() - interval '24 hours'
         and d.status not in ('suppressed', 'expired');
      if v_recent >= v_cap then
        v_suppress := 'daily_cap';
      end if;
    end if;
  end if;

  if v_suppress is null
     and v_has_prefs
     and v_prefs.quiet_hours_enabled
     and new.kind not in ('security', 'admin_new_user', 'admin_daily_signups') then
    v_hour := extract(hour from now() at time zone 'Europe/Istanbul')::integer;
    if (v_prefs.quiet_start_hour < v_prefs.quiet_end_hour
          and v_hour >= v_prefs.quiet_start_hour and v_hour < v_prefs.quiet_end_hour)
       or (v_prefs.quiet_start_hour > v_prefs.quiet_end_hour
          and (v_hour >= v_prefs.quiet_start_hour or v_hour < v_prefs.quiet_end_hour)) then
      v_suppress := 'quiet_hours';
    end if;
  end if;

  v_priority := case
    when new.kind = 'security' then 1::smallint
    when new.kind in ('order', 'support', 'system', 'pharmacy', 'ride',
                      'accommodation_property', 'accommodation_reservation',
                      'admin_new_user', 'admin_daily_signups') then 3::smallint
    when new.kind in ('message', 'market_message', 'accommodation_message',
                      'mention', 'group_invite') then 4::smallint
    else 4::smallint
  end;

  insert into public.push_deliveries (notification_id, user_id, device_id, status, priority, suppressed_reason)
  select new.id, new.user_id, d.id,
         case when v_suppress is null then 'pending' else 'suppressed' end,
         v_priority, v_suppress
    from public.user_devices d
   where d.user_id = new.user_id
     and d.push_token is not null
     and d.invalidated_at is null
     and d.notifications_enabled
     and (d.social_enabled
          or new.kind not in ('like', 'comment', 'follow', 'mention', 'group_invite'))
  on conflict (notification_id, device_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted > 0 and v_suppress is null then
    perform public.push_kick('notification');
  end if;

  return new;
end;
$$;

revoke all on function public.push_enqueue_from_notification() from public, anon, authenticated;
grant execute on function public.push_enqueue_from_notification() to service_role;

notify pgrst, 'reload schema';
