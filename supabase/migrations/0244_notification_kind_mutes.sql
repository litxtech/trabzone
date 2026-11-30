-- ---------------------------------------------------------------------------
-- 0244 — Bildirim türü bazlı sessize alma (uygulama geneli)
--
-- Kullanıcı Bildirimler sayfasındaki "Bildirim ayarları" düğmesinden her
-- bildirim türünü tek tek açıp kapatabilir. Tercih `muted_kinds` dizisinde
-- tutulur ve üç yerde birden uygulanır:
--
--   1. `tz_notify` — yeni bildirim hiç yazılmaz.
--   2. `push_enqueue_from_notification` — push kuyruğa girmez.
--   3. `notifications_list` / `notifications_unread_count` — eski kayıtlar da
--      listede ve rozet sayısında görünmez.
--
-- Eski altı kategori anahtarı (likes/comments/follows/messages/orders/support)
-- korunur; iki istemci sürümü aynı tercihi bozmadan kullanabilsin diye
-- `muted_kinds` ile senkronlanır.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Sütun ve mevcut tercihlerin geriye dönük doldurulması
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'notification_preferences'
       and column_name = 'muted_kinds'
  ) then
    alter table public.notification_preferences
      add column muted_kinds text[] not null default '{}'::text[];

    update public.notification_preferences np
       set muted_kinds = coalesce((
         select array_agg(distinct k)
           from unnest(array[
             case when not np.likes then 'like' end,
             case when not np.comments then 'comment' end,
             case when not np.comments then 'mention' end,
             case when not np.follows then 'follow' end,
             case when not np.follows then 'group_invite' end,
             case when not np.messages then 'message' end,
             case when not np.messages then 'market_message' end,
             case when not np.messages then 'accommodation_message' end,
             case when not np.orders then 'order' end,
             case when not np.orders then 'accommodation_reservation' end,
             case when not np.orders then 'accommodation_property' end,
             case when not np.support then 'support' end
           ]) as k
          where k is not null
       ), '{}'::text[]);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Geçerli bildirim türleri
