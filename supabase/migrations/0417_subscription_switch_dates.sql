-- ---------------------------------------------------------------------------
-- 0417 — Abonelik anahtarı + tutarlı kullanım hakkı tarihleri
--
--   * subscription.enabled bayrağı: kapalıyken abonelik kapıları serbest,
--     Destekçi rozeti gizlenir, mesaj sınırı uygulanmaz. Hak süreleri arka
--     planda işlemeye devam eder; bayrak açılınca sistem aynen döner.
--   * Kullanım hakkı tarihleri tekleştirildi: başlangıç = tanımlama anı,
--     bitiş = başlangıç + 31 gün. Ücretli abonesi olanların dönem sonu korunur.
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Abonelik sistemi anahtarı
-- ---------------------------------------------------------------------------

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('subscription.enabled', 'Abonelik sistemi', 'Kapalıyken abonelik ekranı, kapıları ve Destekçi rozeti tamamen gizlenir; hak süreleri arka planda işlemeye devam eder.', 'monetization', true, true, false)
on conflict (key) do nothing;

-- Bayrak okuyucu: kayıt yoksa sistem açık sayılır (varsayılan).
create or replace function public.subscription_feature_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select f.enabled from public.feature_flags f where f.key = 'subscription.enabled'),
    true
  );
$$;

revoke all on function public.subscription_feature_enabled() from public, anon;
grant execute on function public.subscription_feature_enabled() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Kapı: özellik kapalıyken herkes serbest geçer
-- ---------------------------------------------------------------------------

create or replace function public.tz_require_supporter(p_user_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.subscription_feature_enabled() then
    return;
  end if;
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

-- ---------------------------------------------------------------------------
-- 3. Tutarlı kullanım hakkı tarihleri: başlangıç şimdi, bitiş +31 gün
-- ---------------------------------------------------------------------------

update public.profiles p
   set trial_started_at = now(),
       trial_ends_at = now() + interval '31 days',
       supporter_expires_at = greatest(
         coalesce(
           (select max(s.current_period_end)
              from public.premium_subscriptions s
             where s.user_id = p.id
               and s.status in ('active', 'past_due', 'canceled')),
           '-infinity'::timestamptz
         ),
         now() + interval '31 days'
       ),
       trial_3d_notified_at = null,
       trial_1d_notified_at = null
 where p.account_status <> 'deleted';

-- ---------------------------------------------------------------------------
-- 4. Yeni kayıtlar 31 günlük kullanım hakkıyla başlar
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
    now(), now() + interval '31 days', now() + interval '31 days'
  );

  insert into public.profile_private (user_id) values (new.id);
  insert into public.profile_settings (user_id) values (new.id);
  insert into public.user_preferences (user_id) values (new.id);

  insert into public.user_role_assignments (user_id, role_key)
  values (new.id, 'user')
  on conflict do nothing;

  -- Kayıt formunda beyan edilen doğum tarihi varsa yaş kaydı burada kurulur.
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
-- 5. Günlük mesaj sınırı yalnızca abonelik sistemi açıkken uygulanır
-- ---------------------------------------------------------------------------

create or replace function public.chat_send_message(p_conversation_id uuid, p_kind text DEFAULT 'text'::text, p_body text DEFAULT NULL::text, p_media_path text DEFAULT NULL::text, p_media_meta jsonb DEFAULT '{}'::jsonb, p_reply_to uuid DEFAULT NULL::uuid, p_media jsonb DEFAULT '[]'::jsonb, p_client_id uuid DEFAULT NULL::uuid)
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
  v_share    jsonb;
  v_share_id uuid;
  v_i        integer := 0;
begin
  if public.subscription_feature_enabled() and not public.tz_is_supporter(v_uid) then
    -- Kullanım hakkı/abonelik yoksa günlük 100 mesaj sınırı.
    if (select count(*) from public.messages m
         where m.sender_id = v_uid
           and m.created_at >= date_trunc('day', now())) >= 100 then
      raise exception 'message_daily_limit' using errcode = '42501';
    end if;
  end if;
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

  if v_kind not in ('text', 'image', 'video', 'audio', 'file', 'share') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 4000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if v_kind = 'text' and v_body is null then
    raise exception 'empty_message' using errcode = '22023';
  end if;

  if v_kind not in ('text', 'share') then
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


  if v_kind = 'share' then
    v_share := v_meta -> 'share';
    if jsonb_typeof(v_share) <> 'object'
       or v_share ->> 'type' not in ('post', 'reel')
       or nullif(v_share ->> 'id', '') is null then
      raise exception 'invalid_share' using errcode = '22023';
    end if;
    begin
      v_share_id := (v_share ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid_share' using errcode = '22023';
    end;
    if (v_share ->> 'type' = 'post' and not public.can_view_post(v_share_id))
       or (v_share ->> 'type' = 'reel' and not public.can_view_reel(v_share_id)) then
      raise exception 'share_unavailable' using errcode = '22023';
    end if;
    v_body := coalesce(v_body, 'Bir içerik paylaştı');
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
    -- Grup: engelli bir üyeyle aynı odada yazışma engellenir.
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
    case when v_kind in ('text', 'share') then null else v_first end,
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
    when 'image' then 'Fotoğraf'
    when 'video' then 'Video'
    when 'audio' then 'Sesli mesaj'
    when 'share' then left(coalesce(v_body, ''), 140)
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

  select p.username || ' mesaj gönderdi' into v_sender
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

-- ---------------------------------------------------------------------------
-- 6. Destekçi rozeti: sistem kapalıyken hiçbir yerde görünmez
-- ---------------------------------------------------------------------------

create or replace function public.tz_show_supporter_badge(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.subscription_feature_enabled() and (
         exists (
           select 1
             from public.premium_subscriptions sub
            where sub.user_id = p_user_id
              and sub.status in ('active', 'past_due', 'canceled')
              and sub.current_period_end is not null
              and sub.current_period_end > now()
         )
         or (pr.supporter_expires_at is not null and pr.supporter_expires_at > now())
       )
     and not coalesce(
       (select s.hide_supporter_badge
          from public.profile_settings s
         where s.user_id = p_user_id),
       false
     )
  from public.profiles pr
  where pr.id = p_user_id;
$$;

revoke all on function public.tz_show_supporter_badge(uuid) from public, anon;
grant execute on function public.tz_show_supporter_badge(uuid) to authenticated, service_role;

commit;
