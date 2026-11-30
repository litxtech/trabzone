-- 0248: Takipçi/takip listelerine (list_connections) Destekçi rozeti bayrağı.
-- Dönüş tablosuna is_supporter kolonu eklenir; hesap gizliliği kuralları
-- 0011'deki haliyle korunur.

drop function if exists public.list_connections(uuid, text, integer, integer);

create or replace function public.list_connections(
  p_user_id uuid,
  p_kind    text,
  p_limit   integer default 30,
  p_offset  integer default 0
)
returns table (
  id              uuid,
  username        citext,
  first_name      text,
  last_name       text,
  bio             text,
  city            text,
  avatar_path     text,
  is_verified     boolean,
  is_supporter    boolean,
  followers_count integer,
  is_following    boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me       uuid := auth.uid();
  v_friends  boolean;
  v_settings public.profile_settings%rowtype;
  v_limit    integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_offset   integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  if p_kind not in ('followers', 'following') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  select s.* into v_settings from public.profile_settings s where s.user_id = p_user_id;

  if not found then
    v_settings.profile_visibility := 'public';
    v_settings.show_city := true;
  end if;

  v_friends := public.are_friends(v_me, p_user_id);

  -- Gizli hesabin baglantilari yalnizca kendisine ve arkadaslarina gorunur.
  if p_user_id <> v_me
     and not v_friends
     and coalesce(v_settings.profile_visibility, 'public') = 'private' then
    return;
  end if;

  return query
  select
    p.id,
    p.username,
    p.first_name,
    p.last_name,
    p.bio,
    case when coalesce(v_settings.show_city, true) then p.city else null end,
    p.avatar_path,
    p.is_verified,
    public.tz_is_supporter(p.id),
    p.followers_count,
    exists (
      select 1 from public.user_follows f2
      where f2.follower_id = v_me and f2.following_id = p.id
    )
  from public.profiles p
  where p.account_status = 'active'
    and not public.is_blocked(v_me, p.id)
    and (
      (p_kind = 'followers' and exists (
        select 1 from public.user_follows f
        where f.following_id = p_user_id and f.follower_id = p.id
      ))
      or
      (p_kind = 'following' and exists (
        select 1 from public.user_follows f
        where f.follower_id = p_user_id and f.following_id = p.id
      ))
    )
  order by p.followers_count desc, p.username asc
  limit v_limit offset v_offset;
end;
$$;

revoke all on function public.list_connections(uuid, text, integer, integer) from public, anon;
grant execute on function public.list_connections(uuid, text, integer, integer)
  to authenticated, service_role;
