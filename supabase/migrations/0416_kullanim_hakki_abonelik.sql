-- ---------------------------------------------------------------------------
-- 0416 — Abonelik kapsamı yeniden düzenleniyor: "kullanım hakkı"
--
--   * Bugünden itibaren TÜM hesaplara 30 günlük platform kullanım hakkı
--     tanımlanır; yeni kayıtlar da 30 gün ile başlar (0387 geri alındı).
--   * Abonelik yalnızca şu özellikleri kapsar:
--       - Mesajlaşma     (abonesiz: günde 100 mesaj sınırı)
--       - Görüntülü/sesli arama  (call_start — zaten kapılı)
--       - "Ben Buradayım"        (activity_create + activity_join)
--       - Tanışma                (tanis_candidates)
--       - Sesli oda (Konsey)     (konsey_join)
--   * Diğer yazma yolları (gönderi, yorum, repost, reels, hikâye yanıtı)
--     abonelikten çıkarıldı: ilgili fonksiyonlardaki tz_require_supporter
--     çağrıları kaldırıldı.
--   * Deneme hatırlatma metinleri "kullanım hakkı" diline çevrildi.
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Herkese 30 günlük kullanım hakkı (bugünden başlayarak)
-- ---------------------------------------------------------------------------

update public.profiles
   set supporter_expires_at = greatest(
         coalesce(supporter_expires_at, '-infinity'::timestamptz),
         now() + interval '30 days'
       ),
       trial_started_at = coalesce(trial_started_at, now()),
       trial_ends_at = greatest(
         coalesce(trial_ends_at, '-infinity'::timestamptz),
         now() + interval '30 days'
       ),
       trial_3d_notified_at = null,
       trial_1d_notified_at = null
 where account_status <> 'deleted';

-- ---------------------------------------------------------------------------
-- 2. Yeni kayıtlar 30 günlük kullanım hakkıyla başlar (0387 geri alındı)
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
    now(), now() + interval '30 days', now() + interval '30 days'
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
-- 3. Kullanım hakkı bitiş bildirimleri (metinler güncellendi)
-- ---------------------------------------------------------------------------

create or replace function public.supporter_trial_notices()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row     record;
  v_sent    integer := 0;
  v_days    integer;
begin
  for v_row in
    select p.id, p.trial_ends_at
    from public.profiles p
    where p.trial_ends_at is not null
      and p.trial_ends_at > now()
      and p.trial_ends_at <= now() + interval '3 days'
      and p.account_status = 'active'
      and not exists (
        select 1 from public.premium_subscriptions s
        where s.user_id = p.id
          and s.status in ('active', 'past_due', 'canceled')
          and s.current_period_end > now()
      )
  loop
    v_days := greatest(1, ceil(extract(epoch from (v_row.trial_ends_at - now())) / 86400))::int;

    if v_days <= 1 and v_row.trial_1d_notified_at is null then
      perform public.tz_notify(
        v_row.id, null, 'system',
        'Platform kullanım hakkınız yarın bitiyor',
        'Kullanım hakkınız dolduğunda mesajlaşma günde 100 mesajla sınırlanır; görüntülü/sesli arama, Ben Buradayım, Tanışma ve sesli odalar kapanır. Sınırsız erişim için Destekçi aboneliğinizi başlatabilirsiniz.',
        'subscription', v_row.id::text, '/subscription'
      );
      update public.profiles set trial_1d_notified_at = now() where id = v_row.id;
      v_sent := v_sent + 1;
    elsif v_days <= 3 and v_row.trial_3d_notified_at is null then
      perform public.tz_notify(
        v_row.id, null, 'system',
        'Platform kullanım hakkınızın bitmesine 3 gün kaldı',
        'Kullanım hakkınız dolduğunda tüm özellikleri kullanmaya devam etmek için Trabzone Destekçisi aboneliğinizi başlatabilirsiniz.',
        'subscription', v_row.id::text, '/subscription'
      );
      update public.profiles set trial_3d_notified_at = now() where id = v_row.id;
      v_sent := v_sent + 1;
    end if;
  end loop;

  return v_sent;
end;
$$;

revoke all on function public.supporter_trial_notices() from public, anon, authenticated;
grant execute on function public.supporter_trial_notices() to service_role;

-- ---------------------------------------------------------------------------
-- 4. Abonelik kapsamı dışına çıkan yazma yolları — kapı kaldırıldı
-- ---------------------------------------------------------------------------

