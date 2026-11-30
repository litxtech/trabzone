-- ---------------------------------------------------------------------------
-- 0294 — new_member bildirimi: daha sıcak dil + kapatma notu
--
-- Kullanıcı geri bildirimi: "X aramıza katıldı!" metni kurumsal duruyordu.
-- Başlık/gövde daha davetkâr bir tona çekildi ve bildirimi görmek
-- istemeyenlerin ayarlardan kapatabileceği notu eklendi.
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

  -- Olay satırını kilitle: aynı üye için fanout tek seferde çalışır.
  select * into v_event from public.welcome_member_events
   where user_id = p_member_id for update;
  if not found then
    return jsonb_build_object('status', 'no_event');
  end if;
  if v_event.announced_at is not null then
    return jsonb_build_object('status', 'already_announced');
  end if;

  -- Üye uygunluğu: demo/suspended/deleted asla tanıtılmaz.
  if v_member.is_demo or v_member.account_status <> 'active' then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'member_ineligible');
  end if;

  -- Gizlilik: yalnızca herkese açık profiller tanıtılır. 'followers' ve
  -- 'private' hesapların adı/fotoğrafı topluluğa açılmaz; olay kapatılır.
  select s.profile_visibility, s.discoverable
    into v_visibility, v_discoverable
    from public.profile_settings s where s.user_id = p_member_id;
  if coalesce(v_discoverable, true) = false
     or coalesce(v_visibility, 'public') <> 'public' then
    update public.welcome_member_events set announced_at = now() where user_id = p_member_id;
    return jsonb_build_object('status', 'member_private');
  end if;

  v_city := nullif(btrim(coalesce(v_member.city, '')), '');
  if v_city is null then
    -- Şehir onboarding'de sonra gelebilir: ilk 24 saat yeniden denenir.
    -- Süre dolunca duyuru şehir filtresi olmadan TÜM aktif kullanıcılara
    -- gider (welcome_recipients null şehirde filtreyi kaldırır).
    if v_event.created_at >= now() - interval '24 hours' then
      return jsonb_build_object('status', 'no_city');
    end if;
  end if;

  -- Toplulaştırma modu: tek tek bildirim yerine günlük özete bırak.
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
    -- Engel ilişkisi (iki yön de is_blocked içinde denetlenir).
    if public.is_blocked(v_rec.user_id, p_member_id) then
      v_blocked := v_blocked + 1;
      continue;
    end if;

    -- Mükerrer koruması.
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

    -- Kullanıcı başına günlük üst sınır (24 saatte en fazla 3 tanıtım).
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
      left('🎉 ' || v_display || ' hoş geldin dedi!', 160),
      left('Trabzone ailesine yeni bir komşumuz katıldı: ' || v_display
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
