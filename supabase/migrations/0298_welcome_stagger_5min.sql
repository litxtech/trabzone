-- ---------------------------------------------------------------------------
-- 0298 — Karşılama duyuruları: şehir beklemesi kaldırıldı, 5 dk kademeli gönderim
--
-- Platform tek şehir (Trabzon) üzerine; profiles.city kayıt akışında
-- sorulmadığı için neredeyse tüm üyeler şehirsiz kalıyor ve fanout
-- 'no_city' diye bekletiyordu. Artık:
--   • welcome_fanout şehir kontrolü yapmaz; şehir varsa aynı şehir,
--     yoksa tüm aktif kullanıcılara duyuru gider (welcome_recipients
--     null şehirde filtre uygulamaz — 0293).
--   • welcome_process_events yalnızca 5 dakikadan ESKİ olayları işler:
--     kayıt olur olmaz değil, ~5 dk sonra duyuru çıkar.
--   • Cron 10 dk → 5 dk ve tur başına 1 olay: bildirimler 5'er dakika
--     arayla sırayla gönderilir (bekleyen birikim de aynı tempoda erir).
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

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
  v_sent     integer := 0;
  v_blocked  integer := 0;
  v_capped   integer := 0;
  v_muted    integer := 0;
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

  select s.profile_visibility, s.discoverable
    into v_visibility, v_discoverable
    from public.profile_settings s where s.user_id = p_member_id;
  if coalesce(v_discoverable, true) = false
     or coalesce(v_visibility, 'public') <> 'public' then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'member_private');
  end if;

  -- Şehir opsiyonel: doluysa aynı şehirdekilere, boşsa tüm aktif
  -- kullanıcılara duyuru gider (platform tek şehir — Trabzon).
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

    insert into public.notifications (
      user_id, actor_id, kind, title, body, entity_type, entity_id, route
    ) values (
      v_rec.user_id, p_member_id, 'new_member',
      left('😾 Aramıza yeni biri geldi: ' || v_display || '!', 160),
      left('Trabzone ailesine yeni bir üye katıldı: ' || v_display
            || '. İlk gününde yalnız hissetmesin — ona bir "merhaba" de, profilini ziyaret et ve destek olmayı unutma!'
            || ' Bu bildirimi görmek istemiyorsanız bildirim ayarlarından kapatabilirsiniz.', 400),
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
    'capped', v_capped
  );
end;
$$;

revoke all on function public.welcome_fanout(uuid) from public, anon, authenticated;
grant execute on function public.welcome_fanout(uuid) to service_role;

-- Olay işleyici: yalnızca 5 dakikadan eski olaylar; cron tur başına
-- 1 tane çağırır → duyurular 5'er dakika arayla sırayla çıkar.
create or replace function public.welcome_process_events(p_batch integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   record;
  v_total integer := 0;
begin
  if not public.welcome_flag('welcome.enabled') then
    return jsonb_build_object('status', 'master_disabled');
  end if;

  for v_row in
    select e.user_id
      from public.welcome_member_events e
      join public.profiles p on p.id = e.user_id
     where e.announced_at is null
       and e.created_at <= now() - interval '5 minutes'
       and e.created_at > now() - interval '14 days'
       and p.account_status = 'active'
     order by e.created_at
     limit least(greatest(coalesce(p_batch, 1), 1), 25)
  loop
    perform public.welcome_fanout(v_row.user_id);
    v_total := v_total + 1;
  end loop;

  return jsonb_build_object('status', 'processed', 'count', v_total);
end;
$$;

revoke all on function public.welcome_process_events(integer) from public, anon, authenticated;
grant execute on function public.welcome_process_events(integer) to service_role;

-- Cron: her 5 dakika, tur başına 1 olay.
select cron.unschedule('welcome-process-events')
where exists (select 1 from cron.job where jobname = 'welcome-process-events');
select cron.schedule('welcome-process-events', '*/5 * * * *',
  $$select public.welcome_process_events(1)$$);
