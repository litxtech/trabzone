-- 0392: Hikâye beğenileri. story_likes tablosu + story_toggle_like RPC'si.
-- tz_story_items'e `liked` (izleyenin kendi beğenisi) ve `like_count`
-- (yalnızca yazar görür; view_count ile aynı desen) alanları eklenir.

create table if not exists public.story_likes (
  story_id   uuid not null references public.stories (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (story_id, user_id)
);

create index if not exists story_likes_story_idx on public.story_likes (story_id);
create index if not exists story_likes_user_idx on public.story_likes (user_id);

alter table public.story_likes enable row level security;

drop policy if exists story_likes_select on public.story_likes;
create policy story_likes_select on public.story_likes
  for select to authenticated
  using (user_id = auth.uid());

revoke all on public.story_likes from anon, authenticated;
grant select on public.story_likes to authenticated;

-- Beğeniyi aç/kapat. Kendi hikâyesi beğenilemez; yanıt DM olarak ayrı akar.
create or replace function public.story_toggle_like(p_story_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_author uuid;
  v_liked  boolean;
  v_count  integer;
begin
  select s.author_id into v_author
  from public.stories s
  where s.id = p_story_id
    and s.expires_at > now()
    and s.moderation_status = 'visible'
    and public.can_view_profile_content(s.author_id);

  if v_author is null then
    raise exception 'story_not_found' using errcode = '22023';
  end if;
  if v_author = v_uid then
    raise exception 'own_story' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.story_likes l
    where l.story_id = p_story_id and l.user_id = v_uid
  ) then
    delete from public.story_likes l
    where l.story_id = p_story_id and l.user_id = v_uid;
    v_liked := false;
  else
    insert into public.story_likes (story_id, user_id)
    values (p_story_id, v_uid)
    on conflict do nothing;
    v_liked := true;
  end if;

  select count(*) into v_count
  from public.story_likes l where l.story_id = p_story_id;

  return jsonb_build_object('liked', v_liked, 'like_count', v_count);
end;
$$;

revoke all on function public.story_toggle_like(uuid) from public, anon;
grant execute on function public.story_toggle_like(uuid) to authenticated;

-- Hikâye öğesi JSON'una beğeni alanları eklenir.
create or replace function public.tz_story_items(p_author uuid, p_me uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'media_path', s.media_path,
        'media_bucket', s.media_bucket,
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
        ) else null end,
        'liked', exists (
          select 1 from public.story_likes l
          where l.story_id = s.id and l.user_id = p_me
        ),
        'like_count', case when p_author = p_me then (
          select count(*) from public.story_likes l where l.story_id = s.id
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

revoke all on function public.tz_story_items(uuid, uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
