-- 0394: story_viewers listesine etkileşim rozetleri
--
-- Her görüntüleyen için `liked` (story_likes'ta var mı) ve `replied`
-- (media_meta.story.id ile bu hikâyeye yanıt mesajı atmış mı) döner.
-- Görüntüleyenler listesi Instagram'daki gibi "beğendi/yanıtladı"
-- rozetlerini gösterebilsin diye.

create or replace function public.story_viewers(p_story_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (
    select 1 from public.stories s where s.id = p_story_id and s.author_id = v_uid
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'user_id', v.viewer_id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'viewed_at', v.viewed_at,
            'liked', exists (
              select 1 from public.story_likes l
              where l.story_id = p_story_id and l.user_id = v.viewer_id
            ),
            'replied', exists (
              select 1 from public.messages m
              where m.sender_id = v.viewer_id
                and m.media_meta -> 'story' ->> 'id' = p_story_id::text
            )
          )
          order by v.viewed_at desc
        )
        from public.story_views v
          join public.profiles p on p.id = v.viewer_id
        where v.story_id = p_story_id
          and not public.is_blocked(v_uid, v.viewer_id)
      ),
      '[]'::jsonb
    )
  );
end;
$function$;

revoke all on function public.story_viewers(uuid) from public, anon;
grant execute on function public.story_viewers(uuid) to authenticated;

notify pgrst, 'reload schema';
