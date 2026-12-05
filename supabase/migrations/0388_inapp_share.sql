-- Uygulama içi paylaşım: akış repost, hikâye bağlantısı, DM içerik kartı.
begin;

alter table public.posts
  add column if not exists repost_of_id uuid references public.posts(id) on delete set null,
  add column if not exists is_repost boolean not null default false;
create index if not exists posts_repost_of_idx on public.posts (repost_of_id) where repost_of_id is not null;

alter table public.stories
  add column if not exists link_kind text,
  add column if not exists link_id uuid;
alter table public.stories drop constraint if exists stories_link_kind_check;
alter table public.stories add constraint stories_link_kind_check
  check (link_kind is null or link_kind in ('reel', 'post'));
alter table public.stories drop constraint if exists stories_link_pair_check;
alter table public.stories add constraint stories_link_pair_check
  check ((link_kind is null) = (link_id is null));

alter table public.messages drop constraint messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind = any (array['text','image','video','audio','file','system','share']));

CREATE OR REPLACE FUNCTION public.tz_post_json(p_post_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_staff', public.tz_show_staff_badge(p.author_id),
    'author_is_child_protected', public.safety_is_child_protected(p.author_id),
    'body', p.body,
    'visibility', p.visibility,
    'surface', p.surface,
    'city', p.city,
    'moderation_status', p.moderation_status,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'save_count', p.save_count,
    'share_count', p.share_count,
    'view_count', coalesce(c.unique_views, 0),
    'view_legacy_count', coalesce(c.legacy_views, 0),
    'is_edited', p.is_edited,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'liked', exists (
      select 1 from public.post_likes l where l.post_id = p.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.post_saves s where s.post_id = p.id and s.user_id = p_me
    ),
    'is_mine', p.author_id = p_me,
    'news', public.ai_news_post_meta(p.id),
    'source', public.news_source_post_meta(p.id),
    'live_news', public.tz_live_news_brief(p.id, p_me),
    'topics', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', cat.id,
            'slug', cat.slug,
            'name', cat.name,
            'icon', cat.icon,
            'tone', cat.tone
          )
          order by cat.sort_order, cat.name
        )
        from public.content_categories cc
          join public.tag_categories cat on cat.id = cc.category_id
        where cc.content_type = 'post'
          and cc.content_id = p.id
          and cat.is_active
      ),
      '[]'::jsonb
    ),
    'location', (
      select case
          when cl.city_id is not null
            then jsonb_build_object('kind', 'city', 'id', cl.city_id, 'name', ci.name)
          when cl.district_id is not null
            then jsonb_build_object('kind', 'district', 'id', cl.district_id, 'name', d.name)
          when cl.neighborhood_id is not null
            then jsonb_build_object('kind', 'neighborhood', 'id', cl.neighborhood_id, 'name', n.name)
          else null
        end
      from public.content_locations cl
        left join public.cities ci on ci.id = cl.city_id
        left join public.districts d on d.id = cl.district_id
        left join public.neighborhoods n on n.id = cl.neighborhood_id
      where cl.content_type = 'post'
        and cl.content_id = p.id
      limit 1
    ),
    'activity', (
      select jsonb_build_object(
        'id', a.post_id,
        'user_id', a.user_id,
        'items', a.items,
        'place_label', a.place_label,
        'place_id', a.place_id,
        'place_name', pl.name,
        'place_cover_path', pl.cover_path,
        'place_category', pc.name,
        'share_location', a.share_location,
        'duration_minutes', a.duration_minutes,
        'expires_at', a.expires_at,
        'ended_at', a.ended_at,
        'is_active', (a.ended_at is null and a.expires_at > now()),
        'join_count', a.join_count,
        'place_active_now', case
          when a.place_id is not null then public.place_active_now(a.place_id)
        end,
        'created_at', a.created_at,
        -- Koordinatlar yalnızca sahibine döner.
        'place_lat', case when p_me = a.user_id then a.place_lat end,
        'place_lng', case when p_me = a.user_id then a.place_lng end,
        'viewer_join_status', (
          select jr.status
            from public.activity_join_requests jr
           where jr.activity_post_id = a.post_id
             and jr.requester_id = p_me
             and jr.status in ('pending', 'accepted')
           order by jr.created_at desc
           limit 1
        ),
        'pending_requests', case when p_me = a.user_id then (
          select count(*)
            from public.activity_join_requests jr
           where jr.activity_post_id = a.post_id
             and jr.status = 'pending'
        ) end
      )
      from public.activities a
        left join public.places pl on pl.id = a.place_id
        left join public.place_categories pc on pc.id = pl.category_id
      where a.post_id = p.id
    ),
    'is_repost', p.is_repost,
    'repost_of_id', p.repost_of_id,
    'repost_of', case
      when p.repost_of_id is not null
           and public.can_view_post(p.repost_of_id)
        then public.tz_post_json(p.repost_of_id, p_me)
      else null
    end,
    'media', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'media_type', m.media_type,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'display_fit', m.display_fit,
            'waveform', m.waveform
          )
          order by m.sort_order, m.created_at
        )
        from public.post_media m
        where m.post_id = p.id
      ),
      '[]'::jsonb
    )
  )
  from public.posts p
    join public.profiles pr on pr.id = p.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = p.id
  where p.id = p_post_id;
