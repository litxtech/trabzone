-- 0390: admin_stories_list yanıtına media_bucket eklenir; paylaşılan
-- hikâyelerin küçük resmi doğru storage bucket'ından yüklenir.

create or replace function public.admin_stories_list(
  p_query text default null,
  p_status text default null,
  p_active_only boolean default false,
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q text := nullif(trim(coalesce(p_query, '')), '');
  v_status text := nullif(trim(coalesce(p_status, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint;
  v_items jsonb;
begin
  perform public.tz_admin_require('content.view');

  select count(*) into v_total
  from public.stories s
  join public.profiles pr on pr.id = s.author_id
  where (v_q is null or coalesce(s.caption, '') ilike '%' || v_q || '%'
         or pr.username::text ilike '%' || v_q || '%'
         or pr.display_name ilike '%' || v_q || '%')
    and (v_status is null or s.moderation_status = v_status)
    and (not coalesce(p_active_only, false) or s.expires_at > now());

  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
  into v_items
  from (
    select
      s.created_at,
      jsonb_build_object(
        'id', s.id,
        'caption', s.caption,
        'media_path', s.media_path,
        'media_bucket', s.media_bucket,
        'media_type', s.media_type,
        'moderation_status', s.moderation_status,
        'is_featured', s.is_featured,
        'expires_at', s.expires_at,
        'is_active', s.expires_at > now(),
        'created_at', s.created_at,
        'author_id', s.author_id,
        'author_username', pr.username,
        'author_name', pr.display_name,
        'author_avatar', pr.avatar_path,
        'report_count', (
          select count(*) from public.user_reports ur
          where ur.target_type = 'story' and ur.target_id = s.id::text
            and ur.status_code in ('received', 'under_review')
        )
      ) as item
    from public.stories s
    join public.profiles pr on pr.id = s.author_id
    where (v_q is null or coalesce(s.caption, '') ilike '%' || v_q || '%'
           or pr.username::text ilike '%' || v_q || '%'
           or pr.display_name ilike '%' || v_q || '%')
      and (v_status is null or s.moderation_status = v_status)
      and (not coalesce(p_active_only, false) or s.expires_at > now())
    order by s.created_at desc
    limit v_limit offset v_offset
  ) s;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'limit', v_limit,
    'offset', v_offset,
    'active_count', (select count(*) from public.stories where expires_at > now()),
    'retention_hours', coalesce((
      select (value #>> '{}')::int from public.app_settings where key = 'stories.retention_hours'
    ), 24)
  );
end;
$$;

revoke all on function public.admin_stories_list(text, text, boolean, integer, integer) from public, anon;
grant execute on function public.admin_stories_list(text, text, boolean, integer, integer) to authenticated;

notify pgrst, 'reload schema';
