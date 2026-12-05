-- 0366: Topluluk Masası bildirimleri
--
--   • notifications.kind: 'community' (masadaki yorum/yanıt) ve
--     'community_post' (yeni paylaşım — herkese + yetkililere) eklendi.
--   • comment_add: hedef gönderi community ise bildirim 'community' türüyle
--     düşer; böylece masa bildirimleri 'comment' bayrağından bağımsız tek
--     anahtarla (muted_kinds) açılıp kapanır.
--   • community_post_create: paylaşım herkese 'community_post' bildirimi
--     yayınlar (sessize alanlar hariç, yetkililer daima görür).
--   • push_enqueue_from_notification: 'community_post' push'a GİRMEZ —
--     fan-out bildirimi cihaz push'u spam'ine dönüşmesin diye yalnızca
--     uygulama içi listede görünür. 'community' (yorum/yanıt) hedefli
--     olduğundan normal push akışını kullanır.
--   • community_notify_set: masa bildirim anahtarı (aç/kapa) — muted_kinds
--     içine 'community' + 'community_post' ekler/çıkarır. Varsayılan AÇIK.

begin;

-- ---------------------------------------------------------------------------
-- 1. Bildirim türü CHECK listesi (0345 listesi + community türleri)
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow', 'like', 'comment', 'message', 'group_invite', 'order',
  'market_message', 'support', 'security', 'system', 'mention', 'tag',
  'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
  'pharmacy', 'earthquake', 'sports',
  'accommodation_reservation', 'accommodation_message', 'accommodation_review',
  'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
  'admin_new_user', 'admin_daily_signups',
  'new_member', 'new_member_digest',
  'live_invite', 'live_request', 'live_accept',
  'community', 'community_post',
  -- Eski ses odası bildirim satırları tabloda duruyor; kaldırılan özellik
  -- geri gelmese de mevcut verileri bozmamak için listede tutulur.
  'room_invite', 'room_request', 'room_accept', 'room_cohost',
  'room_started', 'room_speaker', 'room_join'
));

-- ---------------------------------------------------------------------------
-- 2. push_enqueue_from_notification — 0244 gövdesi; tek fark: community_post
--    push kuyruğuna girmez (fan-out, herkes → spam olurdu)
-- ---------------------------------------------------------------------------
create or replace function public.push_enqueue_from_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefs     public.notification_preferences%rowtype;
  v_has_prefs boolean;
  v_settings  public.push_settings%rowtype;
  v_suppress  text;
  v_priority  smallint;
  v_hour      integer;
  v_recent    integer;
  v_cap       integer;
  v_inserted  integer;
