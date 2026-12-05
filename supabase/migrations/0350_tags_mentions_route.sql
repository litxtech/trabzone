-- 0350: mention_list_mine'a route + içerik özeti.
--
-- 'Beni etiketleyenler' ekranı satıra dokununca doğrudan doğru içeriğe
-- gidebilsin diye sunucu rota üretir; yorum etiketleri ana içeriğe bağlanır.

begin;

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
                when 'story' then 'Şipşak'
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
            when 'story' then null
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
