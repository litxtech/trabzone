-- Profil bağlantıları: kullanıcının profilinde başlıklı linkler (sosyal
-- platformlar dahil). `links` jsonb dizisi; her eleman
-- { "title": text, "url": text, "platform": text|null }.
-- Biçim sunucuda trigger ile zorlanır; `get_profile_view` kısıtlı
-- profillerde bağlantıları gizler.

alter table public.profiles
  add column if not exists links jsonb not null default '[]'::jsonb;

create or replace function public.tz_profiles_links_validate()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_link  jsonb;
  v_count integer := 0;
begin
  if new.links is null then
    new.links := '[]'::jsonb;
  end if;

  if jsonb_typeof(new.links) <> 'array' then
    raise exception 'links_invalid' using errcode = '22023';
  end if;

  for v_link in select value from jsonb_array_elements(new.links) loop
    v_count := v_count + 1;
    if v_count > 10 or jsonb_typeof(v_link) <> 'object' then
      raise exception 'links_invalid' using errcode = '22023';
    end if;
    if char_length(coalesce(v_link ->> 'title', '')) not between 1 and 60
       or char_length(coalesce(v_link ->> 'url', '')) not between 1 and 300
       or coalesce(v_link ->> 'url', '') !~ '^https?://[^[:space:]]+$'
       or (v_link ->> 'platform' is not null
           and v_link ->> 'platform' not in
             ('instagram','x','youtube','tiktok','linkedin','github','web')) then
      raise exception 'links_invalid' using errcode = '22023';
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists profiles_links_validate on public.profiles;
create trigger profiles_links_validate
  before insert or update of links on public.profiles
  for each row execute function public.tz_profiles_links_validate();

-- get_profile_view: links alanı eklenir (kısıtlı/engelli görünümde boş).
drop function if exists public.get_profile_view(text);

CREATE OR REPLACE FUNCTION public.get_profile_view(p_username text)
 RETURNS TABLE(id uuid, username citext, first_name text, last_name text, bio text, city text, district text, website text, avatar_path text, cover_path text, is_verified boolean, is_supporter boolean, is_founder boolean, founder_number integer, founder_joined_at timestamp with time zone, followers_count integer, following_count integer, posts_count integer, created_at timestamp with time zone, visibility text, restricted boolean, is_me boolean, i_follow boolean, follows_me boolean, is_friend boolean, friend_request_out uuid, friend_request_in uuid, blocked boolean, blocked_by_me boolean, accepts_friend_requests boolean, news_count integer, is_news_publisher boolean, news_notifications boolean, links jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me        uuid := auth.uid();
  v_target    public.profiles%rowtype;
  v_settings  public.profile_settings%rowtype;
  v_restricted boolean := false;
  v_blocked   boolean := false;
  v_by_me     boolean := false;
  v_i_follow  boolean := false;
  v_follows_me boolean := false;
  v_friends   boolean := false;
  v_news_count integer := 0;
  v_publisher boolean := false;
  v_notify    boolean := true;
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select p.* into v_target
  from public.profiles p
  where p.username = lower(trim(p_username))
  limit 1;

  if not found then
    return;
  end if;

  v_blocked := public.is_blocked(v_me, v_target.id);
  v_by_me := exists (
    select 1 from public.user_blocks b
    where b.blocker_id = v_me and b.blocked_id = v_target.id
  );

  if v_blocked and not v_by_me then
    return;
  end if;

  select s.* into v_settings
  from public.profile_settings s
  where s.user_id = v_target.id;

  if not found then
    v_settings.profile_visibility := 'public';
    v_settings.show_city := true;
    v_settings.show_district := true;
    v_settings.allow_friend_requests := true;
  end if;

  if v_blocked then
    return query
    select
      v_target.id, v_target.username, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, false, public.tz_is_supporter(v_target.id),
      public.tz_is_founder(v_target.id), public.tz_founder_number(v_target.id), public.tz_founder_joined_at(v_target.id),
      0, 0, 0, v_target.created_at,
      v_settings.profile_visibility, true, v_target.id = v_me,
      false, false, false, null::uuid, null::uuid, true,
      true, false, 0, false, true, '[]'::jsonb;
    return;
  end if;

  v_i_follow := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_me and f.following_id = v_target.id
  );

  v_follows_me := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_target.id and f.following_id = v_me
  );

  v_friends := public.are_friends(v_me, v_target.id);

  v_restricted :=
    v_target.id <> v_me
    and (
      (v_settings.profile_visibility = 'private' and not v_friends)
      or (v_settings.profile_visibility = 'followers' and not v_i_follow and not v_friends)
    );

  v_publisher := lower(v_target.username::text) = 'trabzonehaber'
    or exists (
      select 1 from public.ai_news_settings s
      where s.id
        and coalesce(s.publisher_user_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_target.id
    );

  v_notify := coalesce((
    select np.news from public.notification_preferences np where np.user_id = v_me
  ), true);

  if not v_restricted then
    select count(*)::integer into v_news_count
    from public.posts p
    where p.author_id = v_target.id
      and p.moderation_status = 'visible'
      and (
        exists (
          select 1 from public.ai_news_publications pu
          where pu.post_id = p.id and pu.status = 'published'
        )
        or exists (
          select 1 from public.news_publication_links l
          where l.post_id = p.id and l.status = 'published'
        )
      );
  end if;

  return query
  select
    v_target.id,
    v_target.username,
    v_target.first_name,
    v_target.last_name,
    case when v_restricted then null else v_target.bio end,
    case when v_restricted or not v_settings.show_city then null else v_target.city end,
    case when v_restricted or not v_settings.show_district then null else v_target.district end,
    case when v_restricted then null else v_target.website end,
    v_target.avatar_path,
    case when v_restricted then null else v_target.cover_path end,
    v_target.is_verified,
    public.tz_is_supporter(v_target.id),
      public.tz_is_founder(v_target.id), public.tz_founder_number(v_target.id), public.tz_founder_joined_at(v_target.id),
    v_target.followers_count,
    v_target.following_count,
    v_target.posts_count,
    v_target.created_at,
    v_settings.profile_visibility,
    v_restricted,
    v_target.id = v_me,
    v_i_follow,
    v_follows_me,
    v_friends,
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_me and r.receiver_id = v_target.id and r.status = 'pending'
      limit 1
    ),
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_target.id and r.receiver_id = v_me and r.status = 'pending'
      limit 1
    ),
    false,
    false,
    v_settings.allow_friend_requests,
    v_news_count,
    v_publisher,
    v_notify,
    case when v_restricted then '[]'::jsonb else v_target.links end;
end;
$function$;

revoke all on function public.get_profile_view(text) from public, anon;
grant execute on function public.get_profile_view(text) to authenticated;
