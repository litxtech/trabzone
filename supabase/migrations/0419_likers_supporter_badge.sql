-- Beğenenler listelerine destekçi rozeti: post_likers / reel_likers /
-- video_likers JSON çıktısına is_supporter eklenir. Değer diğer sosyal
-- yüzeylerle aynı şekilde tz_show_supporter_badge üzerinden hesaplanır;
-- rozetini gizleyen kullanıcıya tik basılmaz.

create or replace function public.post_likers(
  p_post_id uuid,
  p_limit    integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 100);
begin
  if not public.can_view_post(p_post_id) then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(item order by (item->>'liked_at')::timestamptz desc)
        from (
          select jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'city', p.city,
            'is_verified', public.tz_show_verified_badge(p.id),
            'is_supporter', public.tz_show_supporter_badge(p.id),
            'is_founder', public.tz_is_founder(p.id),
            'liked_at', l.created_at
          ) as item
          from public.post_likes l
            join public.profiles p on p.id = l.user_id
          where l.post_id = p_post_id
            and p.account_status = 'active'
            and not public.is_blocked(v_uid, p.id)
          order by l.created_at desc
          limit v_limit
        ) t
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.post_likers(uuid, integer) from public, anon;
grant execute on function public.post_likers(uuid, integer) to authenticated;

create or replace function public.reel_likers(
  p_reel_id uuid,
  p_limit   integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 100);
begin
  if not public.can_view_reel(p_reel_id) then
    raise exception 'reel_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(item order by (item->>'liked_at')::timestamptz desc)
        from (
          select jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'city', p.city,
            'is_verified', public.tz_show_verified_badge(p.id),
            'is_supporter', public.tz_show_supporter_badge(p.id),
            'is_founder', public.tz_is_founder(p.id),
            'liked_at', l.created_at
          ) as item
          from public.reel_likes l
            join public.profiles p on p.id = l.user_id
          where l.reel_id = p_reel_id
            and p.account_status = 'active'
            and not public.is_blocked(v_uid, p.id)
          order by l.created_at desc
          limit v_limit
        ) t
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.reel_likers(uuid, integer) from public, anon;
grant execute on function public.reel_likers(uuid, integer) to authenticated;

create or replace function public.video_likers(
  p_video_id uuid,
  p_limit    integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 100);
begin
  if not public.can_view_video(p_video_id) then
    raise exception 'video_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(item order by (item->>'liked_at')::timestamptz desc)
        from (
          select jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'city', p.city,
            'is_verified', public.tz_show_verified_badge(p.id),
            'is_supporter', public.tz_show_supporter_badge(p.id),
            'is_founder', public.tz_is_founder(p.id),
            'liked_at', l.created_at
          ) as item
          from public.video_likes l
            join public.profiles p on p.id = l.user_id
          where l.video_id = p_video_id
            and p.account_status = 'active'
            and not public.is_blocked(v_uid, p.id)
          order by l.created_at desc
          limit v_limit
        ) t
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.video_likers(uuid, integer) from public, anon;
grant execute on function public.video_likers(uuid, integer) to authenticated;

-- Bağlantı istekleri listesi de aynı rozeti dönsün: is_supporter sütunu eklenir.
-- Dönüş tipi değiştiği için önce drop gerekir.
drop function if exists public.list_friend_requests();

create function public.list_friend_requests()
returns table (
  id           uuid,
  direction    text,
  status       text,
  message      text,
  created_at   timestamptz,
  user_id      uuid,
  username     citext,
  first_name   text,
  last_name    text,
  avatar_path  text,
  is_verified  boolean,
  is_supporter boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  return query
  select
    r.id,
    case when r.receiver_id = v_me then 'in' else 'out' end,
    r.status,
    r.message,
    r.created_at,
    p.id,
    p.username,
    p.first_name,
    p.last_name,
    p.avatar_path,
    p.is_verified,
    public.tz_show_supporter_badge(p.id)
  from public.friend_requests r
  join public.profiles p
    on p.id = case when r.receiver_id = v_me then r.sender_id else r.receiver_id end
  where r.status = 'pending'
    and (r.sender_id = v_me or r.receiver_id = v_me)
    and not public.is_blocked(v_me, p.id)
  order by r.created_at desc
  limit 100;
end;
$$;

revoke all on function public.list_friend_requests() from public, anon;
grant execute on function public.list_friend_requests() to authenticated, service_role;