begin
  -- Deprem ve maç bildirimlerinin kendi teslimat hatları vardır.
  -- community_post herkese yayılır (fan-out); cihaz push'u spam olur —
  -- yalnızca uygulama içi bildirim listesine düşer.
  if new.kind is null or new.kind in ('earthquake', 'sports', 'community_post') then
    return new;
  end if;

  select * into v_prefs from public.notification_preferences where user_id = new.user_id;
  v_has_prefs := found;

  if v_has_prefs and not v_prefs.push_enabled then
    return new;
  end if;

  if v_has_prefs and new.kind = any (coalesce(v_prefs.muted_kinds, '{}'::text[])) then
    return new;
  end if;

  if v_has_prefs then
    if (new.kind = 'like' and not coalesce(v_prefs.likes, true))
       or (new.kind in ('comment', 'mention') and not coalesce(v_prefs.comments, true))
       or (new.kind in ('follow', 'group_invite') and not coalesce(v_prefs.follows, true))
       or (new.kind in ('message', 'market_message', 'accommodation_message')
           and not coalesce(v_prefs.messages, true))
       or (new.kind in ('order', 'accommodation_reservation', 'accommodation_property')
           and not coalesce(v_prefs.orders, true))
       or (new.kind = 'support' and not coalesce(v_prefs.support, true)) then
      return new;
    end if;
  end if;

  if new.kind in ('like', 'follow') and new.entity_id is not null then
    if exists (
      select 1
        from public.push_deliveries d
        join public.notifications n on n.id = d.notification_id
       where d.user_id = new.user_id
         and n.kind = new.kind
         and n.entity_id = new.entity_id
         and d.created_at > now() - interval '45 seconds'
    ) then
      v_suppress := 'coalesced';
    end if;
  end if;

  if v_suppress is null
     and new.kind not in ('security', 'message', 'market_message', 'accommodation_message',
                          'admin_new_user', 'admin_daily_signups') then
    select * into v_settings from public.push_settings where id = 1;
    v_cap := coalesce(v_settings.daily_cap, 120);
    if v_cap > 0 then
      select count(distinct d.notification_id) into v_recent
        from public.push_deliveries d
       where d.user_id = new.user_id
         and d.created_at > now() - interval '24 hours'
         and d.status not in ('suppressed', 'expired');
      if v_recent >= v_cap then
        v_suppress := 'daily_cap';
      end if;
    end if;
  end if;

  if v_suppress is null
     and v_has_prefs
     and v_prefs.quiet_hours_enabled
     and new.kind not in ('security', 'admin_new_user', 'admin_daily_signups') then
    v_hour := extract(hour from now() at time zone 'Europe/Istanbul')::integer;
    if (v_prefs.quiet_start_hour < v_prefs.quiet_end_hour
          and v_hour >= v_prefs.quiet_start_hour and v_hour < v_prefs.quiet_end_hour)
       or (v_prefs.quiet_start_hour > v_prefs.quiet_end_hour
          and (v_hour >= v_prefs.quiet_start_hour or v_hour < v_prefs.quiet_end_hour)) then
      v_suppress := 'quiet_hours';
    end if;
  end if;

  v_priority := case
    when new.kind = 'security' then 1::smallint
    when new.kind in ('order', 'support', 'system', 'pharmacy', 'ride',
                      'accommodation_property', 'accommodation_reservation',
                      'admin_new_user', 'admin_daily_signups') then 3::smallint
    when new.kind in ('message', 'market_message', 'accommodation_message',
                      'mention', 'group_invite') then 4::smallint
    else 4::smallint
  end;

  insert into public.push_deliveries (notification_id, user_id, device_id, status, priority, suppressed_reason)
  select new.id, new.user_id, d.id,
         case when v_suppress is null then 'pending' else 'suppressed' end,
         v_priority, v_suppress
    from public.user_devices d
   where d.user_id = new.user_id
     and d.push_token is not null
     and d.invalidated_at is null
     and d.notifications_enabled
     and (d.social_enabled
          or new.kind not in ('like', 'comment', 'follow', 'mention', 'group_invite'))
  on conflict (notification_id, device_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted > 0 and v_suppress is null then
    perform public.push_kick('notification');
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. comment_add — 0365 gövdesi; tek fark: community gönderisinde bildirim
--    türü 'comment' yerine 'community'
-- ---------------------------------------------------------------------------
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
    perform public.tz_require_supporter(v_uid);
    return public.sports_comment_add(p_content_id, p_body, p_parent, p_media, v_uid);
  end if;

  if v_type not in ('post', 'reel') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  -- Hedef gönderi topluluk yüzeyindeyse destekçi şartı aranmaz.
  if v_type = 'post' then
    select p.author_id, p.comments_locked, coalesce(p.surface, 'feed')
      into v_owner, v_locked, v_surface
    from public.posts p where p.id = p_content_id;
  end if;

  if v_surface <> 'community' then
    perform public.tz_require_supporter(v_uid);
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
-- 4. community_post_create — 0365 gövdesi; ek: genel paylaşım bildirimi
--    (fan-out) — sessize almamış herkese + yetkililere
-- ---------------------------------------------------------------------------
create or replace function public.community_post_create(
  p_body  text  default null,
  p_media jsonb default '[]'::jsonb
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
  v_item     jsonb;
  v_count    integer := 0;
  v_post_id  uuid;
  v_type     text;
  v_thumb    text;
  v_index    integer := 0;
  v_author   text;
  v_title    text;
begin
  -- Kısıtlı (çocuk) hesaplar ortak alana herkese açık içerik yazamaz.
  if public.safety_is_child_protected(v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(v_media);
  if v_count > 4 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  if v_body is null and v_count = 0 then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  insert into public.posts (author_id, body, visibility, city, surface)
  values (v_uid, v_body, 'public', null, 'community')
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

  -- Genel paylaşım bildirimi: sessize almamış tüm kullanıcılara + yetkililere
  -- (yetkili sessize almış olsa bile görür). Uygulama içi; push kuyruğuna
  -- girmez (push_enqueue_from_notification 'community_post' türünü atlar).
  select pr.username into v_author
    from public.profiles pr
   where pr.id = v_uid;
  v_title := coalesce(v_author, 'Bir kullanıcı') || ' Topluluk Masası''nda paylaştı';

  insert into public.notifications (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  select p.id,
         v_uid,
         'community_post',
         left(v_title, 160),
         left(coalesce(v_body, 'Yeni paylaşımı görmek için masaya göz at.'), 400),
         'post',
         v_post_id::text,
         '/topluluk-masasi'
    from public.profiles p
   where p.id <> v_uid
     and p.account_status in ('active', 'restricted')
     and not public.is_blocked(p.id, v_uid)
     and (
       public.tz_is_staff(p.id)
       or not exists (
         select 1
           from public.notification_preferences np
          where np.user_id = p.id
            and np.muted_kinds && array['community', 'community_post']::text[]
       )
     );

  return jsonb_build_object('id', v_post_id);
end;
$$;


-- ---------------------------------------------------------------------------
-- 5. community_notify_set — masa bildirim anahtarı (aç/kapa)
--    Kapalıyken muted_kinds içine 'community' ve 'community_post' yazılır;
--    tz_notify, push kuyruğu ve notifications_list zaten bu diziye bakar.
-- ---------------------------------------------------------------------------
create or replace function public.community_notify_set(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_kinds constant text[] := array['community', 'community_post'];
begin
  insert into public.notification_preferences (user_id)
  values (v_uid)
  on conflict (user_id) do nothing;

  if p_enabled then
    update public.notification_preferences
       set muted_kinds = coalesce((
             select array_agg(k)
               from unnest(muted_kinds) as k
              where k <> all (v_kinds)
           ), '{}'::text[]),
           updated_at = now()
     where user_id = v_uid;
  else
    update public.notification_preferences
       set muted_kinds = (
             select coalesce(array_agg(distinct k), '{}'::text[])
               from (
                 select unnest(muted_kinds)
                 union
                 select unnest(v_kinds)
               ) as k
           ),
           updated_at = now()
     where user_id = v_uid;
  end if;

  return jsonb_build_object('enabled', p_enabled);
end;
$$;

revoke all on function public.community_notify_set(boolean) from public, anon;
grant execute on function public.community_notify_set(boolean) to authenticated;

notify pgrst, 'reload schema';

commit;
