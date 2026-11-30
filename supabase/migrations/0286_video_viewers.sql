-- Uzun videoyu görüntüleyenlerin listesi (yalnızca video sahibi).
-- story_viewers ile aynı model: viewer_id'si olan (girişli) izleyiciler
-- profilleriyle listelenir; anonim viewer_key'ler kişiye bağlanamaz,
-- bu yüzden yalnızca hesaplı görüntülemeler döner.

create or replace function public.video_viewers(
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
  if not exists (
    select 1 from public.videos v where v.id = p_video_id and v.author_id = v_uid
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(item order by (item->>'viewed_at')::timestamptz desc)
        from (
          select jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'is_verified', p.is_verified,
            'viewed_at', vv.last_seen_at
          ) as item
          from (
            select vv2.video_id, vv2.viewer_id, max(vv2.last_seen_at) as last_seen_at
            from public.video_views vv2
            where vv2.video_id = p_video_id
              and vv2.viewer_id is not null
              and vv2.viewer_id <> v_uid
            group by vv2.video_id, vv2.viewer_id
            order by max(vv2.last_seen_at) desc
            limit v_limit
          ) vv
            join public.profiles p on p.id = vv.viewer_id
          where p.account_status = 'active'
            and not public.is_blocked(v_uid, p.id)
        ) t
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.video_viewers(uuid, integer) from public, anon;
grant execute on function public.video_viewers(uuid, integer) to authenticated;
