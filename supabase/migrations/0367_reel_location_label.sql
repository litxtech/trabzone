-- 0367: tz_reel_json expose un libellé de lieu pour l'affichage reels.
-- Résolution (identique au plan 0364): map_label du pin -> nom du lieu
-- (place_content_links) -> nom de la zone (content_locations).
create or replace function public.tz_reel_json(p_reel_id uuid, p_me uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', r.id,
    'author_id', r.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(r.author_id),
    'author_is_founder', public.tz_is_founder(r.author_id),
    'video_path', r.video_path,
    'cover_path', r.cover_path,
    'storage_bucket', r.storage_bucket,
    'live_news_id', r.live_news_id,
    'live_news', public.tz_live_news_brief(r.live_news_id, p_me),
    'caption', r.caption,
    'audio_title', r.audio_title,
    'duration_ms', r.duration_ms,
    'width', r.width,
    'height', r.height,
    'like_count', r.like_count,
    'comment_count', r.comment_count,
    'save_count', r.save_count,
    'share_count', r.share_count,
    'view_count', coalesce(c.unique_views, r.view_count),
    'status', r.status,
    'is_edited', r.is_edited,
    'created_at', r.created_at,
    'location_label', coalesce(
      nullif(r.map_label, ''),
      (select pl.name
         from public.place_content_links l
         join public.places pl on pl.id = l.place_id
        where l.reel_id = r.id
        limit 1),
      (select trim(both ', ' from
                concat_ws(', ', n.name, d.name, c.name))
         from public.content_locations cl
         left join public.neighborhoods n on n.id = cl.neighborhood_id
         left join public.districts d on d.id = cl.district_id
         left join public.cities c on c.id = cl.city_id
        where cl.content_type = 'reel' and cl.content_id = r.id
        limit 1)
    ),
    'location_precise', (r.map_lat is not null or exists (
      select 1 from public.place_content_links l where l.reel_id = r.id)),
    'liked', exists (
      select 1 from public.reel_likes l where l.reel_id = r.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.reel_saves s where s.reel_id = r.id and s.user_id = p_me
    ),
    'is_mine', r.author_id = p_me,
    'following_author', public.is_following(r.author_id)
  )
  from public.reels r
    join public.profiles pr on pr.id = r.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = r.live_news_id
  where r.id = p_reel_id;
$function$;