$function$;


CREATE OR REPLACE FUNCTION public.tz_story_items(p_author uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'media_path', s.media_path,
        'media_type', s.media_type,
        'caption', s.caption,
        'overlay', s.overlay,
        'kind', s.kind,
        'link_kind', s.link_kind,
        'link_id', s.link_id,
        'created_at', s.created_at,
        'expires_at', s.expires_at,
        'viewed', exists (
          select 1 from public.story_views v
          where v.story_id = s.id and v.viewer_id = p_me
        ),
        'view_count', case when p_author = p_me then (
          select count(*) from public.story_views v where v.story_id = s.id
        ) else null end
      )
      order by s.created_at asc
    ),
    '[]'::jsonb
  )
  from public.stories s
  where s.author_id = p_author
    and s.expires_at > now()
    and s.moderation_status = 'visible';
$function$;


drop function if exists public.story_create(text, text, text, jsonb, text, jsonb, jsonb);
CREATE OR REPLACE FUNCTION public.story_create(p_media_path text, p_media_type text, p_caption text DEFAULT NULL::text, p_overlay jsonb DEFAULT NULL::jsonb, p_kind text DEFAULT 'story'::text, p_location jsonb DEFAULT NULL::jsonb, p_map jsonb DEFAULT NULL::jsonb, p_link jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid     uuid := public.tz_require_uid();
  v_type    text := coalesce(nullif(trim(p_media_type), ''), 'image');
  v_kind    text := coalesce(nullif(trim(p_kind), ''), 'story');
  v_cap     text := nullif(trim(coalesce(p_caption, '')), '');
  v_overlay jsonb;
  v_text    text;
  v_x       double precision;
  v_y       double precision;
  v_id      uuid;
  v_count   integer;
  v_loc     jsonb := '{}'::jsonb;
  v_city    uuid;
  v_dist    bigint;
  v_hood    bigint;
  v_mlat    double precision;
  v_mlng    double precision;
  v_mlabel  text;
  v_link_kind text;
  v_link_id   uuid;
begin
  if v_type not in ('image', 'video') then
    raise exception 'invalid_media_type' using errcode = '22023';
  end if;
  if v_kind not in ('story', 'sipsak') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  if v_cap is not null and char_length(v_cap) > 200 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;

  if p_overlay is not null and jsonb_typeof(p_overlay) = 'object' then
    v_text := nullif(trim(coalesce(p_overlay ->> 'text', '')), '');
    begin
      v_x := (p_overlay ->> 'x')::double precision;
      v_y := (p_overlay ->> 'y')::double precision;
    exception when others then
      v_x := null;
      v_y := null;
    end;
    if v_text is not null
       and char_length(v_text) <= 200
       and v_x between 0 and 1
       and v_y between 0 and 1 then
      v_overlay := jsonb_build_object('text', v_text, 'x', v_x, 'y', v_y);
    end if;
  end if;

  -- Konum etiketi: {city_id} | {district_id} | {neighborhood_id}
  if p_location is not null and jsonb_typeof(p_location) = 'object' then
    begin
      v_city := nullif(p_location ->> 'city_id', '')::uuid;
    exception when others then v_city := null; end;
    begin
      v_dist := nullif(p_location ->> 'district_id', '')::bigint;
    exception when others then v_dist := null; end;
    begin
      v_hood := nullif(p_location ->> 'neighborhood_id', '')::bigint;
    exception when others then v_hood := null; end;
    v_loc := jsonb_strip_nulls(jsonb_build_object(
      'city_id', v_city, 'district_id', v_dist, 'neighborhood_id', v_hood));
    if v_loc = '{}'::jsonb then v_loc := null; end if;
  end if;

  -- Açık pin: {lat, lng, label}
  if p_map is not null and jsonb_typeof(p_map) = 'object' then
    begin
      v_mlat := (p_map ->> 'lat')::double precision;
      v_mlng := (p_map ->> 'lng')::double precision;
      v_mlabel := nullif(trim(coalesce(p_map ->> 'label', '')), '');
    exception when others then
      v_mlat := null; v_mlng := null; v_mlabel := null;
    end;
    if not (v_mlat between -90 and 90 and v_mlng between -180 and 180) then
      v_mlat := null; v_mlng := null; v_mlabel := null;
    end if;
  end if;

  -- Çocuk hesaplar konum paylaşamaz
  if public.safety_is_child_protected(v_uid) then
    v_loc := null; v_mlat := null; v_mlng := null; v_mlabel := null;
  end if;


  -- Paylaşım bağlantısı: {kind:'reel'|'post', id}
  if p_link is not null and jsonb_typeof(p_link) = 'object' then
    v_link_kind := nullif(trim(coalesce(p_link ->> 'kind', '')), '');
    begin
      v_link_id := nullif(p_link ->> 'id', '')::uuid;
    exception when others then
      v_link_id := null;
    end;
    if v_link_kind not in ('reel', 'post') or v_link_id is null then
      v_link_kind := null;
      v_link_id := null;
    elsif (v_link_kind = 'reel' and not public.can_view_reel(v_link_id))
       or (v_link_kind = 'post' and not public.can_view_post(v_link_id)) then
      raise exception 'link_unavailable' using errcode = '22023';
    end if;
  end if;

  perform public.tz_validate_media_path(p_media_path, v_uid);
  perform public.safety_check_rate('story_create', 30, interval '1 day');

  select count(*) into v_count
  from public.stories s
  where s.author_id = v_uid and s.expires_at > now() and s.moderation_status = 'visible';

  if v_count >= 20 then
    raise exception 'story_limit' using errcode = '22023';
  end if;

  insert into public.stories (author_id, media_path, media_type, caption, overlay, kind,
                              map_lat, map_lng, map_label, link_kind, link_id)
  values (v_uid, p_media_path, v_type, v_cap, v_overlay, v_kind,
          v_mlat, v_mlng, v_mlabel, v_link_kind, v_link_id)
  returning id into v_id;

  if v_loc is not null and v_kind = 'story' then
    insert into public.content_locations
      (content_type, content_id, city_id, district_id, neighborhood_id)
    select 'story', v_id, v_city, v_dist, v_hood;
  end if;

  return jsonb_build_object('id', v_id);
end;
$function$;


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
  v_share    jsonb;
  v_share_id uuid;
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


drop function if exists public.feed_share_post(uuid, text);
create or replace function public.feed_repost(p_post_id uuid, p_body text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_body   text := nullif(trim(coalesce(p_body, '')), '');
  v_source public.posts%rowtype;
  v_root   uuid;
  v_vis    text := 'public';
  v_id     uuid;
begin
  perform public.tz_require_supporter(v_uid);

  if not public.can_view_post(p_post_id) then
    raise exception 'content_unavailable' using errcode = '22023';
  end if;

  select * into v_source from public.posts where id = p_post_id;
  if v_source.id is null or v_source.author_id = v_uid then
    raise exception 'cannot_resha_re' using errcode = '22023';
  end if;
  if v_source.moderation_status <> 'visible' or v_source.archived_at is not null then
    raise exception 'content_unavailable' using errcode = '22023';
  end if;
  if v_body is not null and char_length(v_body) > 4000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  -- Çocuk hesaplar herkese açık paylaşım yapamaz (feed_create_post ile aynı kural).
  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  -- Zincir tek karede kalır: yeniden paylaşım her zaman kök gönderiye bağlanır.
  v_root := coalesce(v_source.repost_of_id, v_source.id);

  insert into public.posts (author_id, body, visibility, surface, repost_of_id, is_repost)
  values (v_uid, v_body, v_vis, 'feed', v_root, true)
  returning id into v_id;

  update public.posts set share_count = share_count + 1 where id = v_source.id;

  return public.tz_post_json(v_id, v_uid);
end;
$function$;

commit;
