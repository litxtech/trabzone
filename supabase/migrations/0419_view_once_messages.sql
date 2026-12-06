-- ---------------------------------------------------------------------------
-- 0419 — Tek görüntülük medya (view once) + geri altyapısı
--
--   * messages.view_once / viewed_at / viewed_by
--   * chat_send_message(p_view_once): tek foto/video "bir kez açılır" modu
--   * tz_message_json: görüntülenen veya gönderene ait tek-görüntülük
--     mesajlarda medya yollarını GİZLER; thumb_path her zaman gizlenir.
--     Ayrıca 0396'da düşen reply_preview/deleted_at/delivery_status
--     alanları geri getirildi.
--   * chat_view_once_open: alıcı ilk açılışta çağırır; viewed_at yazılır
--     ve medya yolları tek seferlik döner.
--   * chat_view_once_notify: ekran görüntüsü denemesi → sohbete sistem
--     mesajı düşer ("platform engelledi").
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

alter table public.messages
  add column if not exists view_once boolean not null default false,
  add column if not exists viewed_at timestamptz,
  add column if not exists viewed_by uuid references public.profiles (id) on delete set null;

-- ---------------------------------------------------------------------------
-- Serileştirici: 0250'nin tam alan seti + 0396 rozet fonksiyonları +
-- view_once medya gizleme.
-- ---------------------------------------------------------------------------

create or replace function public.tz_message_json(p_message_id uuid, p_me uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', m.id,
    'conversation_id', m.conversation_id,
    'sender_id', m.sender_id,
    'sender_username', p.username,
    'sender_first_name', p.first_name,
    'sender_last_name', p.last_name,
    'sender_avatar_path', p.avatar_path,
    'sender_is_supporter', public.tz_show_supporter_badge(m.sender_id),
    'sender_is_founder', public.tz_show_founder_badge(m.sender_id),
    'kind', case when m.deleted_at is null then m.kind else 'text' end,
    'body', case when m.deleted_at is null then m.body else null end,
    -- Tek görüntülük: alıcı açtıktan sonra kimse, açmadan önce gönderen
    -- medya yollarını göremez.
    'media_path', case
      when m.deleted_at is not null
        or (m.view_once and (m.viewed_at is not null or m.sender_id = p_me))
        then null
      else m.media_path end,
    'media_meta', case
      when m.deleted_at is not null then '{}'::jsonb
      when m.view_once then m.media_meta - 'thumb_path'
      else m.media_meta end,
    'media', case
      when m.deleted_at is not null
        or (m.view_once and (m.viewed_at is not null or m.sender_id = p_me))
        then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', mm.id,
          'media_type', mm.media_type,
          'storage_path', mm.storage_path,
          'thumbnail_path', case when m.view_once then null else mm.thumbnail_path end,
          'width', mm.width,
          'height', mm.height,
          'duration_ms', mm.duration_ms,
          'sort_order', mm.sort_order
        ) order by mm.sort_order)
        from public.message_media mm
        where mm.message_id = m.id
      ), '[]'::jsonb) end,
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
    'view_once', m.view_once,
    'viewed_at', m.viewed_at,
    'viewed_by', m.viewed_by,
    'is_mine', m.sender_id = p_me,
    'is_deleted', m.deleted_at is not null,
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

