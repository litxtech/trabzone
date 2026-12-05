-- 0393: Hikâye beğeni/yanıt bildirimleri
--
-- 1. story_toggle_like: beğeni eklendiğinde yazarına `like` türünde
--    bildirim gider ("X hikâyeni beğendi"). Beğeni geri alınca bildirim
--    gönderilmez; mevcut bildirimler silinmez (Instagram davranışı).
-- 2. story_reply: hikâye yanıtını yazarın DM'ine `media_meta.story`
--    işaretli düz metin mesajı olarak yazar ve `message` türünde
--    "X hikâyene yanıt verdi" bildirimi tetikler. chat_send_message'a
--    dokunulmaz; konuşma/güvenlik/kontrol kuralları burada tekrarlanır.

-- ---------------------------------------------------------------------------
-- 1. Beğeni bildirimi
-- ---------------------------------------------------------------------------
create or replace function public.story_toggle_like(p_story_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_author  uuid;
  v_caption text;
  v_liked   boolean;
  v_count   integer;
  v_sender  text;
begin
  select s.author_id, s.caption into v_author, v_caption
  from public.stories s
  where s.id = p_story_id
    and s.expires_at > now()
    and s.moderation_status = 'visible'
    and public.can_view_profile_content(s.author_id);

  if v_author is null then
    raise exception 'story_not_found' using errcode = '22023';
  end if;
  if v_author = v_uid then
    raise exception 'own_story' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.story_likes l
    where l.story_id = p_story_id and l.user_id = v_uid
  ) then
    delete from public.story_likes l
    where l.story_id = p_story_id and l.user_id = v_uid;
    v_liked := false;
  else
    insert into public.story_likes (story_id, user_id)
    values (p_story_id, v_uid)
    on conflict do nothing;
    v_liked := true;
  end if;

  select count(*) into v_count
  from public.story_likes l where l.story_id = p_story_id;

  if v_liked then
    select p.username into v_sender
    from public.profiles p where p.id = v_uid;
    perform public.tz_notify(
      v_author, v_uid, 'like',
      coalesce(v_sender, 'Birisi') || ' hikâyeni beğendi',
      left(v_caption, 140),
      'story', p_story_id::text, '/feed'
    );
  end if;

  return jsonb_build_object('liked', v_liked, 'like_count', v_count);
end;
$$;

revoke all on function public.story_toggle_like(uuid) from public, anon;
grant execute on function public.story_toggle_like(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Hikâye yanıtı → sahibinin DM'ine işaretli mesaj + bildirim
-- ---------------------------------------------------------------------------
create or replace function public.story_reply(
  p_conversation_id uuid,
  p_story_id       uuid,
  p_body           text,
  p_client_id      uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_meta     jsonb := jsonb_build_object(
                 'story', jsonb_build_object('id', p_story_id));
  v_conv     public.conversations%rowtype;
  v_peer     uuid;
  v_author   uuid;
  v_existing uuid;
  v_id       uuid;
  v_preview  text;
  v_sender   text;
begin
  perform public.tz_require_supporter(v_uid);
  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  -- Idempotent retry: aynı client_id ile tekrareden istek tek mesaj üretir.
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

  if v_body is null or char_length(v_body) > 4000 then
    raise exception 'invalid_body' using errcode = '22023';
  end if;

  select * into v_conv from public.conversations where id = p_conversation_id;
  if v_conv.kind <> 'direct' then
    raise exception 'invalid_conversation' using errcode = '22023';
  end if;

  v_peer := public.tz_direct_peer(p_conversation_id, v_uid);
  if v_peer is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  -- Yanıtlanan hikâye gerçekten muhatabın, görünür ve süresi geçmemiş olmalı.
  select s.author_id into v_author
  from public.stories s
  where s.id = p_story_id
    and s.expires_at > now()
    and s.moderation_status = 'visible'
    and public.can_view_profile_content(s.author_id);
  if v_author is null or v_author <> v_peer then
    raise exception 'story_unavailable' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, v_peer) or not public.safety_can_message(v_uid, v_peer) then
    raise exception 'messaging_not_allowed' using errcode = '42501';
  end if;

  perform public.safety_check_rate('message_send', 120, interval '1 minute');

  insert into public.messages (
    conversation_id, sender_id, kind, body, media_path, media_meta, client_id
  )
  values (p_conversation_id, v_uid, 'text', v_body, null, v_meta, p_client_id)
  returning id into v_id;

  v_preview := left(v_body, 140);

  update public.conversations
     set last_message_at = now(),
         last_message_preview = v_preview,
         last_message_sender_id = v_uid,
         updated_at = now()
   where id = p_conversation_id;

  insert into public.message_receipts (message_id, user_id, delivered_at, read_at)
  values (v_id, v_uid, now(), now())
  on conflict do nothing;

  select p.username into v_sender
  from public.profiles p where p.id = v_uid;

  perform public.tz_notify(
    v_peer, v_uid, 'message',
    coalesce(v_sender, 'Yeni mesaj') || ' hikâyene yanıt verdi',
    v_preview,
    'conversation', p_conversation_id::text, '/chat/' || p_conversation_id::text
  );

  return public.tz_message_json(v_id, v_uid);
end;
$$;

revoke all on function public.story_reply(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.story_reply(uuid, uuid, text, uuid) to authenticated;

notify pgrst, 'reload schema';