-- ---------------------------------------------------------------------------
create or replace function public.notification_kind_is_valid(p_kind text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_kind = any (array[
    'follow', 'like', 'comment', 'message', 'group_invite', 'order',
    'market_message', 'support', 'security', 'system', 'mention',
    'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
    'pharmacy', 'earthquake', 'sports',
    'accommodation_reservation', 'accommodation_message', 'accommodation_review',
    'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
    'admin_new_user', 'admin_daily_signups'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Tercihleri oku
-- ---------------------------------------------------------------------------
create or replace function public.notification_prefs_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  p public.notification_preferences;
begin
  select * into p from public.notification_preferences where user_id = v_uid;
  return jsonb_build_object(
    'saved', p.user_id is not null,
    'push_enabled', coalesce(p.push_enabled, true),
    'sound_enabled', coalesce(p.sound_enabled, true),
    'quiet_hours_enabled', coalesce(p.quiet_hours_enabled, false),
    'quiet_start_hour', coalesce(p.quiet_start_hour, 23),
    'quiet_end_hour', coalesce(p.quiet_end_hour, 8),
    'likes', coalesce(p.likes, true),
    'comments', coalesce(p.comments, true),
    'follows', coalesce(p.follows, true),
    'messages', coalesce(p.messages, true),
    'orders', coalesce(p.orders, true),
    'support', coalesce(p.support, true),
    'muted_kinds', to_jsonb(coalesce(p.muted_kinds, '{}'::text[])),
    'devices', coalesce((
      select jsonb_agg(jsonb_build_object(
               'platform', d.platform,
               'app_version', d.app_version,
               'os_version', d.os_version,
               'last_seen_at', d.last_seen_at))
        from public.user_devices d
       where d.user_id = v_uid
         and d.push_token is not null
         and d.invalidated_at is null
         and d.notifications_enabled
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Tercihleri kaydet
--
-- Yeni istemci `muted_kinds` gönderir ve eski kategori anahtarları bu diziden
-- türetilir. Eski istemci yalnızca kategori anahtarlarını gönderirse dizi
-- korunur; yalnızca ilgili kategori türleri açılır/kapanır.
-- ---------------------------------------------------------------------------
create or replace function public.notification_prefs_set(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_start    integer := coalesce((p_payload->>'quiet_start_hour')::integer, 23);
  v_end      integer := coalesce((p_payload->>'quiet_end_hour')::integer, 8);
  v_existing public.notification_preferences%rowtype;
  v_muted    text[] := '{}'::text[];
  v_likes    boolean;
  v_comments boolean;
  v_follows  boolean;
  v_messages boolean;
  v_orders   boolean;
  v_support  boolean;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  if v_start not between 0 and 23 or v_end not between 0 and 23 then
    raise exception 'invalid_quiet_hours' using errcode = '22023';
  end if;

  perform public.earthquake_rate_check('notification_prefs_set', 30, 600);

  select * into v_existing from public.notification_preferences where user_id = v_uid;
  v_muted := coalesce(v_existing.muted_kinds, '{}'::text[]);

  if p_payload ? 'muted_kinds' then
    if jsonb_typeof(p_payload->'muted_kinds') <> 'array' then
      raise exception 'invalid_muted_kinds' using errcode = '22023';
    end if;

    select coalesce(array_agg(distinct value order by value), '{}'::text[])
      into v_muted
      from jsonb_array_elements_text(p_payload->'muted_kinds') as t(value);

    if exists (
      select 1 from unnest(v_muted) as k
       where not public.notification_kind_is_valid(k)
    ) then
      raise exception 'invalid_muted_kind' using errcode = '22023';
    end if;

    -- Güvenlik ve yönetici bildirimleri kapatılamaz.
    v_muted := array(
      select k
        from unnest(v_muted) as k
       where k not in ('security', 'live_news_moderation',
                       'admin_new_user', 'admin_daily_signups')
    );

    v_likes    := not ('like' = any (v_muted));
    v_comments := not ('comment' = any (v_muted) and 'mention' = any (v_muted));
    v_follows  := not ('follow' = any (v_muted) and 'group_invite' = any (v_muted));
    v_messages := not ('message' = any (v_muted)
                       and 'market_message' = any (v_muted)
                       and 'accommodation_message' = any (v_muted));
    v_orders   := not ('order' = any (v_muted)
                       and 'accommodation_reservation' = any (v_muted)
                       and 'accommodation_property' = any (v_muted));
    v_support  := not ('support' = any (v_muted));
  else
    v_likes    := coalesce((p_payload->>'likes')::boolean, true);
    v_comments := coalesce((p_payload->>'comments')::boolean, true);
    v_follows  := coalesce((p_payload->>'follows')::boolean, true);
    v_messages := coalesce((p_payload->>'messages')::boolean, true);
    v_orders   := coalesce((p_payload->>'orders')::boolean, true);
    v_support  := coalesce((p_payload->>'support')::boolean, true);

    -- Kategori anahtarlarının yönettiği türleri temizle; sonra kapalı
    -- kategorilerin türlerini ekle. Böylece diğer türlerin sessize alma
    -- tercihleri korunur.
    v_muted := array(
      select k
        from unnest(v_muted) as k
       where k not in ('like', 'comment', 'mention', 'follow', 'group_invite',
                       'message', 'market_message', 'accommodation_message',
                       'order', 'accommodation_reservation', 'accommodation_property',
                       'support')
    );

    if not v_likes then
      v_muted := v_muted || array['like'];
    end if;
    if not v_comments then
      v_muted := v_muted || array['comment', 'mention'];
    end if;
    if not v_follows then
      v_muted := v_muted || array['follow', 'group_invite'];
    end if;
    if not v_messages then
      v_muted := v_muted || array['message', 'market_message', 'accommodation_message'];
    end if;
    if not v_orders then
      v_muted := v_muted || array['order', 'accommodation_reservation', 'accommodation_property'];
    end if;
    if not v_support then
      v_muted := v_muted || array['support'];
    end if;

    v_muted := array(select distinct k from unnest(v_muted) as k);
  end if;

  insert into public.notification_preferences as np
    (user_id, push_enabled, sound_enabled, quiet_hours_enabled, quiet_start_hour, quiet_end_hour,
     likes, comments, follows, messages, orders, support, muted_kinds, updated_at)
  values
    (v_uid,
     coalesce((p_payload->>'push_enabled')::boolean, true),
     coalesce((p_payload->>'sound_enabled')::boolean, true),
     coalesce((p_payload->>'quiet_hours_enabled')::boolean, false),
     v_start, v_end,
     v_likes, v_comments, v_follows, v_messages, v_orders, v_support,
     v_muted,
     now())
  on conflict (user_id) do update
    set push_enabled = excluded.push_enabled,
        sound_enabled = excluded.sound_enabled,
        quiet_hours_enabled = excluded.quiet_hours_enabled,
        quiet_start_hour = excluded.quiet_start_hour,
        quiet_end_hour = excluded.quiet_end_hour,
        likes = excluded.likes,
        comments = excluded.comments,
        follows = excluded.follows,
        messages = excluded.messages,
        orders = excluded.orders,
        support = excluded.support,
        muted_kinds = excluded.muted_kinds,
        updated_at = now();

  return public.notification_prefs_get();
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Yeni bildirim üretimi: sessize alınan tür hiç yazılmaz
-- ---------------------------------------------------------------------------
create or replace function public.tz_notify(
  p_user_id     uuid,
  p_actor_id    uuid,
  p_kind        text,
  p_title       text,
  p_body        text,
  p_entity_type text,
  p_entity_id   text,
  p_route       text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefs public.notification_preferences%rowtype;
begin
  if p_user_id is null or p_user_id = p_actor_id then
    return;
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_status in ('active', 'restricted')
  ) then
    return;
  end if;

  if p_actor_id is not null and public.is_blocked(p_user_id, p_actor_id) then
    return;
  end if;

  select * into v_prefs from public.notification_preferences where user_id = p_user_id;
  if found then
    if p_kind = any (coalesce(v_prefs.muted_kinds, '{}'::text[])) then return; end if;
    if p_kind = 'like' and not v_prefs.likes then return; end if;
    if p_kind = 'comment' and not v_prefs.comments then return; end if;
    if p_kind = 'follow' and not v_prefs.follows then return; end if;
    if p_kind in ('message', 'group_invite') and not v_prefs.messages then return; end if;
    if p_kind in ('order', 'market_message') and not v_prefs.orders then return; end if;
    if p_kind = 'support' and not v_prefs.support then return; end if;
  end if;

  insert into public.notifications (
    user_id, actor_id, kind, title, body, entity_type, entity_id, route
  )
  values (
    p_user_id, p_actor_id, p_kind, left(p_title, 160), left(p_body, 400),
    p_entity_type, p_entity_id, p_route
  );
end;
$$;

revoke all on function public.tz_notify(uuid, uuid, text, text, text, text, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Push kuyruğu: sessize alınan tür kuyruğa girmez
--    0237/0241 sürümünün aynısı; yalnızca `muted_kinds` kontrolü eklenir.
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
  if new.kind is null or new.kind in ('earthquake', 'sports') then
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

revoke all on function public.push_enqueue_from_notification() from public, anon, authenticated;
grant execute on function public.push_enqueue_from_notification() to service_role;

-- ---------------------------------------------------------------------------
-- 7. Uygulama içi liste ve rozet: sessize alınan türler görünmez
-- ---------------------------------------------------------------------------
create or replace function public.notifications_list(p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_muted  text[] := '{}'::text[];
begin
  select coalesce(muted_kinds, '{}'::text[]) into v_muted
    from public.notification_preferences where user_id = v_uid;
  if v_muted is null then
    v_muted := '{}'::text[];
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', n.id,
            'kind', n.kind,
            'title', n.title,
            'body', n.body,
            'entity_type', n.entity_type,
            'entity_id', n.entity_id,
            'route', n.route,
            'read_at', n.read_at,
            'created_at', n.created_at,
            'actor_id', n.actor_id,
            'actor_username', a.username,
            'actor_first_name', a.first_name,
            'actor_last_name', a.last_name,
            'actor_avatar_path', a.avatar_path
          )
          order by n.created_at desc
        )
        from (
          select * from public.notifications n0
          where n0.user_id = v_uid
            and n0.deleted_at is null
            and n0.kind not in ('message', 'market_message', 'accommodation_message')
            and not (n0.kind = any (v_muted))
            and (n0.actor_id is null or not public.is_blocked(v_uid, n0.actor_id))
          order by n0.created_at desc
          limit v_limit offset v_offset
        ) n
          left join public.profiles a on a.id = n.actor_id
      ),
      '[]'::jsonb
    ),
    'unread', (
      select count(*) from public.notifications n
      where n.user_id = v_uid
        and n.read_at is null
        and n.deleted_at is null
        and n.kind not in ('message', 'market_message', 'accommodation_message')
        and not (n.kind = any (v_muted))
        and (n.actor_id is null or not public.is_blocked(v_uid, n.actor_id))
    )
  );
end;
$$;

revoke all on function public.notifications_list(integer, integer) from public, anon;
grant execute on function public.notifications_list(integer, integer) to authenticated;

create or replace function public.notifications_unread_count()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_muted text[] := '{}'::text[];
begin
  if v_uid is null then
    return 0;
  end if;

  select coalesce(muted_kinds, '{}'::text[]) into v_muted
    from public.notification_preferences where user_id = v_uid;
  if v_muted is null then
    v_muted := '{}'::text[];
  end if;

  return (
    select count(*)::integer
      from public.notifications n
     where n.user_id = v_uid
       and n.read_at is null
       and n.deleted_at is null
       and n.kind not in ('message', 'market_message', 'accommodation_message')
       and not (n.kind = any (v_muted))
  );
end;
$$;

revoke all on function public.notifications_unread_count() from public, anon;
grant execute on function public.notifications_unread_count() to authenticated;

notify pgrst, 'reload schema';
