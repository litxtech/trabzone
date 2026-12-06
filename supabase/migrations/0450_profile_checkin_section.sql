-- 0450: Check-in'ler profilde normal gönderi olarak görünmez; kendi
-- bölümlerinde (Check-in sekmesi) pencere kiremitleriyle listelenir.
--
-- 1) feed_profile_posts: aktiviteye bağlı gönderiler artık hiçbir profil
--    sekmesinde (posts/media/news/archive) gönderi olarak dönmez.
-- 2) user_checkin_history: profil sahibinin check-in geçmişini
--    activity_json şeklinde döndürür — CheckinTile doğrudan kullanır.
--    hide_from_profile bayrağı bu yüzeyde de saygı görür; görünürlük
--    kuralları feed_profile_posts ile aynıdır.

do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid)
    into v_def
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = 'feed_profile_posts';

  v_def := regexp_replace(
    v_def,
    'and \(\s*v_author = v_uid\s*or not exists \(\s*select 1 from public\.activities a\s*where a\.post_id = p\.id and a\.hide_from_profile\s*\)\s*\)',
    E'-- Check-in (aktivite) gönderileri normal gönderi olarak görünmez.\n            and not exists (\n              select 1 from public.activities a\n               where a.post_id = p.id\n            )',
    's'
  );

  execute v_def;
end $$;

create or replace function public.user_checkin_history(
  p_username text,
  p_limit integer default 24,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_me     uuid := public.tz_require_uid();
  v_author uuid;
  v_limit  integer := least(greatest(coalesce(p_limit, 24), 1), 60);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  select p.id into v_author
  from public.profiles p
  where p.username = lower(trim(p_username));

  if v_author is null or public.is_blocked(v_me, v_author) then
    return jsonb_build_object('items', '[]'::jsonb, 'total', 0);
  end if;

  if not public.can_view_profile_content(v_author) then
    raise exception 'profile_restricted' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(public.activity_json(x.post_id, v_me) order by x.created_at desc)
        from (
          select a.post_id, a.created_at
          from public.activities a
          join public.posts p on p.id = a.post_id
          where a.user_id = v_author
            and not a.hide_from_profile
            and p.moderation_status = 'visible'
            and (
              p.visibility = 'public'
              or v_author = v_me
              or public.is_following(v_author)
            )
          order by a.created_at desc
          limit v_limit offset v_offset
        ) x
      ),
      '[]'::jsonb
    ),
    'total', (
      select count(*)
      from public.activities a
      join public.posts p on p.id = a.post_id
      where a.user_id = v_author
        and not a.hide_from_profile
        and p.moderation_status = 'visible'
        and (
          p.visibility = 'public'
          or v_author = v_me
          or public.is_following(v_author)
        )
    )
  );
end;
$function$;

grant execute on function public.user_checkin_history(text, integer, integer) to authenticated;