revoke all on function public.tz_message_json(uuid, uuid) from public, anon;
grant execute on function public.tz_message_json(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Gönderim: p_view_once parametresi (0417 gövdesi + yamalar)
-- ---------------------------------------------------------------------------

create or replace function public.chat_send_message(p_conversation_id uuid, p_kind text DEFAULT 'text'::text, p_body text DEFAULT NULL::text, p_media_path text DEFAULT NULL::text, p_media_meta jsonb DEFAULT '{}'::jsonb, p_reply_to uuid DEFAULT NULL::uuid, p_media jsonb DEFAULT '[]'::jsonb, p_client_id uuid DEFAULT NULL::uuid, p_view_once boolean DEFAULT false)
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

  -- Tek görüntüleme: yalnızca tek fotoğraf veya tek video.
  if coalesce(p_view_once, false)
     and (v_kind not in ('image', 'video') or jsonb_array_length(v_media) <> 1) then
    raise exception 'invalid_view_once' using errcode = '22023';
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
    conversation_id, sender_id, kind, body, media_path, media_meta, reply_to_id, client_id, view_once
  )
  values (
    p_conversation_id, v_uid, v_kind, v_body,
    case when v_kind in ('text', 'share') then null else v_first end,
    case when v_kind = 'text' then '{}'::jsonb else v_meta end,
    p_reply_to, p_client_id, coalesce(p_view_once, false)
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
    when 'image' then case when coalesce(p_view_once, false) then 'Tek görüntülük fotoğraf' else 'Fotoğraf' end
    when 'video' then case when coalesce(p_view_once, false) then 'Tek görüntülük video' else 'Video' end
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

revoke all on function public.chat_send_message(uuid, text, text, text, jsonb, uuid, jsonb, uuid, boolean) from public, anon;
grant execute on function public.chat_send_message(uuid, text, text, text, jsonb, uuid, jsonb, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Tek görüntülük açılışı: viewed_at yazılır, medya tek seferlik döner.
-- ---------------------------------------------------------------------------

create or replace function public.chat_view_once_open(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid   uuid := public.tz_require_uid();
  v_msg   public.messages%rowtype;
  v_media jsonb;
begin
  select * into v_msg from public.messages where id = p_message_id for update;
  if v_msg.id is null or not v_msg.view_once or v_msg.deleted_at is not null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform public.tz_conversation_guard(v_msg.conversation_id, v_uid);
  if v_msg.sender_id = v_uid then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_msg.viewed_at is not null then
    raise exception 'already_viewed' using errcode = '22023';
  end if;

  update public.messages
     set viewed_at = now(), viewed_by = v_uid
   where id = v_msg.id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', mm.id,
      'media_type', mm.media_type,
      'storage_path', mm.storage_path,
      'thumbnail_path', null,
      'width', mm.width,
      'height', mm.height,
      'duration_ms', mm.duration_ms,
      'sort_order', mm.sort_order
    ) order by mm.sort_order), '[]'::jsonb)
    into v_media
  from public.message_media mm
  where mm.message_id = v_msg.id;

  if jsonb_array_length(v_media) = 0 and v_msg.media_path is not null then
    v_media := jsonb_build_array(jsonb_build_object(
      'id', v_msg.id,
      'media_type', v_msg.kind,
      'storage_path', v_msg.media_path,
      'thumbnail_path', null,
      'width', v_msg.media_meta -> 'width',
      'height', v_msg.media_meta -> 'height',
      'duration_ms', v_msg.media_meta -> 'duration',
      'sort_order', 0
    ));
  end if;

  return jsonb_build_object('media', v_media);
end;
$function$;

revoke all on function public.chat_view_once_open(uuid) from public, anon;
grant execute on function public.chat_view_once_open(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Ekran görüntüsü denemesi bildirimi: sohbete sistem mesajı düşer.
-- Aynı mesaj için 10 dk içinde tek satır (tekrar denemeleri birleşir).
-- ---------------------------------------------------------------------------

create or replace function public.chat_view_once_notify(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid  uuid := public.tz_require_uid();
  v_msg  public.messages%rowtype;
  v_name text;
  v_id   uuid;
begin
  select * into v_msg from public.messages where id = p_message_id;
  if v_msg.id is null or not v_msg.view_once then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform public.tz_conversation_guard(v_msg.conversation_id, v_uid);

  select m.id into v_id
  from public.messages m
  where m.conversation_id = v_msg.conversation_id
    and m.kind = 'system'
    and m.sender_id = v_uid
    and m.reply_to_id = p_message_id
    and m.created_at > now() - interval '10 minutes'
  limit 1;
  if v_id is not null then
    return public.tz_message_json(v_id, v_uid);
  end if;

  select coalesce(
           nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
           '@' || p.username,
           'Bir kullanıcı'
         )
    into v_name
  from public.profiles p
  where p.id = v_uid;

  insert into public.messages (conversation_id, sender_id, kind, body, reply_to_id)
  values (
    v_msg.conversation_id, v_uid, 'system',
    v_name || ' ekran görüntüsü almaya çalıştı — platform engelledi.',
    p_message_id
  )
  returning id into v_id;

  update public.conversations
     set last_message_preview = 'Güvenlik uyarısı',
         updated_at = now()
   where id = v_msg.conversation_id;

  return public.tz_message_json(v_id, v_uid);
end;
$function$;

revoke all on function public.chat_view_once_notify(uuid) from public, anon;
grant execute on function public.chat_view_once_notify(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
