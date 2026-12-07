-- ---------------------------------------------------------------------------
-- 0469 — Kısıtlama (Restrict): Instagram tarzı hesap bazlı kısıtlama
--
-- user_restricts: A, B'yi kısıtladığında
--   * B'nin A'nın gönderi/reel yorumları ve yanıtları, B hariç herkesin
--     (A dahil) gözünden gizlenir; B kendi yorumlarını görmeye devam eder.
--   * B'den A'ya giden tüm bildirimler (beğeni, yorum, takip vb.) düşer —
--     tz_notify içinde merkezi kontrol.
--   * Kısıtlama yalnızca içerik SAHİBİNİN kısıt listesine bakar: B, C'nin
--     içeriğindeki yorumları kısıtlamaz (Instagram ile aynı).
--
-- Kapsam: comment_list, comment_replies, tz_comment_with_replies,
-- feed_list_comments, comment_thread_share filtreleri; list_friends'e
-- is_restricted alanı; user_restrict/unrestrict/list_restricted_users RPC'leri.
-- DM'lerin istek kutusuna düşürülmesi bu sürümde yok (ayrı iş).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1) Tablo + RLS + grant'ler (user_mutes deseni)
-- ---------------------------------------------------------------------------
create table if not exists public.user_restricts (
  restrictor_id uuid not null references public.profiles (id) on delete cascade,
  restricted_id uuid not null references public.profiles (id) on delete cascade,
  created_at    timestamptz not null default now(),
  primary key (restrictor_id, restricted_id),
  constraint user_restricts_no_self check (restrictor_id <> restricted_id)
);

create index if not exists user_restricts_restricted_idx
  on public.user_restricts (restricted_id);

alter table public.user_restricts enable row level security;

create policy user_restricts_select on public.user_restricts
  for select to authenticated
  using (restrictor_id = auth.uid());

create policy user_restricts_insert on public.user_restricts
  for insert to authenticated
  with check (restrictor_id = auth.uid());

create policy user_restricts_delete on public.user_restricts
  for delete to authenticated
  using (restrictor_id = auth.uid());

revoke all on public.user_restricts from anon, authenticated;
grant select on public.user_restricts to authenticated;
grant insert (restrictor_id, restricted_id) on public.user_restricts to authenticated;
grant delete on public.user_restricts to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Yardımcı + RPC'ler
-- ---------------------------------------------------------------------------
create or replace function public.is_restricted_by(p_restrictor uuid, p_restricted uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_restricts ur
    where ur.restrictor_id = p_restrictor
      and ur.restricted_id = p_restricted
  );
$$;

revoke all on function public.is_restricted_by(uuid, uuid) from public, anon;
grant execute on function public.is_restricted_by(uuid, uuid) to authenticated, service_role;

create or replace function public.user_restrict(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'invalid_user' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_status = 'active'
  ) then
    raise exception 'user_not_found' using errcode = '22023';
  end if;

  insert into public.user_restricts (restrictor_id, restricted_id)
  values (v_uid, p_user_id)
  on conflict (restrictor_id, restricted_id) do nothing;

  return jsonb_build_object('ok', true, 'restricted', true);
end;
$$;

revoke all on function public.user_restrict(uuid) from public, anon;
grant execute on function public.user_restrict(uuid) to authenticated;

create or replace function public.user_unrestrict(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.user_restricts
   where restrictor_id = v_uid and restricted_id = p_user_id;

  return jsonb_build_object('ok', true, 'restricted', false);
end;
$$;

revoke all on function public.user_unrestrict(uuid) from public, anon;
grant execute on function public.user_unrestrict(uuid) to authenticated;

create or replace function public.list_restricted_users(p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'is_verified', p.is_verified,
            'restricted_at', r.created_at
          )
          order by r.created_at desc
        )
        from (
          select * from public.user_restricts
          where restrictor_id = v_uid
          order by created_at desc
          limit v_limit offset v_offset
        ) r
          join public.profiles p on p.id = r.restricted_id
      ),
      '[]'::jsonb
    ),
    'total', (
      select count(*) from public.user_restricts where restrictor_id = v_uid
    )
  );
end;
$$;

