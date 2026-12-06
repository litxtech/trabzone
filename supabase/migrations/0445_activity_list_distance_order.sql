-- PostgreSQL accepts an output alias in ORDER BY, but not inside a CASE there.
-- For non-nearby lists dist2 stays NULL, preserving newest-first ordering.
create or replace function public.activity_list(
  p_sort  text default 'new',
  p_limit integer default 12,
  p_cursor timestamptz default null,
  p_lat   double precision default null,
  p_lng   double precision default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_sort  text := coalesce(nullif(trim(p_sort), ''), 'new');
  v_items jsonb;
  v_next  timestamptz;
begin
  if v_sort not in ('new', 'friends', 'nearby') then
    raise exception 'invalid_filter' using errcode = '22023';
  end if;

  with base as (
    select
      a.post_id,
      a.created_at,
      case when v_sort = 'nearby' and p_lat is not null and p_lng is not null and a.place_lat is not null
           then (a.place_lat - p_lat) * (a.place_lat - p_lat)
              + (a.place_lng - p_lng) * (a.place_lng - p_lng)
      end as dist2
    from public.activities a
      join public.posts p on p.id = a.post_id
      join public.profiles pr on pr.id = a.user_id
    where a.ended_at is null
      and a.expires_at > now()
      and p.moderation_status = 'visible'
      and pr.account_status = 'active'
      and not public.is_blocked(v_me, a.user_id)
      and (
        p.visibility = 'public'
        or p.author_id = v_me
        or public.is_following(p.author_id)
      )
      and (p_cursor is null or a.created_at < p_cursor)
      and (
        v_sort <> 'friends'
        or a.user_id = v_me
        or public.is_following(a.user_id)
      )
    order by
      dist2 asc nulls last,
      a.created_at desc
    limit v_limit + 1
  ),
  numbered as (
    select b.*, row_number() over (
      order by b.dist2 asc nulls last,
               b.created_at desc
    ) as rn
    from base b
  )
  select
    coalesce((
      select jsonb_agg(public.activity_json(n.post_id, v_me) order by n.rn)
      from numbered n where n.rn <= v_limit
    ), '[]'::jsonb),
    (select max(n.created_at) from numbered n where n.rn <= v_limit)
  into v_items, v_next;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end
$$;
