-- ---------------------------------------------------------------------------
-- 0374 — Kayıt e-posta doğrulamasında sayılır; yeni üye tanıtımı yalnız admin
--
-- Kurallar:
--   • Doğrulama kodu girilmeden kayıt sayılmaz: `admin_new_user` bildirimi ve
--     Telegram 'signup' olayı auth.users.email_confirmed_at dolduğunda
--     (OTP doğrulandığında ya da sosyal girişte kayıt anında) üretilir.
--   • "Aramıza yeni biri geldi" topluluk bildirimleri kapanır — yeni kayıtlar
--     bundan böyle yalnızca admin yetkili hesaplara bildirilir
--     (admin_new_user + telegram 'signup').
--   • welcome_fanout flag'ler yeniden açılsa bile yalnızca e-postası
--     doğrulanmış üyeleri duyurur; doğrulanmamış olaylar bekletilir.
--   • Günlük kayıt özeti doğrulama gününü sayar.
-- ---------------------------------------------------------------------------
begin;

-- ---------------------------------------------------------------------------
-- 1) Topluluk tanıtımları kapanır
-- ---------------------------------------------------------------------------
update public.feature_flags
   set enabled = false
 where key in ('welcome.community_notify', 'welcome.weekly_members', 'welcome.daily_digest');

-- ---------------------------------------------------------------------------
-- 2) Yeni kayıt → yöneticilere bildirim: doğrulama anına taşındı
--
-- INSERT'te email_confirmed_at boşsa (OTP bekleniyor) bildirim yapılmaz;
-- UPDATE'te yalnızca null -> dolu geçişi bildirilir. Sosyal girişte e-posta
-- kayıt anında doğrulanmış geldiği için INSERT kolu onları yakalar.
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
  -- Doğrulama kodu girilmeden "yeni kayıt" sayılmaz.
  if tg_op = 'INSERT' then
    if new.email_confirmed_at is null then
      return new;
    end if;
  else
    if new.email_confirmed_at is null or old.email_confirmed_at is not null then
      return new;
    end if;
  end if;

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
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.admin_notify_new_signup();

-- ---------------------------------------------------------------------------
-- 3) Telegram izleme: 'signup' olayı aynı doğrulama anına taşındı
-- ---------------------------------------------------------------------------
create or replace function public.tg_new_user_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(new.email, '')));
  v_name  text;
  v_provider text;
