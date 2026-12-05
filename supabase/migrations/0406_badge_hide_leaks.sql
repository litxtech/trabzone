-- ---------------------------------------------------------------------------
-- 0406 — Rozet gizleme sızıntıları: kişi listelerindeki ham rozet alanları
--
-- hide_verified_badge / hide_supporter_badge / hide_staff_badge açıkken
-- rozetler gönderi/yorum/profilde zaten gizleniyordu (0386/0388/0396), ama
-- üç RPC ham alan döndüğü için rozet başka yüzeylerde görünmeye devam
-- ediyordu:
--
-- * post_likers:        'is_verified' -> tz_show_verified_badge
-- * people_suggestions: 'is_verified' (öneri + ortak arkadaş önizleme) ->
--                        tz_show_verified_badge; tz_is_supporter ->
--                        tz_show_supporter_badge
-- * mutual_connections: aynı iki düzeltme
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- post_likers ----------------------------------------------------------------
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

create or replace function public.people_suggestions(p_pool integer default 40)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_pool integer := least(greatest(coalesce(p_pool, 40), 10), 100);
begin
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
        public.tz_show_verified_badge(p.id) as is_verified, p.followers_count, p.created_at,
        case when coalesce(s.show_city, true) then p.city else null end as city_visible,
        coalesce(s.profile_visibility, 'public') as visibility
      from public.profiles p
        left join public.profile_settings s on s.user_id = p.id
      where p.id <> v_uid
        and p.account_status = 'active'
        and p.onboarding_completed
        and coalesce(s.discoverable, true)
        and not public.is_blocked(v_uid, p.id)
        -- Zaten takip ettiğim veya arkadaşım olanlar öneri sayılmaz.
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
            'is_verified', public.tz_show_verified_badge(fp.id)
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
        'is_supporter', public.tz_show_supporter_badge(x.id),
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

revoke all on function public.people_suggestions(integer) from public, anon;
grant execute on function public.people_suggestions(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 2) mutual_connections: iki kullanıcı arasındaki ortak arkadaşlar.
--    Profil ekranındaki avatar yığınalı önizleme ve "tümünü gör" listesi
--    aynı RPC'yi kullanır; p_limit ile kaç öğe döneceği seçilir.
-- ---------------------------------------------------------------------------
create or replace function public.mutual_connections(p_target uuid, p_limit integer default 12)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_target uuid := coalesce(p_target, v_uid);
  v_limit  integer := least(greatest(coalesce(p_limit, 12), 1), 100);
begin
  if v_target = v_uid then
    return jsonb_build_object('count', 0, 'items', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'count', (
      select count(*)::int
      from (
        select case when r.sender_id = v_uid then r.receiver_id else r.sender_id end as fid
        from public.friend_requests r
        where r.status = 'accepted'
          and (r.sender_id = v_uid or r.receiver_id = v_uid)
      ) fme
      join (
        select case when r.sender_id = v_target then r.receiver_id else r.sender_id end as fid
        from public.friend_requests r
        where r.status = 'accepted'
          and (r.sender_id = v_target or r.receiver_id = v_target)
      ) ftg on ftg.fid = fme.fid
      join public.profiles fp on fp.id = fme.fid
      where fp.account_status = 'active'
        and not public.is_blocked(v_uid, fp.id)
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', x.id,
        'username', x.username,
        'first_name', x.first_name,
        'last_name', x.last_name,
        'avatar_path', x.avatar_path,
        'city', x.city,
        'is_verified', coalesce(x.is_verified, false),
        'is_supporter', public.tz_show_supporter_badge(x.id),
        'is_founder', public.tz_is_founder(x.id)
      ))
      from (
        select fp.id, fp.username, fp.first_name, fp.last_name,
               fp.avatar_path, fp.city,
               public.tz_show_verified_badge(fp.id) as is_verified, fp.followers_count
        from (
          select case when r.sender_id = v_uid then r.receiver_id else r.sender_id end as fid
          from public.friend_requests r
          where r.status = 'accepted'
            and (r.sender_id = v_uid or r.receiver_id = v_uid)
        ) fme
        join (
          select case when r.sender_id = v_target then r.receiver_id else r.sender_id end as fid
          from public.friend_requests r
          where r.status = 'accepted'
            and (r.sender_id = v_target or r.receiver_id = v_target)
        ) ftg on ftg.fid = fme.fid
        join public.profiles fp on fp.id = fme.fid
        where fp.account_status = 'active'
          and not public.is_blocked(v_uid, fp.id)
        order by fp.followers_count desc, fp.username asc
        limit v_limit
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.mutual_connections(uuid, integer) from public, anon;
grant execute on function public.mutual_connections(uuid, integer) to authenticated;

