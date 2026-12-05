-- 0352: Şipşak etiket desteğinin geri alınması (0351 revert).
--
-- Şipşak içeriklerinde etiketleme kaldırıldı: tetikleyici düşer,
-- content_type whitelist'leri ve yardımcı fonksiyonlar 0345/0350
-- haline döner, tag_page 'sipsak' alanı kaldırılır. Var olan
-- 'sipsak' tipli etiket/mention bağları temizlenir (içerikler silinmez).

begin;

-- 1) Tetikleyici + fonksiyon.
drop trigger if exists tags_on_sipsak on public.sipsaks;
drop function if exists public.tags_on_sipsak();

-- 2) Var olan bağları temizle (constraint geri alınmadan önce gerekli).
delete from public.content_tags where content_type = 'sipsak';
delete from public.mentions where content_type = 'sipsak';

-- 3) content_type whitelist'lerini eski haline döndür.
alter table public.content_tags drop constraint content_tags_type_check;
alter table public.content_tags
  add constraint content_tags_type_check check (
    content_type in ('post', 'reel', 'story', 'post_comment', 'reel_comment')
  );

alter table public.mentions drop constraint mentions_type_check;
alter table public.mentions
  add constraint mentions_type_check check (
    content_type in ('post', 'reel', 'story', 'post_comment', 'reel_comment')
  );

-- 4) Görünürlük kontrolünden sipsak dalını çıkar.
create or replace function public.tags_content_visible(p_content_type text, p_content_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case p_content_type
    when 'post' then public.can_view_post(p_content_id)
    when 'post_comment' then exists (
      select 1 from public.post_comments c
      where c.id = p_content_id and public.can_view_post(c.post_id)
    )
    when 'reel' then public.can_view_reel(p_content_id)
    when 'reel_comment' then exists (
      select 1 from public.reel_comments c
      where c.id = p_content_id and public.can_view_reel(c.reel_id)
    )
    when 'story' then exists (
      select 1 from public.stories s
      where s.id = p_content_id
        and s.moderation_status = 'visible'
        and s.expires_at > now()
        and public.can_view_profile_content(s.author_id)
    )
    else false
  end;
$$;

revoke all on function public.tags_content_visible(text, uuid) from public, anon;
grant execute on function public.tags_content_visible(text, uuid) to authenticated, service_role;

-- 5) Sahiplik çözümünden sipsak dalını çıkar.
create or replace function public.tags_content_owner(p_content_type text, p_content_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case p_content_type
    when 'post' then (select p.author_id from public.posts p where p.id = p_content_id)
    when 'reel' then (select r.author_id from public.reels r where r.id = p_content_id)
    when 'story' then (select s.author_id from public.stories s where s.id = p_content_id)
  end;
$$;

revoke all on function public.tags_content_owner(text, uuid) from public, anon, authenticated;

-- 6) mention_list_mine: sipsak snippet dalını çıkar (route alanı korunur).
create or replace function public.mention_list_mine(
  p_limit  integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(row_data order by row_data ->> 'created_at' desc)
      from (
        select jsonb_build_object(
          'id', m.id,
          'content_type', m.content_type,
          'content_id', m.content_id,
          'status', m.status,
          'created_at', m.created_at,
          'author_username', pr.username,
          'author_avatar_path', pr.avatar_path,
          'snippet', left(coalesce(
              case m.content_type
                when 'post' then (select p.body from public.posts p where p.id = m.content_id)
                when 'post_comment' then (select pc.body from public.post_comments pc where pc.id = m.content_id)
                when 'reel' then (select r.caption from public.reels r where r.id = m.content_id)
                when 'reel_comment' then (select rc.body from public.reel_comments rc where rc.id = m.content_id)
                when 'story' then 'Hikâye'
                else null
              end,
            ''), 100),
          'route', case m.content_type
            when 'post' then '/post/' || m.content_id::text
            when 'post_comment' then (
              select '/post/' || pc.post_id::text || '?comment=' || m.content_id::text
              from public.post_comments pc where pc.id = m.content_id
            )
            when 'reel' then '/reel/' || m.content_id::text
            when 'reel_comment' then '/reel/' || m.content_id::text
            else null
          end
        ) as row_data
        from public.mentions m
          join public.profiles pr on pr.id = m.author_id
        where m.mentioned_id = v_uid
          and m.status = 'active'
          and public.tags_content_visible(m.content_type, m.content_id)
        order by m.created_at desc
        limit least(greatest(p_limit, 1), 50) offset greatest(p_offset, 0)
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.mention_list_mine(integer, integer) from public, anon;
grant execute on function public.mention_list_mine(integer, integer) to authenticated;

-- 7) tag_page: 'sipsak' alanını kaldır (0346 halinin sipsak'sız sürümü).
create or replace function public.tag_page(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_tag public.tags;
  v_slug text := public.tz_tag_slug(p_slug);
begin
  if v_slug is null then
    return null;
  end if;

  select * into v_tag from public.tags t where t.slug = v_slug;
  if not found or (v_tag.is_banned and not public.is_admin()) then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_tag.id,
    'slug', v_tag.slug,
    'display', v_tag.display,
    'usage_count', v_tag.usage_count,
    'follower_count', v_tag.follower_count,
    'post_count', (
      select count(*)
      from public.content_tags ct
        join public.posts p on p.id = ct.content_id
        join public.profiles pr on pr.id = p.author_id
      where ct.tag_id = v_tag.id
        and ct.content_type = 'post'
        and p.moderation_status = 'visible'
        and pr.account_status = 'active'
        and not public.is_blocked(v_uid, p.author_id)
        and (p.visibility = 'public' or p.author_id = v_uid or public.is_following(p.author_id))
    ),
    'is_following', exists (
      select 1 from public.tag_follows tf
      where tf.user_id = v_uid and tf.tag_id = v_tag.id
    ),
    'notify', coalesce((
      select tf.notify from public.tag_follows tf
      where tf.user_id = v_uid and tf.tag_id = v_tag.id
    ), false),
    'muted', coalesce((
      select tf.muted from public.tag_follows tf
      where tf.user_id = v_uid and tf.tag_id = v_tag.id
    ), false),
    'related', coalesce((
      select jsonb_agg(rel order by rel ->> 'shared' desc)
      from (
        select jsonb_build_object(
          'slug', rt.slug,
          'display', rt.display,
          'shared', count(*)
        ) as rel
        from public.content_tags mine
          join public.content_tags other
            on other.content_type = mine.content_type
           and other.content_id = mine.content_id
           and other.tag_id <> mine.tag_id
          join public.tags rt on rt.id = other.tag_id
        where mine.tag_id = v_tag.id
          and mine.content_type = 'post'
          and not rt.is_banned
          and not rt.is_hidden
        group by rt.slug, rt.display
        order by count(*) desc
        limit 8
      ) r
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.tag_page(text) from public, anon;
grant execute on function public.tag_page(text) to authenticated;

commit;