revoke all on function public.list_restricted_users(integer, integer) from public, anon;
grant execute on function public.list_restricted_users(integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) list_friends: öğelere is_restricted ("ben kısıtladım") alanı
-- ---------------------------------------------------------------------------
create or replace function public.list_friends(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_uid);
begin
  if v_uid is null then
    raise exception 'auth_required' using errcode = '28000';
  end if;

  if v_target <> v_uid
     and not public.can_view_profile_content(v_target)
     and not public.are_friends(v_uid, v_target) then
    return jsonb_build_object('items', '[]'::jsonb, 'count', 0);
  end if;

  return jsonb_build_object(
    'count', (
      select count(*)::int
      from public.friend_requests r
      join public.profiles fp on fp.id = case when r.sender_id = v_target then r.receiver_id else r.sender_id end
      where r.status = 'accepted'
        and (r.sender_id = v_target or r.receiver_id = v_target)
        and fp.account_status = 'active'
        and not public.is_blocked(v_uid, fp.id)
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', fp.id,
        'username', fp.username,
        'first_name', fp.first_name,
        'last_name', fp.last_name,
        'avatar_path', fp.avatar_path,
        'city', fp.city,
        'is_verified', coalesce(fp.is_verified, false),
        'is_supporter', public.tz_is_supporter(fp.id),
        'is_founder', public.tz_is_founder(fp.id),
        'is_restricted', exists (
          select 1 from public.user_restricts ur
          where ur.restrictor_id = v_uid and ur.restricted_id = fp.id
        ),
        'friends_since', r.responded_at,
        'relation_to_me', case
          when fp.id = v_uid then 'self'
          when exists (
            select 1 from public.friend_requests x
            where x.status = 'accepted'
              and ((x.sender_id = v_uid and x.receiver_id = fp.id)
                or (x.sender_id = fp.id and x.receiver_id = v_uid))
          ) then 'friend'
          when exists (
            select 1 from public.friend_requests x
            where x.status = 'pending' and x.sender_id = v_uid and x.receiver_id = fp.id
          ) then 'out'
          when exists (
            select 1 from public.friend_requests x
            where x.status = 'pending' and x.sender_id = fp.id and x.receiver_id = v_uid
          ) then 'in'
          else 'none'
        end
      ) order by r.responded_at desc nulls last)
      from public.friend_requests r
      join public.profiles fp
        on fp.id = case when r.sender_id = v_target then r.receiver_id else r.sender_id end
      where r.status = 'accepted'
        and (r.sender_id = v_target or r.receiver_id = v_target)
        and fp.account_status = 'active'
        and not public.is_blocked(v_uid, fp.id)
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.list_friends(uuid) from public, anon;
grant execute on function public.list_friends(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) tz_notify: kısıtlanan aktörün bildirimleri düşer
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

  if p_actor_id is not null and public.is_restricted_by(p_user_id, p_actor_id) then
    return;
  end if;

  select * into v_prefs from public.notification_preferences where user_id = p_user_id;
  if found then
    if p_kind = any (coalesce(v_prefs.muted_kinds, '{}'::text[])) then return; end if;
    if p_kind = 'like' and not v_prefs.likes then return; end if;
    if p_kind in ('comment', 'mention') and not v_prefs.comments then return; end if;
    if p_kind in ('follow', 'group_invite') and not v_prefs.follows then return; end if;
    if p_kind in ('message', 'market_message', 'accommodation_message')
       and not v_prefs.messages then return; end if;
    if p_kind in ('order', 'accommodation_reservation', 'accommodation_property')
       and not v_prefs.orders then return; end if;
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
-- 5) comment_replies: yanıt listesinde kısıtlama (içerik sahibinin listesi)
-- ---------------------------------------------------------------------------
create or replace function public.comment_replies(p_content_type text, p_parent_id uuid, p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_type   text := coalesce(nullif(trim(p_content_type), ''), 'post');
  v_limit  integer := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_owner  uuid;
  v_items  jsonb;
begin
  if v_type = 'post' then
    select p.author_id into v_owner
      from public.post_comments pc
      join public.posts p on p.id = pc.post_id
     where pc.id = p_parent_id;

    select coalesce(jsonb_agg(public.tz_comment_json('post', x.id, v_uid) order by x.created_at asc), '[]'::jsonb)
      into v_items
    from (
      select c.id, c.created_at
      from public.post_comments c
      where c.parent_id = p_parent_id
        and c.moderation_status = 'visible'
        and not public.is_blocked(v_uid, c.author_id)
        and (c.author_id = v_uid or not exists (
          select 1 from public.user_restricts ur
          where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
        ))
      order by c.created_at asc
      limit v_limit offset v_offset
    ) x;
  elsif v_type = 'reel' then
    select r.author_id into v_owner
      from public.reel_comments rc
      join public.reels r on r.id = rc.reel_id
     where rc.id = p_parent_id;

    select coalesce(jsonb_agg(public.tz_comment_json('reel', x.id, v_uid) order by x.created_at asc), '[]'::jsonb)
      into v_items
    from (
      select c.id, c.created_at
      from public.reel_comments c
      where c.parent_id = p_parent_id
        and c.moderation_status = 'visible'
        and not public.is_blocked(v_uid, c.author_id)
        and (c.author_id = v_uid or not exists (
          select 1 from public.user_restricts ur
          where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
        ))
      order by c.created_at asc
      limit v_limit offset v_offset
    ) x;
  else
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  return jsonb_build_object('items', coalesce(v_items, '[]'::jsonb));
end;
$function$;

revoke all on function public.comment_replies(text, uuid, integer, integer) from public, anon;
grant execute on function public.comment_replies(text, uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 6) tz_comment_with_replies: comment_add yanıtındaki yanıt önizlemesi
-- ---------------------------------------------------------------------------
create or replace function public.tz_comment_with_replies(p_content_type text, p_comment_id uuid, p_me uuid, p_reply_limit integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  v_limit integer := least(greatest(coalesce(p_reply_limit, 3), 0), 20);
  v_owner uuid;
  v_replies jsonb;
begin
  if p_content_type not in ('post', 'reel') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  if p_content_type = 'post' then
    select p.author_id into v_owner
      from public.post_comments pc
      join public.posts p on p.id = pc.post_id
     where pc.id = p_comment_id;

    select coalesce(jsonb_agg(public.tz_comment_json('post', r.id, p_me) order by r.created_at asc), '[]'::jsonb)
      into v_replies
    from (
      select c.id, c.created_at
      from public.post_comments c
      where c.parent_id = p_comment_id
        and c.moderation_status = 'visible'
        and not public.is_blocked(p_me, c.author_id)
        and (c.author_id = p_me or not exists (
          select 1 from public.user_restricts ur
          where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
        ))
      order by c.created_at asc
      limit v_limit
    ) r;
  else
    select r.author_id into v_owner
      from public.reel_comments rc
      join public.reels r on r.id = rc.reel_id
     where rc.id = p_comment_id;

    select coalesce(jsonb_agg(public.tz_comment_json('reel', r.id, p_me) order by r.created_at asc), '[]'::jsonb)
      into v_replies
    from (
      select c.id, c.created_at
      from public.reel_comments c
      where c.parent_id = p_comment_id
        and c.moderation_status = 'visible'
        and not public.is_blocked(p_me, c.author_id)
        and (c.author_id = p_me or not exists (
          select 1 from public.user_restricts ur
          where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
        ))
      order by c.created_at asc
      limit v_limit
    ) r;
  end if;

  return coalesce(public.tz_comment_json(p_content_type, p_comment_id, p_me), '{}'::jsonb)
    || jsonb_build_object('replies', coalesce(v_replies, '[]'::jsonb));
end;
$function$;

revoke all on function public.tz_comment_with_replies(text, uuid, uuid, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7) feed_list_comments: paylaşım kartı önizlemesi (0433 gövdesi + filtre)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.feed_list_comments(p_post_id uuid, p_limit integer DEFAULT 40, p_offset integer DEFAULT 0, p_sort text DEFAULT 'supporters'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 40), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_owner  uuid;
  v_sort   text := coalesce(nullif(trim(p_sort), ''), 'supporters');
begin
  if v_sort not in ('supporters', 'newest') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  if not public.can_view_post(p_post_id) then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  select p.author_id into v_owner from public.posts p where p.id = p_post_id;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'post_id', c.post_id,
            'parent_id', c.parent_id,
            'body', c.body,
            'created_at', c.created_at,
            'is_mine', c.author_id = v_uid,
            'can_delete', c.author_id = v_uid or v_owner = v_uid or public.is_admin(),
            'pinned', c.pinned_at is not null,
            'can_pin', v_owner = v_uid or public.is_admin(),
            'author_id', pr.id,
            'author_username', pr.username,
            'author_first_name', pr.first_name,
            'author_last_name', pr.last_name,
            'author_avatar_path', pr.avatar_path,
            'author_is_verified', pr.is_verified,
            'author_is_supporter', public.tz_is_supporter(pr.id),
            'author_is_founder', public.tz_is_founder(pr.id)
          )
          order by c.ord, c.created_at desc
        )
        from (
          select pc.*,
                 case when pc.pinned_at is not null then -1
                 when v_sort = 'supporters' and public.tz_is_supporter(pc.author_id)
                      then 0 else 1 end as ord
          from public.post_comments pc
          where pc.post_id = p_post_id
            and not public.is_blocked(v_uid, pc.author_id)
            and (pc.author_id = v_uid or not exists (
              select 1 from public.user_restricts ur
              where ur.restrictor_id = v_owner and ur.restricted_id = pc.author_id
            ))
          order by ord, pc.created_at desc
          limit v_limit offset v_offset
        ) c
          join public.profiles pr on pr.id = c.author_id
      ),
      '[]'::jsonb
    )
  );
