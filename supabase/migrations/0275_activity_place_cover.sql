-- 0275: activity payload'ına mekân kapak görseli + kategori (check-in kartı
-- görseli ve mekân sayfası bağlamı için). place join'i zaten var.
begin;

drop function if exists public.tz_post_json(uuid, uuid);

create or replace function public.tz_post_json(p_id uuid, p_me uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_p public.posts%rowtype;
  v_media jsonb;
  v_author jsonb;
begin
  select * into v_p from public.posts where id = p_id;
  if not found then return null; end if;

  if v_p.visibility <> 'public' then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'media_type', m.media_type,
    'storage_path', m.storage_path,
    'thumbnail_path', m.thumbnail_path,
    'order_index', m.order_index,
    'width', m.width,
    'height', m.height,
    'duration_ms', m.duration_ms,
    'poster_path', m.poster_path,
    'preview_path', m.preview_path,
    'blurhash', m.blurhash
  ) order by m.order_index), '[]'::jsonb)
    into v_media
    from public.post_media m
   where m.post_id = p_id;

  v_author := public.tz_profile_json(v_p.author_id, p_me);

  return jsonb_build_object(
    'id', v_p.id,
    'author', v_author,
    'body', v_p.body,
    'created_at', v_p.created_at,
    'like_count', v_p.like_count,
    'comment_count', v_p.comment_count,
    'view_count', v_p.view_count,
    'share_count', v_p.share_count,
    'repost_of_id', v_p.repost_of_id,
    'quoted_post_id', v_p.quoted_post_id,
    'moderation_status', v_p.moderation_status,
    'hide_from_profile', v_p.hide_from_profile,
    'media', v_media,
    'repost_of', case when v_p.repost_of_id is null then null else public.tz_post_json(v_p.repost_of_id, p_me) end,
    'quoted_post', case when v_p.quoted_post_id is null then null else public.tz_post_json(v_p.quoted_post_id, p_me) end,
    'announcement', public.tz_announcement_json(p.id, p_me),
    'news', public.ai_news_post_meta(p.id),
    'source', public.news_source_post_meta(p.id),
    'live_news', public.tz_live_news_brief(p.id, p_me),
    'activity', (
      select jsonb_build_object(
        'id', a.post_id,
        'user_id', a.user_id,
        'items', a.items,
        'place_label', a.place_label,
        'place_id', a.place_id,
        'place_name', pl.name,
        'place_cover_path', pl.cover_path,
        'place_category', pc.name,
        'share_location', a.share_location,
        'duration_minutes', a.duration_minutes,
        'expires_at', a.expires_at,
        'ended_at', a.ended_at,
        'is_active', (a.ended_at is null and a.expires_at > now()),
        'join_count', a.join_count,
        'place_active_now', case
          when a.place_id is not null then public.place_active_now(a.place_id)
        end,
        'created_at', a.created_at,
        'viewer_join_status', (
          select jr.status
            from public.activity_join_requests jr
           where jr.activity_id = a.post_id and jr.requester_id = p_me
        ),
        'pending_requests', case when a.user_id = p_me then (
          select coalesce(jsonb_agg(jr.profile order by jr.requested_at), '[]'::jsonb)
            from (
              select public.tz_profile_json(x.requester_id, p_me) as profile,
                     x.requested_at
                from public.activity_join_requests x
               where x.activity_id = a.post_id and x.status = 'pending'
               order by x.requested_at
               limit 30
            ) jr
        ) else '[]'::jsonb end
      )
        from public.activities a
        left join public.places pl on pl.id = a.place_id
        left join public.place_categories pc on pc.id = pl.category_id
       where a.post_id = v_p.id
    )
  );
end;
$$;

commit;
