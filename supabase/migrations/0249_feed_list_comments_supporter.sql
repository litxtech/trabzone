-- 0249: feed_list_comments — eski düz yorum listesi de Destekçi rozetini ve
-- destekçi öncelikli sıralamayı comment_list RPC'siyle aynı kurala taşır.
-- Her grup kendi içinde yeniden eskiye sıralanır.

drop function if exists public.feed_list_comments(uuid, integer, integer);

create or replace function public.feed_list_comments(
  p_post_id uuid,
  p_limit   integer default 40,
  p_offset  integer default 0,
  p_sort    text default 'supporters'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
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
            'author_id', pr.id,
            'author_username', pr.username,
            'author_first_name', pr.first_name,
            'author_last_name', pr.last_name,
            'author_avatar_path', pr.avatar_path,
            'author_is_verified', pr.is_verified,
            'author_is_supporter', public.tz_is_supporter(pr.id)
          )
          order by c.ord, c.created_at desc
        )
        from (
          select pc.*,
                 case when v_sort = 'supporters' and public.tz_is_supporter(pc.author_id)
                      then 0 else 1 end as ord
          from public.post_comments pc
          where pc.post_id = p_post_id
            and not public.is_blocked(v_uid, pc.author_id)
          order by ord, pc.created_at desc
          limit v_limit offset v_offset
        ) c
          join public.profiles pr on pr.id = c.author_id
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.feed_list_comments(uuid, integer, integer, text) from public, anon;
grant execute on function public.feed_list_comments(uuid, integer, integer, text)
  to authenticated;
