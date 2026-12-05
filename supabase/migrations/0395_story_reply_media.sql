-- 0395: Hikâye yanıtı mesajı hikâye medyasını da taşısın
--
-- story_reply, media_meta.story içine yalnızca hikâye id'si yazıyordu;
-- sohbet tarafı yanıtı düz metin balon olarak çiziyordu. Artık hikâyenin
-- media_path/media_type/media_bucket bilgisi de gömülür — Instagram'daki
-- gibi yanıt, hikâye önizlemesiyle birlikte görünür.
--
-- Medya sahiplik/görünürlük kontrolü aynen korunur: hikâye yazarın,
-- görünür ve süresi geçmemiş olmalı. Medya alanları yalnızca önizleme
-- içindir; hikâye sonradan silinse/süresi dolsa bile mesaj metni kalır.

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
  v_conv     public.conversations%rowtype;
  v_peer     uuid;
  v_author   uuid;
  v_story    public.stories%rowtype;
  v_meta     jsonb;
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
  select * into v_story
  from public.stories s
  where s.id = p_story_id
    and s.expires_at > now()
    and s.moderation_status = 'visible'
    and public.can_view_profile_content(s.author_id);
  if v_story.id is null or v_story.author_id <> v_peer then
    raise exception 'story_unavailable' using errcode = '22023';
  end if;
  v_author := v_story.author_id;

  if public.is_blocked(v_uid, v_peer) or not public.safety_can_message(v_uid, v_peer) then
    raise exception 'messaging_not_allowed' using errcode = '42501';
  end if;

  perform public.safety_check_rate('message_send', 120, interval '1 minute');

  v_meta := jsonb_build_object(
    'story', jsonb_build_object(
      'id', p_story_id,
      'media_path', v_story.media_path,
      'media_type', v_story.media_type,
      'media_bucket', v_story.media_bucket
    )
  );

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
