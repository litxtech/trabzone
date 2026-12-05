-- 0351: Şipşak (sipsaks) içeriklerinde hashtag + mention desteği.
--
-- sipsaks ayrı bir tablo olduğundan 0345'teki story trigger'ı onu kapsamıyor.
-- content_type 'sipsak' olarak genişletilir: constraint'ler, görünürlük
-- kontrolü, sahiplik çözümü ve caption senkron trigger'ı.

begin;

-- 1) content_type whitelist'lerine 'sipsak' ekle.
alter table public.content_tags drop constraint content_tags_type_check;
alter table public.content_tags
  add constraint content_tags_type_check check (
    content_type in ('post', 'reel', 'story', 'sipsak', 'post_comment', 'reel_comment')
  );

alter table public.mentions drop constraint mentions_type_check;
alter table public.mentions
  add constraint mentions_type_check check (
    content_type in ('post', 'reel', 'story', 'sipsak', 'post_comment', 'reel_comment')
  );

-- 2) Görünürlük kontrolüne sipsak dalı (sipsak_mark_viewed ile aynı kurallar).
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
    when 'sipsak' then exists (
      select 1 from public.sipsaks s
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

-- 3) Sahiplik çözümüne sipsak dalı.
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
    when 'sipsak' then (select s.author_id from public.sipsaks s where s.id = p_content_id)
  end;
$$;

revoke all on function public.tags_content_owner(text, uuid) from public, anon, authenticated;

-- 4) sipsaks caption senkronu + silinince temizlik.
create or replace function public.tags_on_sipsak()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.content_tags where content_type = 'sipsak' and content_id = old.id;
    delete from public.mentions where content_type = 'sipsak' and content_id = old.id;
    return old;
  end if;
  -- Şipşak kendi sayfası olmadığı için rota üretilmez; mention bildirimi
  -- içerik bağlantısız düşer.
  perform public.tags_sync_content('sipsak', new.id, new.caption, new.author_id, null);
  return new;
end;
$$;

drop trigger if exists tags_on_sipsak on public.sipsaks;
create trigger tags_on_sipsak
  after insert or update of caption or delete on public.sipsaks
  for each row execute function public.tags_on_sipsak();

revoke all on function public.tags_on_sipsak() from public, anon, authenticated;

-- 5) mention_list_mine: 'sipsak' snippet'ı (rota yok — tekil sayfası yok).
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
                when 'sipsak' then (select s.caption from public.sipsaks s where s.id = m.content_id)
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

commit;