begin
  -- Doğrulama kodu girilmeden "yeni kayıt" sayılmaz.
  if tg_op = 'INSERT' then
    if new.email_confirmed_at is null then
      return new;
    end if;
  else
    if new.email_confirmed_at is null or old.email_confirmed_at is not null then
      return new;
    end if;
  end if;

  if v_email = '' then
    return new;  -- demo/seed hesaplar
  end if;

  v_name := nullif(btrim(concat_ws(' ',
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'first_name', '')), ''),
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'last_name', '')), '')
  )), '');
  if v_name is null then
    v_name := coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name', ''), ''),
                       nullif(btrim(new.raw_user_meta_data ->> 'name', ''), ''),
                       nullif(split_part(v_email, '@', 1), ''), 'İsimsiz kullanıcı');
  end if;

  v_provider := coalesce(nullif(btrim(new.raw_app_meta_data ->> 'provider', ''), ''), 'email');

  perform public.telegram_notify(
    'signup',
    '👤 TRABZONE YENİ ÜYE' || E'\n\n'
      || 'Kullanıcı: ' || v_name || E'\n'
      || 'Kayıt zamanı: ' || to_char(new.created_at at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI') || E'\n'
      || 'Kayıt yöntemi: ' || v_provider,
    'signup:' || new.id::text
  );
  return new;
exception
  when others then
    raise warning 'tg_new_user_notify: %', sqlerrm;
    return new;
end;
$$;

drop trigger if exists tg_new_user_notify on auth.users;
create trigger tg_new_user_notify
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.tg_new_user_notify();

-- ---------------------------------------------------------------------------
-- 4) welcome_fanout — doğrulanmamış üye duyurulmaz
--
-- Topluluk flag'leri kapalı olduğu için fanout fiilen hiç bildirim üretmez;
-- bu ek kontrol flag'ler ileride tekrar açılırsa doğrulanmamış hesabın
-- duyurulmasını da engeller. Olay announced_at işaretlenmeden kalır, böylece
-- doğrulama tamamlanınca sonraki turlarda işlenir.
-- ---------------------------------------------------------------------------
create or replace function public.welcome_fanout(p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member   public.profiles%rowtype;
  v_event    public.welcome_member_events%rowtype;
  v_visibility text;
  v_discoverable boolean;
  v_city     text;
  v_name     text;
  v_name_key text;
  v_sent     integer := 0;
  v_blocked  integer := 0;
  v_capped   integer := 0;
  v_muted    integer := 0;
  v_dupname  integer := 0;
  v_rec      record;
  v_prefs    public.notification_preferences%rowtype;
  v_notification_id uuid;
  v_today    integer;
  v_display  text;
begin
  if not public.welcome_flag('welcome.enabled') then
    return jsonb_build_object('status', 'master_disabled');
  end if;

  select * into v_member from public.profiles where id = p_member_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select * into v_event from public.welcome_member_events
   where user_id = p_member_id for update;
  if not found then
    return jsonb_build_object('status', 'no_event');
  end if;
  if v_event.announced_at is not null then
    return jsonb_build_object('status', 'already_announced');
  end if;

  if v_member.is_demo or v_member.account_status <> 'active' then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'member_ineligible');
  end if;

  -- E-posta doğrulanmadan kayıt sayılmaz; doğrulama gelince olay yeniden işlenir.
  if (select u.email_confirmed_at from auth.users u where u.id = p_member_id) is null then
    return jsonb_build_object('status', 'unverified');
  end if;

  select s.profile_visibility, s.discoverable
    into v_visibility, v_discoverable
    from public.profile_settings s where s.user_id = p_member_id;
  if coalesce(v_discoverable, true) = false
     or coalesce(v_visibility, 'public') <> 'public' then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'member_private');
  end if;

  -- Varsayılan isim kontrolü: kullanıcı ad/soyad girmediyse profil
  -- 'Trabzone Üyesi' taşır; bu isimle duyuru yapılmaz, olay açık kalır
  -- ve kullanıcı ismini güncellediğinde sonraki turlarda duyurulur.
  if v_member.first_name = 'Trabzone' and v_member.last_name = 'Üyesi' then
    return jsonb_build_object('status', 'no_name');
  end if;

  v_city := nullif(btrim(coalesce(v_member.city, '')), '');

  if public.welcome_flag('welcome.daily_digest') then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'queued_for_digest');
  end if;

  if not public.welcome_flag('welcome.community_notify') then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'community_notify_disabled');
  end if;

  v_name := nullif(btrim(concat_ws(' ', v_member.first_name, v_member.last_name)), '');
  if v_name is null then
    v_name := v_member.username::text;
  end if;
  v_display := left(v_name, 60);
  v_name_key := lower(btrim(coalesce(
    nullif(btrim(concat_ws(' ', v_member.first_name, v_member.last_name)), ''),
    v_member.username::text
  )));

  for v_rec in
    select r.user_id
      from public.welcome_recipients(v_city, p_member_id, 500) r
  loop
    if public.is_blocked(v_rec.user_id, p_member_id) then
      v_blocked := v_blocked + 1;
      continue;
    end if;

    if exists (
      select 1 from public.welcome_notification_log l
       where l.recipient_id = v_rec.user_id
         and l.member_id = p_member_id
         and l.kind = 'new_member'
    ) then
      continue;
    end if;

    select * into v_prefs from public.notification_preferences
     where user_id = v_rec.user_id;
    if found and 'new_member' = any (coalesce(v_prefs.muted_kinds, '{}'::text[])) then
      v_muted := v_muted + 1;
      continue;
    end if;

    select count(*) into v_today
      from public.notifications n
     where n.user_id = v_rec.user_id
       and n.kind = 'new_member'
       and n.created_at > now() - interval '24 hours';
    if v_today >= 3 then
      v_capped := v_capped + 1;
      continue;
    end if;

    if exists (
      select 1
        from public.notifications n
        join public.profiles mp on mp.id = n.actor_id
       where n.user_id = v_rec.user_id
         and n.kind = 'new_member'
         and n.created_at > now() - interval '24 hours'
         and lower(btrim(coalesce(
               nullif(btrim(concat_ws(' ', mp.first_name, mp.last_name)), ''),
               mp.username::text
             ))) = v_name_key
    ) then
      v_dupname := v_dupname + 1;
      continue;
    end if;

    insert into public.notifications (
      user_id, actor_id, kind, title, body, entity_type, entity_id, route
    ) values (
      v_rec.user_id, p_member_id, 'new_member',
      left('😾 Aramıza yeni biri geldi!', 160),
      left(v_display || ' katıldı — ona destek ol, yalnız hissetmesin.', 400),
      'profile', p_member_id::text,
      '/profile/' || v_member.username::text
    )
    returning id into v_notification_id;

    insert into public.welcome_notification_log
      (recipient_id, member_id, kind, notification_id)
    values (v_rec.user_id, p_member_id, 'new_member', v_notification_id)
    on conflict (recipient_id, member_id, kind) do nothing;

    v_sent := v_sent + 1;
  end loop;

  update public.welcome_member_events set announced_at = now()
   where user_id = p_member_id;

  return jsonb_build_object(
    'status', 'announced',
    'city', v_city,
    'sent', v_sent,
    'blocked', v_blocked,
    'muted', v_muted,
    'capped', v_capped,
    'dupname', v_dupname
  );
end;
$$;

revoke all on function public.welcome_fanout(uuid) from public, anon, authenticated;
grant execute on function public.welcome_fanout(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 5) Günlük özet: kayıt doğrulama gününde sayılır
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

  -- "Kayıt" doğrulama anında sayılır: e-postası onaylanmamış hesaplar
  -- toplamı şişirmez; doğrulananlar onay gününde yer alır.
  select count(*)::integer,
         (count(*) filter (where p.is_verified))::integer
    into v_total, v_verified
    from public.profiles p
    join auth.users u on u.id = p.id
   where p.is_demo = false
     and p.account_status <> 'deleted'
     and u.email_confirmed_at is not null
     and (u.email_confirmed_at at time zone 'Europe/Istanbul')::date = v_day;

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

commit;
