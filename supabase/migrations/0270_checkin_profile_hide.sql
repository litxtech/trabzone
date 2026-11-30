-- 0270: Check-in gizliliği — "profilde gizle" seçeneği
--
-- Check-in mekân sayfasında ve "Şu An Trabzon'da" rayında görünmeye devam
-- eder (orada olmanın amacı budur); kullanıcı dilerse aktivitenin kendi
-- profil geçmişinde görünmesini kapatabilir.
--
-- 1) activities.hide_from_profile kolonu.
-- 2) activity_create: p_hide_profile parametresi (11. argüman; imza
--    değiştiği için eski fonksiyon düşürülür).
-- 3) feed_profile_posts: hide_from_profile aktiviteleri profil akışından
--    hariç tutar — sahibi kendi geçmişinde görmeye devam eder.

begin;

alter table public.activities
  add column if not exists hide_from_profile boolean not null default false;

-- ---------------------------------------------------------------------------
-- activity_create: p_hide_profile desteği
-- ---------------------------------------------------------------------------
drop function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid);

create function public.activity_create(
  p_items           jsonb,
  p_body            text default null,
  p_media           jsonb default '[]'::jsonb,
  p_visibility      text default 'public',
  p_place_label     text default null,
  p_place_lat       double precision default null,
  p_place_lng       double precision default null,
  p_share_location  boolean default false,
  p_duration_minutes integer default 180,
  p_place_id        uuid default null,
  p_hide_profile    boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_post_id  uuid;
  v_duration integer := coalesce(p_duration_minutes, 180);
  v_label    text := nullif(trim(coalesce(p_place_label, '')), '');
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_lat      double precision;
  v_lng      double precision;
  v_place    public.places%rowtype;
  v_expires  timestamptz;
begin
  perform public.activity_validate_items(p_items);

  if v_duration not in (60, 180, 360, 720, 1440) then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('activity_create', 8, interval '1 day');

  -- Mekân kaydı: yalnızca yayınlanmış işletmeler bağlanabilir; ad/koordinat
  -- işletmeden gelir (kullanıcı konumu değil).
  if p_place_id is not null then
    select * into v_place
      from public.places
     where id = p_place_id and status = 'published';
    if not found then
      raise exception 'place_not_found' using errcode = 'P0002';
    end if;
    v_label := coalesce(v_label, v_place.name);
    v_lat := v_place.lat;
    v_lng := v_place.lng;
  end if;

  -- Açıklama opsiyoneldir: boş bırakılırsa gönderi gövdesi aktivite
  -- öğelerinden üretilir; feed boş gövde kabul etmez.
  if v_body is null
     and coalesce(jsonb_array_length(coalesce(p_media, '[]'::jsonb)), 0) = 0 then
    select string_agg(
             trim(concat_ws(' ', it ->> 'emoji', it ->> 'label')),
             ' · '
           )
      into v_body
      from jsonb_array_elements(p_items) it;
  end if;

  -- Canlı konum yalnızca açık rıza ile ve mekân seçilmediyse; işletme
  -- koordinatı kamusal bilgi olduğundan rıza gerektirmez.
  if v_place.id is null
     and coalesce(p_share_location, false) and p_place_lat is not null and p_place_lng is not null
     and p_place_lat between -90 and 90 and p_place_lng between -180 and 180 then
    v_lat := round(p_place_lat::numeric, 3)::double precision;
    v_lng := round(p_place_lng::numeric, 3)::double precision;
  elsif v_place.id is null then
    v_lat := null;
    v_lng := null;
  end if;

  -- Kullanıcı başına tek aktif aktivite: eskisi otomatik sonlanır.
  update public.activities
     set ended_at = now()
   where user_id = v_uid and ended_at is null;

  v_post_id := (public.feed_create_post(v_body, coalesce(p_media, '[]'::jsonb),
                                        coalesce(p_visibility, 'public'), v_label) ->> 'id')::uuid;

  v_expires := now() + make_interval(mins => v_duration);

  insert into public.activities (
    post_id, user_id, items, place_label, place_id, place_lat, place_lng,
    share_location, duration_minutes, expires_at, hide_from_profile
  )
  values (
    v_post_id, v_uid, p_items, left(v_label, 120), v_place.id, v_lat, v_lng,
    coalesce(p_share_location, false), v_duration, v_expires,
    coalesce(p_hide_profile, false)
  );

  perform public.safety_log_activity(v_uid, 'activity.created',
    jsonb_build_object('post_id', v_post_id, 'duration', v_duration), 'app');

  return jsonb_build_object(
    'id', v_post_id,
    'post_id', v_post_id,
    'expires_at', v_expires,
    'duration_minutes', v_duration
  );
end;
$$;

revoke all on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid, boolean) from public, anon;
grant execute on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- feed_profile_posts: gizlenen check-in'ler profil akışında görünmez
-- ---------------------------------------------------------------------------
create or replace function public.feed_profile_posts(
  p_username text,
  p_kind     text default 'posts',
  p_limit    integer default 18,
  p_offset   integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_author uuid;
  v_limit  integer := least(greatest(coalesce(p_limit, 18), 1), 40);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_kind   text := coalesce(nullif(trim(p_kind), ''), 'posts');
begin
  select p.id into v_author
  from public.profiles p
  where p.username = lower(trim(p_username));

  if v_author is null or public.is_blocked(v_uid, v_author) then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;

  if not public.can_view_profile_content(v_author) then
    raise exception 'profile_restricted' using errcode = '42501';
  end if;

  if v_kind not in ('posts', 'media', 'news') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(public.tz_post_json(x.id, v_uid) order by x.created_at desc)
        from (
          select p.id, p.created_at
          from public.posts p
          where p.author_id = v_author
            and p.moderation_status = 'visible'
            and (p.visibility = 'public' or v_author = v_uid or public.is_following(v_author))
            and (
              v_author = v_uid
              or public.is_admin()
              or not public.safety_is_child_protected(v_author)
              or public.are_friends(v_uid, v_author)
            )
            -- "Profilde gizle" işaretli check-in'ler başkasına gösterilmez;
            -- sahibi kendi geçmişinde görmeye devam eder.
            and (
              v_author = v_uid
              or not exists (
                select 1 from public.activities a
                 where a.post_id = p.id and a.hide_from_profile
              )
            )
            and (
              v_kind = 'posts'
              or (v_kind = 'media' and exists (
                select 1 from public.post_media m where m.post_id = p.id
              ))
              or (v_kind = 'news' and (
                exists (
                  select 1 from public.ai_news_publications pub
                  where pub.post_id = p.id and pub.status = 'published'
                )
                or exists (
                  select 1 from public.news_publication_links l
                  where l.post_id = p.id and l.status = 'published'
                )
              ))
            )
          order by p.created_at desc
          limit v_limit offset v_offset
        ) x
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.feed_profile_posts(text, text, integer, integer) from public, anon;
grant execute on function public.feed_profile_posts(text, text, integer, integer) to authenticated;

commit;