end;
$function$;

revoke all on function public.feed_list_comments(uuid, integer, integer, text) from public, anon;
grant execute on function public.feed_list_comments(uuid, integer, integer, text) to authenticated;

-- comment_thread_share'in sports_author_json karşılığı (0379'da silindi);
-- paylaşım görüntüsündeki yazar kartı için profiles'tan jsonb üretir.
create or replace function public.comment_share_author_json(p_user uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name,
                            'first_name', p.first_name, 'last_name', p.last_name,
                            'avatar_path', p.avatar_path, 'is_verified', p.is_verified)
    from public.profiles p where p.id = p_user
$$;

revoke all on function public.comment_share_author_json(uuid) from public, anon;
grant execute on function public.comment_share_author_json(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8) comment_thread_share: herkese açık paylaşım görüntüsünde kısıtlı
--    yorumlar hiç görünmez (yazar istisnası yok — görüntü anonim izlenir).
--    0379'da silinen sports kolları burada da temizlendi: 'match' artık
--    geçersiz tür sayılır, sports_author_json yerine comment_share_author_json.
-- ---------------------------------------------------------------------------
create or replace function public.comment_thread_share(p_content_type text, p_comment_id uuid, p_reply_limit integer default 5)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_type text := coalesce(nullif(trim(p_content_type), ''), 'post');
  v_root uuid;
  v_content uuid;
  v_owner uuid;
  v_context jsonb;
  v_limit integer := least(greatest(coalesce(p_reply_limit, 5), 0), 8);
  v_items jsonb;