-- feed_create_post (kaynak: 0385_post_body_4000.sql)
create or replace function public.feed_create_post(
  p_body       text default null,
  p_media      jsonb default '[]'::jsonb,
  p_visibility text default 'public',
  p_city       text default null,
  p_topics     uuid[] default null,
  p_location   jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  v_wave     jsonb;
  v_index    integer := 0;
  v_loc_kind text;
  v_loc_id   bigint;
begin
  if v_vis not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 4000 then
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
    p_location := null;
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  insert into public.posts (author_id, body, visibility, city)
  values (v_uid, v_body, v_vis, nullif(trim(coalesce(p_city, '')), ''))
  returning id into v_post_id;

  for v_item in select * from jsonb_array_elements(v_media)
  loop
    v_type := v_item ->> 'media_type';
    if v_type not in ('image', 'video', 'audio') then
      raise exception 'invalid_media_type' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_item ->> 'storage_path', v_uid);

    v_thumb := nullif(trim(coalesce(v_item ->> 'thumbnail_path', '')), '');
    if v_thumb is not null then
      perform public.tz_validate_media_path(v_thumb, v_uid);
    end if;

    -- Dalga biçimi yalnızca sesli gönderilerde anlamlıdır; dizi değilse yok sayılır.
    v_wave := case
      when jsonb_typeof(v_item -> 'waveform') = 'array'
        then v_item -> 'waveform'
      else null
    end;
    if v_wave is not null and jsonb_array_length(v_wave) > 200 then
      v_wave := null;
    end if;

    insert into public.post_media (
      post_id, storage_path, thumbnail_path, media_type, width, height, duration_ms, sort_order, waveform
    )
    values (
      v_post_id,
      v_item ->> 'storage_path',
      v_thumb,
      v_type,
      nullif(v_item ->> 'width', '')::integer,
      nullif(v_item ->> 'height', '')::integer,
      nullif(v_item ->> 'duration_ms', '')::integer,
      v_index,
      v_wave
    );

    v_index := v_index + 1;
  end loop;

  -- Konu kategorileri: en fazla 3 aktif kategori.
  insert into public.content_categories (category_id, content_type, content_id)
  select c.id, 'post', v_post_id
  from public.tag_categories c
  where c.id = any (coalesce(p_topics, '{}'::uuid[]))
    and c.is_active
  limit 3;

  -- Konum etiketi: {"kind":"district"|"neighborhood"|"city","id":<no>}
  if jsonb_typeof(coalesce(p_location, 'null'::jsonb)) = 'object' then
    v_loc_kind := p_location ->> 'kind';
    begin
      v_loc_id := nullif(p_location ->> 'id', '')::bigint;
    exception when others then
      v_loc_id := null;
    end;

    if v_loc_kind = 'city' then
      begin
        if exists (select 1 from public.cities c where c.id = (p_location ->> 'id')::uuid) then
          insert into public.content_locations (content_type, content_id, city_id)
          values ('post', v_post_id, (p_location ->> 'id')::uuid);
        end if;
      exception when others then null;
      end;
    elsif v_loc_id is not null then
      if v_loc_kind = 'district' and exists (select 1 from public.districts d where d.id = v_loc_id) then
        insert into public.content_locations (content_type, content_id, district_id)
        values ('post', v_post_id, v_loc_id);
      elsif v_loc_kind = 'neighborhood' and exists (select 1 from public.neighborhoods n where n.id = v_loc_id) then
        insert into public.content_locations (content_type, content_id, neighborhood_id)
        values ('post', v_post_id, v_loc_id);
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_post_id);
end;
$$;

-- feed_add_comment (kaynak: 0311_notification_text_encoding_fix.sql)
create or replace function public.feed_add_comment(p_post_id uuid, p_body text, p_parent uuid DEFAULT NULL::uuid)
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

-- reel_add_comment (kaynak: 0311_notification_text_encoding_fix.sql)
create or replace function public.reel_add_comment(p_reel_id uuid, p_body text)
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

-- reel_create (kaynak: 0311_notification_text_encoding_fix.sql)
create or replace function public.reel_create(p_video_path text, p_cover_path text DEFAULT NULL::text, p_caption text DEFAULT NULL::text, p_audio_title text DEFAULT NULL::text, p_duration_ms integer DEFAULT NULL::integer, p_width integer DEFAULT NULL::integer, p_height integer DEFAULT NULL::integer)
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

