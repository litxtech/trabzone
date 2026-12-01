-- ---------------------------------------------------------------------------
-- 0311 — Mojibake bildirim metinlerinin onarımı
--
-- 0247_supporter_subscription.sql dosyasının bir bölümü bozuk encoding ile
-- uygulanmıştı: UTF-8 metin CP1252 sanılıp saklandığı için fonksiyon
-- literal'leri "seni arÄ±yor", "GÃ¶rÃ¼ntÃ¼lÃ¼ arama" gibi görünüyordu ve bu
-- metinler bildirimlerde (mesaj, arama, yorum, reels) kullanıcıya bozuk
-- ulaşıyordu.
--
-- Bu migration, etkilenen 7 fonksiyonun TEMİZ tanımını yeniden uygular
-- (0247'nin düzeltilmiş hali). Fonksiyon gövdeleri 0247 ile birebir aynı;
-- yalnızca bozuk string literal'ler onarıldı. CREATE OR REPLACE olduğundan
-- grant'ler ve bağımlılıklar korunur.
--
-- Ayrıca mevcut bozuk bildirim satırları ai_news_fix_text ile onarılır.
-- ---------------------------------------------------------------------------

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

  -- Çocuk hesabı: herkese açık paylaşım ve konum etiketi sunucuda kapatılır.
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

  -- Yanıt bildirimi `comment` türüyle gönderilir: `comment_reply` notifications_kind_check
  -- listesinde olmadığından önceki sürümde yanıt eklemek hata veriyordu.
  if v_parent_author is not null and v_parent_author <> v_uid and v_parent_author <> v_owner then
    perform public.tz_notify(
      v_parent_author,
      v_uid,
      'comment',
      coalesce(v_actor, 'Bir kullanıcı') || ' yorumuna yanıt verdi',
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

  select pr.username || ' yorum yaptı' into v_username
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

  -- Çocuk korumalı hesaplarda yorum politikası uygulanır.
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
    select pr.username || ' Reels videona yorum yaptı' into v_username
    from public.profiles pr where pr.id = v_uid;
    perform public.tz_notify(
      v_author, v_uid, 'comment', coalesce(v_username, 'Reels videona yorum yapıldı'), null,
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
    when 'image' then 'Fotoğraf'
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

  -- Yalnızca aramaları engelleme: karşı taraf beni arayamaz.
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
    coalesce(v_name, 'Bir kullanıcı') || ' seni arıyor',
    case when v_kind = 'video' then 'Görüntülü arama' else 'Sesli arama' end,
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

  -- Süre sınırı yok: yalnızca anlamsız negatif değerler reddedilir.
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

-- ---------------------------------------------------------------------------
-- Mevcut bozuk bildirim metinlerini onar (yalnızca mojibake içeren satırlar)
-- ---------------------------------------------------------------------------
update public.notifications
   set title = public.ai_news_fix_text(title),
       body  = public.ai_news_fix_text(body)
 where title ~ '[ÃÄÅÂ]'
    or body  ~ '[ÃÄÅÂ]';
