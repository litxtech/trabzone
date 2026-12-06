-- chat_send_message: share tipine 'marketplace_listing' ekle — pazar ilanı
-- detayından açılan sohbetlerde alıcı hangi ilan için yazıldığını görür.
-- Gövde 0426 ile birebir; yalnızca share doğrulama bloğu genişletildi.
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
       or v_share ->> 'type' not in ('post', 'reel', 'listing', 'marketplace_listing', 'caps')
       or nullif(v_share ->> 'id', '') is null then
      raise exception 'invalid_share' using errcode = '22023';
    end if;
    begin
      v_share_id := (v_share ->> 'id')::uuid;
    exception when others then
      raise exception 'invalid_share' using errcode = '22023';
    end;
    if (v_share ->> 'type' = 'post' and not public.can_view_post(v_share_id))
       or (v_share ->> 'type' = 'reel' and not public.can_view_reel(v_share_id))
       or (v_share ->> 'type' = 'listing' and not exists (
         select 1
           from public.real_estate_listings l
          where l.id = v_share_id
            and l.status = 'published'
       ))
       or (v_share ->> 'type' = 'marketplace_listing' and not exists (
         select 1
           from public.marketplace_listings l
          where l.id = v_share_id
            and l.status = 'active'
            and l.moderation_status = 'visible'
       ))
       or (v_share ->> 'type' = 'caps' and not exists (
         select 1
           from public.caps_posts c
          where c.id = v_share_id
            and c.status = 'active'
       )) then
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
-- Koleksiyon üyelik durumu: detay ekranındaki seçici hangi koleksiyonlarda
-- olduğunu tek çağrıda öğrenir (koleksiyon başına ayrı items sorgusu yerine).
-- ---------------------------------------------------------------------------
create or replace function public.caps_post_collection_ids(p_post uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(i.collection_id), '[]'::jsonb)
    from public.caps_collection_items i
    join public.caps_collections c on c.id = i.collection_id
   where i.post_id = p_post and c.user_id = public.tz_require_uid();
$$;

revoke all on function public.caps_post_collection_ids(uuid) from public, anon, authenticated;
grant execute on function public.caps_post_collection_ids(uuid) to authenticated;