begin
  if v_type = 'post' then
    select coalesce(c.parent_id, c.id), c.post_id into v_root, v_content
      from public.post_comments c where c.id = p_comment_id and c.moderation_status = 'visible';
    if v_root is null or not exists (
      select 1 from public.posts p join public.profiles a on a.id = p.author_id
       where p.id = v_content and p.visibility = 'public' and p.moderation_status = 'visible'
         and a.account_status = 'active'
    ) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;
    select p.author_id into v_owner from public.posts p where p.id = v_content;
    select jsonb_build_object('kind', 'post', 'title', coalesce(nullif(a.display_name, ''), a.username) || ' gönderisi',
                              'route', '/post/' || p.id::text)
      into v_context
      from public.posts p join public.profiles a on a.id = p.author_id where p.id = v_content;
    select coalesce(jsonb_agg(x.j order by x.ord), '[]'::jsonb) into v_items from (
      select 0 as ord, c.created_at, jsonb_build_object('id', c.id, 'body', c.body, 'created_at', c.created_at,
             'like_count', c.like_count, 'is_root', true, 'author', public.comment_share_author_json(c.author_id)) j
        from public.post_comments c where c.id = v_root and c.moderation_status = 'visible'
         and not coalesce(public.safety_is_child_protected(c.author_id), false)
         and not exists (
           select 1 from public.user_restricts ur
           where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
         )
      union all
      select 1 + row_number() over (order by c.created_at), c.created_at,
             jsonb_build_object('id', c.id, 'body', c.body, 'created_at', c.created_at,
             'like_count', c.like_count, 'is_root', false, 'author', public.comment_share_author_json(c.author_id))
        from public.post_comments c
       where c.parent_id = v_root and c.moderation_status = 'visible'
         and not coalesce(public.safety_is_child_protected(c.author_id), false)
         and exists (select 1 from public.profiles a where a.id = c.author_id and a.account_status = 'active')
         and not exists (
           select 1 from public.user_restricts ur
           where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
         )
    ) x where x.ord <= v_limit + 1;
  elsif v_type = 'reel' then
    select coalesce(c.parent_id, c.id), c.reel_id into v_root, v_content
      from public.reel_comments c where c.id = p_comment_id and c.moderation_status = 'visible';
    if v_root is null or not public.can_view_reel(v_content) then
      raise exception 'content_not_found' using errcode = '22023';
    end if;
    select r.author_id into v_owner from public.reels r where r.id = v_content;
    v_context := jsonb_build_object('kind', 'reel', 'title', 'Reels yorumları', 'route', '/reel/' || v_content::text);
    select coalesce(jsonb_agg(x.j order by x.ord), '[]'::jsonb) into v_items from (
      select 0 as ord, jsonb_build_object('id', c.id, 'body', c.body, 'created_at', c.created_at,
             'like_count', c.like_count, 'is_root', true, 'author', public.comment_share_author_json(c.author_id)) j
        from public.reel_comments c where c.id = v_root and c.moderation_status = 'visible'
         and not coalesce(public.safety_is_child_protected(c.author_id), false)
         and not exists (
           select 1 from public.user_restricts ur
           where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
         )
      union all
      select 1 + row_number() over (order by c.created_at),
             jsonb_build_object('id', c.id, 'body', c.body, 'created_at', c.created_at,
             'like_count', c.like_count, 'is_root', false, 'author', public.comment_share_author_json(c.author_id))
        from public.reel_comments c
       where c.parent_id = v_root and c.moderation_status = 'visible'
         and not coalesce(public.safety_is_child_protected(c.author_id), false)
         and exists (select 1 from public.profiles a where a.id = c.author_id and a.account_status = 'active')
         and not exists (
           select 1 from public.user_restricts ur
           where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
         )
    ) x where x.ord <= v_limit + 1;
  else
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  if v_items is null or jsonb_array_length(v_items) = 0 or not coalesce((v_items -> 0 ->> 'is_root')::boolean, false) then
    raise exception 'content_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object('context', v_context, 'root_id', v_root, 'items', v_items);