-- feed_repost (kaynak: 0388_inapp_share.sql)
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

-- story_reply (kaynak: 0395_story_reply_media.sql)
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

-- comment_add (kaynak: 0366_community_notifications.sql)
create or replace function public.comment_add(p_content_type text, p_content_id uuid, p_body text, p_parent uuid DEFAULT NULL::uuid, p_media jsonb DEFAULT '[]'::jsonb)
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
  v_surface    text := 'feed';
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
  if v_type = 'match' then
    return public.sports_comment_add(p_content_id, p_body, p_parent, p_media, v_uid);
  end if;

  if v_type not in ('post', 'reel') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  -- 0416: yorumlar artık tüm yüzeylerde ücretsiz; v_surface yalnızca
  -- bildirim türü için okunur.
  if v_type = 'post' then
    select p.author_id, p.comments_locked, coalesce(p.surface, 'feed')
      into v_owner, v_locked, v_surface
    from public.posts p where p.id = p_content_id;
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
      (case when v_surface = 'community' then 'community' else 'comment' end),
      coalesce(v_actor, 'Yeni yorum'),
      left(coalesce(v_body, 'Medya'), 120),
      v_type,
      p_content_id::text,
      v_route || '?comment=' || v_id::text
    );
  end if;

  -- Yanıt bildirimi `comment` türüyle gönderilir: `comment_reply` notifications_kind_check
  -- listesinde olmadığından önceki sürümde yanıt eklemek hata veriyordu.
  if v_parent_author is not null and v_parent_author <> v_uid and v_parent_author <> v_owner then
    perform public.tz_notify(
      v_parent_author,
      v_uid,
      (case when v_surface = 'community' then 'community' else 'comment' end),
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

-- ---------------------------------------------------------------------------
-- 5. Mesajlaşma: abonesiz kullanıcı günde 100 mesaj gönderebilir
-- ---------------------------------------------------------------------------

-- chat_send_message (kaynak: 0388_inapp_share.sql)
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
  if not public.tz_is_supporter(v_uid) then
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
-- 6. Abonelik kapsamına giren özellikler — kapı eklendi
-- ---------------------------------------------------------------------------

-- activity_create (kaynak: 0272_activity_permanent.sql)
create or replace function public.activity_create(
  p_items           jsonb,
  p_body            text default null,
  p_media           jsonb default '[]'::jsonb,
  p_visibility      text default 'public',
  p_place_label     text default null,
  p_place_lat       double precision default null,
  p_place_lng       double precision default null,
  p_share_location  boolean default false,
  p_duration_minutes integer default 180,
  p_place_id        uuid default null,
  p_hide_profile    boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_post_id  uuid;
  v_duration integer := p_duration_minutes;
  v_label    text := nullif(trim(coalesce(p_place_label, '')), '');
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_lat      double precision;
  v_lng      double precision;
  v_place    public.places%rowtype;
  v_expires  timestamptz;
begin
  perform public.tz_require_supporter(v_uid);
  perform public.activity_validate_items(p_items);

  -- null süre = süresiz aktivite; sayısal değerler izinli listeyle sınırlı.
  if v_duration is not null and v_duration not in (60, 180, 360, 720, 1440) then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('activity_create', 8, interval '1 day');

  -- Mekân kaydı: yalnızca yayınlanmış işletmeler bağlanabilir; ad/koordinat
  -- işletmeden gelir (kullanıcı konumu değil).
  if p_place_id is not null then
    select * into v_place
      from public.places
     where id = p_place_id and status = 'published';
    if not found then
      raise exception 'place_not_found' using errcode = 'P0002';
    end if;
    v_label := coalesce(v_label, v_place.name);
    v_lat := v_place.lat;
    v_lng := v_place.lng;
  end if;

  -- Açıklama opsiyoneldir: boş bırakılırsa gönderi gövdesi aktivite
  -- öğelerinden üretilir; feed boş gövde kabul etmez.
  if v_body is null
     and coalesce(jsonb_array_length(coalesce(p_media, '[]'::jsonb)), 0) = 0 then
    select string_agg(
             trim(concat_ws(' ', it ->> 'emoji', it ->> 'label')),
             ' · '
           )
      into v_body
      from jsonb_array_elements(p_items) it;
  end if;

  -- Canlı konum yalnızca açık rıza ile ve mekân seçilmediyse; işletme
  -- koordinatı kamusal bilgi olduğundan rıza gerektirmez.
  if v_place.id is null
     and coalesce(p_share_location, false) and p_place_lat is not null and p_place_lng is not null
     and p_place_lat between -90 and 90 and p_place_lng between -180 and 180 then
    v_lat := round(p_place_lat::numeric, 3)::double precision;
    v_lng := round(p_place_lng::numeric, 3)::double precision;
  elsif v_place.id is null then
    v_lat := null;
    v_lng := null;
  end if;

  -- Kullanıcı başına tek aktif aktivite: eskisi otomatik sonlanır.
  update public.activities
     set ended_at = now()
   where user_id = v_uid and ended_at is null;

  v_post_id := (public.feed_create_post(v_body, coalesce(p_media, '[]'::jsonb),
                                        coalesce(p_visibility, 'public'), v_label) ->> 'id')::uuid;

  -- Süresiz aktivitede expires_at uzak geleceğe yazılır; mevcut tüm
  -- `expires_at > now()` filtreleri değişmeden çalışmaya devam eder.
  v_expires := case
    when v_duration is null then now() + interval '100 years'
    else now() + make_interval(mins => v_duration)
  end;

  insert into public.activities (
    post_id, user_id, items, place_label, place_id, place_lat, place_lng,
    share_location, duration_minutes, expires_at, hide_from_profile
  )
  values (
    v_post_id, v_uid, p_items, left(v_label, 120), v_place.id, v_lat, v_lng,
    coalesce(p_share_location, false), v_duration, v_expires,
    coalesce(p_hide_profile, false)
  );

  perform public.safety_log_activity(v_uid, 'activity.created',
    jsonb_build_object('post_id', v_post_id, 'duration', v_duration), 'app');

  return jsonb_build_object(
    'id', v_post_id,
    'post_id', v_post_id,
    'expires_at', v_expires,
    'duration_minutes', v_duration
  );
end;
$$;

-- activity_join (kaynak: 0265_activity_now.sql)
create or replace function public.activity_join(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_a   public.activities%rowtype;
  v_vis text;
  v_status text;
begin
  perform public.tz_require_supporter(v_uid);
  select a.* into v_a
    from public.activities a
   where a.post_id = p_post_id;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select p.visibility into v_vis
    from public.posts p
   where p.id = p_post_id;

  if v_a.user_id = v_uid then
    raise exception 'own_activity' using errcode = '22023';
  end if;

  if v_a.ended_at is not null or v_a.expires_at <= now() then
    raise exception 'activity_ended' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, v_a.user_id) or public.is_blocked(v_a.user_id, v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_vis = 'followers' and not public.is_following(v_a.user_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  perform public.safety_check_rate('activity_join', 20, interval '1 day');

  -- Bekleyen istek varsa dokunma; declined/cancelled istekler yeniden açılır.
  select status into v_status
    from public.activity_join_requests
   where activity_post_id = p_post_id and requester_id = v_uid;

  if v_status = 'pending' or v_status = 'accepted' then
    return jsonb_build_object('status', v_status, 'post_id', p_post_id);
  end if;

  insert into public.activity_join_requests (activity_post_id, requester_id, status)
  values (p_post_id, v_uid, 'pending')
  on conflict (activity_post_id, requester_id)
  do update set status = 'pending', created_at = now(), responded_at = null;

  perform public.safety_notify(
    v_a.user_id, 'activity_join_request', 'Aktivitene katılım isteği',
    'Bir kullanıcı aktivitene katılmak istiyor. İsteği Başvurularından yönetebilirsin.',
    'activity', p_post_id::text
  );

  return jsonb_build_object('status', 'pending', 'post_id', p_post_id);
end
$$;

-- tanis_candidates (kaynak: 0408_tanis_match.sql)
create or replace function public.tanis_candidates(
  p_gender text default 'any',
  p_pool   integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_gender text := case coalesce(p_gender, 'any')
                     when 'female' then 'female'
                     when 'male' then 'male'
                     else 'any'
                   end;
  v_pool   integer := least(greatest(coalesce(p_pool, 60), 10), 100);
begin
  perform public.tz_require_supporter(v_uid);
  return jsonb_build_object('items', coalesce((
    with my_friends as materialized (
      select case when r.sender_id = v_uid then r.receiver_id else r.sender_id end as fid
      from public.friend_requests r
      where r.status = 'accepted'
        and (r.sender_id = v_uid or r.receiver_id = v_uid)
    ),
    pool as (
      select
        p.id, p.username, p.first_name, p.last_name, p.bio, p.avatar_path,
        p.is_verified, p.followers_count, p.created_at,
        case when coalesce(s.show_city, true) then p.city else null end as city_visible,
        coalesce(s.profile_visibility, 'public') as visibility
      from public.profiles p
        left join public.profile_settings s on s.user_id = p.id
        left join public.profile_private pp on pp.user_id = p.id
      where p.id <> v_uid
        and p.account_status = 'active'
        and p.onboarding_completed
        and coalesce(s.discoverable, true)
        and not public.is_blocked(v_uid, p.id)
        -- Cinsiyet filtresi: 'any' herkesi kapsar (cinsiyet belirtmeyenler
        -- dahil); aksi halde yalnızca eşleşen cinsiyet listelenir.
        and (v_gender = 'any' or pp.gender = v_gender)
        and not exists (
          select 1 from public.user_follows f
          where f.follower_id = v_uid and f.following_id = p.id
        )
        and not exists (
          select 1 from public.friend_requests r
          where r.status = 'accepted'
            and ((r.sender_id = v_uid and r.receiver_id = p.id)
              or (r.sender_id = p.id and r.receiver_id = v_uid))
        )
      order by p.followers_count desc, p.created_at desc
      limit v_pool * 4
    ),
    scored as (
      select
        pool.*,
        (
          select count(*)::int
          from (
            select case when r.sender_id = pool.id then r.receiver_id else r.sender_id end as fid
            from public.friend_requests r
            where r.status = 'accepted'
              and (r.sender_id = pool.id or r.receiver_id = pool.id)
          ) cf
          join my_friends mf on mf.fid = cf.fid
        ) as mutual_count
      from pool
    ),
    ranked as (
      select * from scored
      order by mutual_count desc, followers_count desc, username asc
      limit v_pool
    ),
    decorated as (
      select
        x.*,
        coalesce(m.mutuals, '[]'::jsonb) as mutuals
      from ranked x
      left join lateral (
        select jsonb_agg(t.item) as mutuals
        from (
          select jsonb_build_object(
            'username', fp.username,
            'first_name', fp.first_name,
            'last_name', fp.last_name,
            'avatar_path', fp.avatar_path,
            'is_verified', coalesce(fp.is_verified, false)
          ) as item
          from (
            select case when r.sender_id = x.id then r.receiver_id else r.sender_id end as fid
            from public.friend_requests r
            where r.status = 'accepted'
              and (r.sender_id = x.id or r.receiver_id = x.id)
          ) cf
          join my_friends mf on mf.fid = cf.fid
          join public.profiles fp on fp.id = cf.fid
          where fp.account_status = 'active'
            and not public.is_blocked(v_uid, fp.id)
          order by fp.followers_count desc, fp.username asc
          limit 3
        ) t
      ) m on true
    )
    select jsonb_agg(
      jsonb_build_object(
        'id', x.id,
        'username', x.username,
        'first_name', x.first_name,
        'last_name', x.last_name,
        'bio', x.bio,
        'city', x.city_visible,
        'avatar_path', x.avatar_path,
        'is_verified', coalesce(x.is_verified, false),
        'is_supporter', public.tz_is_supporter(x.id),
        'is_founder', public.tz_is_founder(x.id),
        'followers_count', x.followers_count,
        'mutual_count', x.mutual_count,
        'mutuals', x.mutuals,
        'created_at', x.created_at,
        'is_following', false,
        'profile_visibility', x.visibility
      )
      order by x.mutual_count desc, x.followers_count desc, x.username asc
    )
    from decorated x
  ), '[]'::jsonb));
end;
$$;

-- konsey_join (kaynak: 0341_konsey.sql)
create or replace function public.konsey_join()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.konsey_members;
begin
  perform public.tz_require_supporter(v_uid);
  if exists (
    select 1 from public.konsey_bans b
    where b.user_id = v_uid
      and b.kind = 'join'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'konsey_banned' using errcode = 'P0001';
  end if;

  insert into public.konsey_members (user_id, joined_at, last_seen)
  values (v_uid, now(), now())
  on conflict (user_id) do update
    set last_seen = excluded.last_seen
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

commit;