end;
$$;

revoke all on function public.comment_thread_share(text, uuid, integer) from public, anon;
grant execute on function public.comment_thread_share(text, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 9) comment_list: 0468 gövdesi + içerik sahibi bazlı kısıtlama filtresi.
--    Kural: içerik sahibinin kısıtladığı yorumcu, o içeriğe yaptığı
--    yorum/yanıtlarda ve sayaçlarda herkesin gözüken listeden düşer;
--    yorumcu kendi yorumunu görmeye devam eder (author_id = v_uid muaf).
-- ---------------------------------------------------------------------------
create or replace function public.comment_list(
  p_content_type text,
  p_content_id uuid,
  p_sort text default 'newest',
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_type text := lower(coalesce(nullif(trim(p_content_type), ''), 'post'));
  v_sort text := lower(coalesce(nullif(trim(p_sort), ''), 'newest'));
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total integer := 0;
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_is_admin boolean := public.is_admin();
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  if v_sort not in ('supporters', 'newest') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  if v_type = 'match' then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  if v_type not in ('post', 'reel') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  if v_type = 'post' and not public.can_view_post(p_content_id) then
    raise exception 'content_not_found' using errcode = '22023';
  end if;
  if v_type = 'reel' and not public.can_view_reel(p_content_id) then
    raise exception 'content_not_found' using errcode = '22023';
  end if;

  if v_type = 'post' then
    select p.author_id into v_owner from public.posts p where p.id = p_content_id;
  else
    select r.author_id into v_owner from public.reels r where r.id = p_content_id;
  end if;

  if v_type = 'post' then
    select coalesce(jsonb_agg(item order by ord, top_created desc), '[]'::jsonb)
      into v_items
    from (
      with top as (
        select c.id, c.created_at,
               case when c.pinned_at is not null then -1
               when v_sort = 'supporters' and (
                      (pr.supporter_expires_at is not null and pr.supporter_expires_at > now())
                      or exists (
                        select 1 from public.premium_subscriptions s
                        where s.user_id = c.author_id
                          and s.status in ('active', 'past_due', 'canceled')
                          and s.current_period_end is not null
                          and s.current_period_end > now()
                      )
                    ) then 0 else 1 end as ord
        from public.post_comments c
        join public.profiles pr on pr.id = c.author_id
        where c.post_id = p_content_id
          and c.parent_id is null
          and c.moderation_status = 'visible'
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
               or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
          )
          and (c.author_id = v_uid or not exists (
            select 1 from public.user_restricts ur
            where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
          ))
        order by ord, c.created_at desc
        limit v_limit + 1 offset v_offset
      ),
      page as (
        select t.ord, t.created_at as top_created,
               c.id, c.post_id, c.parent_id, c.body, c.created_at, c.updated_at,
               c.edited_at, c.like_count, c.author_id, c.moderation_status, c.pinned_at,
               p.author_id as owner_id,
               pr.username as author_username,
               pr.first_name as author_first_name,
               pr.last_name as author_last_name,
               pr.avatar_path as author_avatar_path,
               public.tz_show_verified_badge(pr.id) as author_is_verified,
               pr.supporter_expires_at,
               pr.is_founder_member, pr.founder_badge_active, pr.account_status
        from top t
        join public.post_comments c on c.id = t.id
        join public.profiles pr on pr.id = c.author_id
        join public.posts p on p.id = c.post_id
      ),
      rep as (
        select pg.id as top_id, r.*
        from page pg
        cross join lateral (
          select rc.*
          from public.post_comments rc
          where rc.parent_id = pg.id
            and rc.moderation_status = 'visible'
            and not exists (
              select 1 from public.user_blocks b
              where (b.blocker_id = v_uid and b.blocked_id = rc.author_id)
                 or (b.blocker_id = rc.author_id and b.blocked_id = v_uid)
            )
            and (rc.author_id = v_uid or not exists (
              select 1 from public.user_restricts ur
              where ur.restrictor_id = v_owner and ur.restricted_id = rc.author_id
            ))
          order by rc.created_at asc
          limit 3
        ) r
      ),
      ids as (
        select id from page
        union
        select id from rep
      ),
      med as (
        select m.comment_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', m.id,
                   'media_type', m.media_type,
                   'storage_path', m.storage_path,
                   'thumbnail_path', m.thumbnail_path,
                   'width', m.width,
                   'height', m.height,
                   'duration_ms', m.duration_ms,
                   'sort_order', m.sort_order
                 ) order by m.sort_order
               ) as j
        from public.comment_media m
        where m.content_type = 'post'
          and m.comment_id in (select id from ids)
        group by m.comment_id
      ),
      liked as (
        select l.comment_id
        from public.comment_likes l
        where l.content_type = 'post'
          and l.user_id = v_uid
          and l.comment_id in (select id from ids)
      ),
      rcount as (
        select r.parent_id, count(*)::int as cnt
        from public.post_comments r
        where r.moderation_status = 'visible'
          and r.parent_id in (select id from ids)
          and (r.author_id = v_uid or not exists (
            select 1 from public.user_restricts ur
            where ur.restrictor_id = v_owner and ur.restricted_id = r.author_id
          ))
        group by r.parent_id
      ),
      repj as (
        select rep.top_id as parent_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', rep.id,
                   'content_type', 'post',
                   'content_id', rep.post_id,
                   'parent_id', rep.parent_id,
                   'body', rep.body,
                   'created_at', rep.created_at,
                   'updated_at', rep.updated_at,
                   'edited_at', rep.edited_at,
                   'like_count', rep.like_count,
                   'liked', rep.id in (select comment_id from liked),
                   'reply_count', coalesce(
                     (select cnt from rcount where rcount.parent_id = rep.id), 0),
                   'is_mine', rep.author_id = v_uid,
                   'can_edit', rep.author_id = v_uid,
                   'can_delete', rep.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
                   'moderation_status', rep.moderation_status,
                   'author_id', rpr.id,
                   'author_username', rpr.username,
                   'author_first_name', rpr.first_name,
                   'author_last_name', rpr.last_name,
                   'author_avatar_path', rpr.avatar_path,
                   'author_is_verified', public.tz_show_verified_badge(rpr.id),
                   'author_is_supporter', public.tz_show_supporter_badge(rpr.id),
                   'author_is_founder', public.tz_show_founder_badge(rpr.id),
                   'author_is_staff', public.tz_show_staff_badge(rpr.id),
                   'media', coalesce(
                     (select j from med where med.comment_id = rep.id), '[]'::jsonb)
                 ) order by rep.created_at asc
               ) as j
        from rep
        join page pg on pg.id = rep.top_id
        join public.profiles rpr on rpr.id = rep.author_id
        group by rep.top_id
      )
      select jsonb_build_object(
        'id', pg.id,
        'content_type', 'post',
        'content_id', pg.post_id,
        'parent_id', pg.parent_id,
        'body', pg.body,
        'created_at', pg.created_at,
        'updated_at', pg.updated_at,
        'edited_at', pg.edited_at,
        'like_count', pg.like_count,
        'liked', pg.id in (select comment_id from liked),
        'reply_count', coalesce(
          (select cnt from rcount where rcount.parent_id = pg.id), 0),
        'is_mine', pg.author_id = v_uid,
        'can_edit', pg.author_id = v_uid,
        'can_delete', pg.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
        'pinned', pg.pinned_at is not null,
        'can_pin', pg.owner_id = v_uid or v_is_admin,
        'moderation_status', pg.moderation_status,
        'author_id', pg.author_id,
        'author_username', pg.author_username,
        'author_first_name', pg.author_first_name,
        'author_last_name', pg.author_last_name,
        'author_avatar_path', pg.author_avatar_path,
        'author_is_verified', pg.author_is_verified,
        'author_is_supporter', public.tz_show_supporter_badge(pg.author_id),
        'author_is_founder', public.tz_show_founder_badge(pg.author_id),
        'author_is_staff', public.tz_show_staff_badge(pg.author_id),
        'replies', coalesce((select j from repj where repj.parent_id = pg.id), '[]'::jsonb),
        'media', coalesce((select j from med where med.comment_id = pg.id), '[]'::jsonb)
      ) as item, pg.ord, pg.top_created
      from page pg
    ) sub;

    select count(*)::integer into v_total
    from public.post_comments c
    where c.post_id = p_content_id
      and c.moderation_status = 'visible'
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
           or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
      )
      and (c.author_id = v_uid or not exists (
        select 1 from public.user_restricts ur
        where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
      ));

  else
    select coalesce(jsonb_agg(item order by ord, top_created desc), '[]'::jsonb)
      into v_items
    from (
      with top as (
        select c.id, c.created_at,
               case when v_sort = 'supporters' and (
                      (pr.supporter_expires_at is not null and pr.supporter_expires_at > now())
                      or exists (
                        select 1 from public.premium_subscriptions s
                        where s.user_id = c.author_id
                          and s.status in ('active', 'past_due', 'canceled')
                          and s.current_period_end is not null
                          and s.current_period_end > now()
                      )
                    ) then 0 else 1 end as ord
        from public.reel_comments c
        join public.profiles pr on pr.id = c.author_id
        where c.reel_id = p_content_id
          and c.parent_id is null
          and c.moderation_status = 'visible'
          and not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
               or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
          )
          and (c.author_id = v_uid or not exists (
            select 1 from public.user_restricts ur
            where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
          ))
        order by ord, c.created_at desc
        limit v_limit + 1 offset v_offset
      ),
      page as (
        select t.ord, t.created_at as top_created,
               c.id, c.reel_id, c.parent_id, c.body, c.created_at, c.updated_at,
               c.edited_at, c.like_count, c.author_id, c.moderation_status,
               r.author_id as owner_id,
               pr.username as author_username,
               pr.first_name as author_first_name,
               pr.last_name as author_last_name,
               pr.avatar_path as author_avatar_path,
               public.tz_show_verified_badge(pr.id) as author_is_verified,
               pr.supporter_expires_at,
               pr.is_founder_member, pr.founder_badge_active, pr.account_status
        from top t
        join public.reel_comments c on c.id = t.id
        join public.profiles pr on pr.id = c.author_id
        join public.reels r on r.id = c.reel_id
      ),
      rep as (
        select pg.id as top_id, r.*
        from page pg
        cross join lateral (
          select rc.*
          from public.reel_comments rc
          where rc.parent_id = pg.id
            and rc.moderation_status = 'visible'
            and not exists (
              select 1 from public.user_blocks b
              where (b.blocker_id = v_uid and b.blocked_id = rc.author_id)
                 or (b.blocker_id = rc.author_id and b.blocked_id = v_uid)
            )
            and (rc.author_id = v_uid or not exists (
              select 1 from public.user_restricts ur
              where ur.restrictor_id = v_owner and ur.restricted_id = rc.author_id
            ))
          order by rc.created_at asc
          limit 3
        ) r
      ),
      ids as (
        select id from page
        union
        select id from rep
      ),
      med as (
        select m.comment_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', m.id,
                   'media_type', m.media_type,
                   'storage_path', m.storage_path,
                   'thumbnail_path', m.thumbnail_path,
                   'width', m.width,
                   'height', m.height,
                   'duration_ms', m.duration_ms,
                   'sort_order', m.sort_order
                 ) order by m.sort_order
               ) as j
        from public.comment_media m
        where m.content_type = 'reel'
          and m.comment_id in (select id from ids)
        group by m.comment_id
      ),
      liked as (
        select l.comment_id
        from public.comment_likes l
        where l.content_type = 'reel'
          and l.user_id = v_uid
          and l.comment_id in (select id from ids)
      ),
      rcount as (
        select r.parent_id, count(*)::int as cnt
        from public.reel_comments r
        where r.moderation_status = 'visible'
          and r.parent_id in (select id from ids)
          and (r.author_id = v_uid or not exists (
            select 1 from public.user_restricts ur
            where ur.restrictor_id = v_owner and ur.restricted_id = r.author_id
          ))
        group by r.parent_id
      ),
      repj as (
        select rep.top_id as parent_id,
               jsonb_agg(
                 jsonb_build_object(
                   'id', rep.id,
                   'content_type', 'reel',
                   'content_id', rep.reel_id,
                   'parent_id', rep.parent_id,
                   'body', rep.body,
                   'created_at', rep.created_at,
                   'updated_at', rep.updated_at,
                   'edited_at', rep.edited_at,
                   'like_count', rep.like_count,
                   'liked', rep.id in (select comment_id from liked),
                   'reply_count', coalesce(
                     (select cnt from rcount where rcount.parent_id = rep.id), 0),
                   'is_mine', rep.author_id = v_uid,
                   'can_edit', rep.author_id = v_uid,
                   'can_delete', rep.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
                   'moderation_status', rep.moderation_status,
                   'author_id', rpr.id,
                   'author_username', rpr.username,
                   'author_first_name', rpr.first_name,
                   'author_last_name', rpr.last_name,
                   'author_avatar_path', rpr.avatar_path,
                   'author_is_verified', public.tz_show_verified_badge(rpr.id),
                   'author_is_supporter', public.tz_show_supporter_badge(rpr.id),
                   'author_is_founder', public.tz_show_founder_badge(rpr.id),
                   'author_is_staff', public.tz_show_staff_badge(rpr.id),
                   'media', coalesce(
                     (select j from med where med.comment_id = rep.id), '[]'::jsonb)
                 ) order by rep.created_at asc
               ) as j
        from rep
        join page pg on pg.id = rep.top_id
        join public.profiles rpr on rpr.id = rep.author_id
        group by rep.top_id
      )
      select jsonb_build_object(
        'id', pg.id,
        'content_type', 'reel',
        'content_id', pg.reel_id,
        'parent_id', pg.parent_id,
        'body', pg.body,
        'created_at', pg.created_at,
        'updated_at', pg.updated_at,
        'edited_at', pg.edited_at,
        'like_count', pg.like_count,
        'liked', pg.id in (select comment_id from liked),
        'reply_count', coalesce(
          (select cnt from rcount where rcount.parent_id = pg.id), 0),
        'is_mine', pg.author_id = v_uid,
        'can_edit', pg.author_id = v_uid,
        'can_delete', pg.author_id = v_uid or pg.owner_id = v_uid or v_is_admin,
        'moderation_status', pg.moderation_status,
        'author_id', pg.author_id,
        'author_username', pg.author_username,
        'author_first_name', pg.author_first_name,
        'author_last_name', pg.author_last_name,
        'author_avatar_path', pg.author_avatar_path,
        'author_is_verified', pg.author_is_verified,
        'author_is_supporter', public.tz_show_supporter_badge(pg.author_id),
        'author_is_founder', public.tz_show_founder_badge(pg.author_id),
        'author_is_staff', public.tz_show_staff_badge(pg.author_id),
        'replies', coalesce((select j from repj where repj.parent_id = pg.id), '[]'::jsonb),
        'media', coalesce((select j from med where med.comment_id = pg.id), '[]'::jsonb)
      ) as item, pg.ord, pg.top_created
      from page pg
    ) sub;

    select count(*)::integer into v_total
    from public.reel_comments c
    where c.reel_id = p_content_id
      and c.moderation_status = 'visible'
      and not exists (
        select 1 from public.user_blocks b
        where (b.blocker_id = v_uid and b.blocked_id = c.author_id)
           or (b.blocker_id = c.author_id and b.blocked_id = v_uid)
      )
      and (c.author_id = v_uid or not exists (
        select 1 from public.user_restricts ur
        where ur.restrictor_id = v_owner and ur.restricted_id = c.author_id
      ));
  end if;

  if jsonb_array_length(v_items) > v_limit then
    v_has_more := true;
    v_items := (
      select jsonb_agg(elem)
      from (
        select elem
        from jsonb_array_elements(v_items) with ordinality as t(elem, ord)
        where ord <= v_limit
      ) s
    );
  end if;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'has_more', v_has_more,
    'offset', v_offset,
    'limit', v_limit
  );
end;
$$;

revoke all on function public.comment_list(text, uuid, text, integer, integer) from public, anon;
grant execute on function public.comment_list(text, uuid, text, integer, integer) to authenticated;

notify pgrst, 'reload schema';
