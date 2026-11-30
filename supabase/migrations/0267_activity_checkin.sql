-- 0267: Aktivite ↔ mekân (check-in) entegrasyonu + feed ayrışması
--
-- 1) activities.place_id: aktivite artık gerçek places kaydına bağlanabilir.
--    Mekân seçildiğinde etiket + koordinat işletme kaydından gelir; kullanıcı
--    konum rızası vermeden "yakınımda" sıralaması doğru çalışır (işletme
--    koordinatı kamusal bilgidir, kullanıcı konumu değildir).
-- 2) place_search: composer'daki mekân seçicisini besler (yayınlanmış
--    işletmelerde ad araması).
-- 3) place_active_now: "şu an burada N kişi" sayacı; yalnızca sayı döner,
--    kimlik dönmez (takipçi-gizli aktiviteler görüntüleyene sayılmaz).
-- 4) activity_create p_place_id alır; eski imza düşürülüp yenisi kurulur.
-- 5) activity_json place_id + place_name döner.
-- 6) feed_list: aktivite postları ana akıştan çıkar — bunlar "Şu An
--    Trabzon'da" rayında yaşar; akışta çıplak "☕ Kahvedeyim" kartı
--    görünmesin. Profil geçmişi etkilenmez.

begin;

alter table public.activities
  add column if not exists place_id uuid references public.places (id) on delete set null;

create index if not exists activities_place_idx
  on public.activities (place_id)
  where place_id is not null and ended_at is null;

-- ---------------------------------------------------------------------------
-- place_search: composer mekân seçici
-- ---------------------------------------------------------------------------
create or replace function public.place_search(p_query text, p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_q     text := nullif(btrim(coalesce(p_query, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 20);
begin
  if v_q is null or char_length(v_q) < 2 then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id,
        'name', s.name,
        'district', s.district_name,
        'is_verified', s.is_verified
      ) order by s.rn)
      from (
        select p.id, p.name, d.name as district_name, p.is_verified,
               row_number() over (
                 order by p.is_verified desc, p.review_count desc, p.name
               ) as rn
          from public.places p
          left join public.districts d on d.id = p.district_id
         where p.status = 'published'
           and p.name ilike '%' || v_q || '%'
         order by p.is_verified desc, p.review_count desc, p.name
         limit v_limit
      ) s
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function public.place_search(text, integer) from public, anon;
grant execute on function public.place_search(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- place_active_now: mekân sayfası için "şu an burada" sayacı
-- ---------------------------------------------------------------------------
create or replace function public.place_active_now(p_place_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_count integer;
begin
  select count(*) into v_count
    from public.activities a
    join public.posts p on p.id = a.post_id
    join public.profiles pr on pr.id = a.user_id
   where a.place_id = p_place_id
     and a.ended_at is null
     and a.expires_at > now()
     and p.moderation_status = 'visible'
     and pr.account_status = 'active'
     and not public.is_blocked(v_me, a.user_id)
     and (
       p.visibility = 'public'
       or p.author_id = v_me
       or public.is_following(p.author_id)
     );

  return jsonb_build_object('place_id', p_place_id, 'active_now', v_count);
end
$$;

revoke all on function public.place_active_now(uuid) from public, anon;
grant execute on function public.place_active_now(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- activity_create: p_place_id desteği (imza değiştiği için önce düşürülür)
-- ---------------------------------------------------------------------------
drop function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer);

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
  p_place_id        uuid default null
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
    share_location, duration_minutes, expires_at
  )
  values (
    v_post_id, v_uid, p_items, left(v_label, 120), v_place.id, v_lat, v_lng,
    coalesce(p_share_location, false), v_duration, v_expires
  );

  perform public.safety_log_activity(v_uid, 'activity.created',
    jsonb_build_object('post_id', v_post_id, 'duration', v_duration), 'app');

  return jsonb_build_object(
    'id', v_post_id,
    'post_id', v_post_id,
    'expires_at', v_expires,
    'duration_minutes', v_duration
  );
end
$$;

revoke all on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid) from public, anon;
grant execute on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- activity_json: place_id + place_name ekle
-- ---------------------------------------------------------------------------
create or replace function public.activity_json(p_post_id uuid, p_me uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_a   public.activities%rowtype;
  v_me_join text;
  v_pending integer;
  v_place_name text;
begin
  select * into v_a from public.activities where post_id = p_post_id;
  if not found then
    return null;
  end if;

  select jr.status into v_me_join
    from public.activity_join_requests jr
   where jr.activity_post_id = p_post_id
     and jr.requester_id = p_me
     and jr.status in ('pending', 'accepted')
   order by jr.created_at desc
   limit 1;

  select count(*) into v_pending
    from public.activity_join_requests jr
   where jr.activity_post_id = p_post_id
     and jr.status = 'pending';

  if v_a.place_id is not null then
    select pl.name into v_place_name
      from public.places pl
     where pl.id = v_a.place_id;
  end if;

  return jsonb_build_object(
    'post', public.tz_post_json(p_post_id, p_me),
    'activity', jsonb_build_object(
      'id', v_a.post_id,
      'user_id', v_a.user_id,
      'items', v_a.items,
      'place_label', v_a.place_label,
      'place_id', v_a.place_id,
      'place_name', v_place_name,
      'share_location', v_a.share_location,
      'duration_minutes', v_a.duration_minutes,
      'expires_at', v_a.expires_at,
      'ended_at', v_a.ended_at,
      'is_active', (v_a.ended_at is null and v_a.expires_at > now()),
      'join_count', v_a.join_count,
      'created_at', v_a.created_at,
      -- Koordinatlar yalnızca sahibine döner.
      'place_lat', case when p_me = v_a.user_id then v_a.place_lat end,
      'place_lng', case when p_me = v_a.user_id then v_a.place_lng end,
      'viewer_join_status', v_me_join,
      'pending_requests', case when p_me = v_a.user_id then v_pending end
    )
  );
end
$$;

-- ---------------------------------------------------------------------------
-- feed_list: aktivite postları ana akışa düşmez
-- ---------------------------------------------------------------------------
create or replace function public.feed_list(
  p_filter text default 'all',
  p_city   text default null,
  p_cursor timestamptz default null,
  p_limit  integer default 12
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
  v_filter text := coalesce(nullif(trim(p_filter), ''), 'all');
begin
  if v_filter not in ('all', 'following', 'nearby', 'popular', 'news') then
    raise exception 'invalid_filter' using errcode = '22023';
  end if;

  return (
    with base as (
      select
        p.id,
        p.created_at,
        (p.like_count + p.comment_count * 2 + p.save_count * 2) as score
      from public.posts p
        join public.profiles pr on pr.id = p.author_id
      where p.moderation_status = 'visible'
        and pr.account_status = 'active'
        and not public.is_blocked(v_me, p.author_id)
        and (
          p.visibility = 'public'
          or p.author_id = v_me
          or public.is_following(p.author_id)
        )
        and (
          p.author_id = v_me
          or public.is_admin()
          or not public.safety_is_child_protected(p.author_id)
          or public.are_friends(v_me, p.author_id)
        )
        and (p_cursor is null or p.created_at < p_cursor)
        and not exists (
          select 1 from public.live_news ln
          where ln.post_id = p.id
            and not ('feed' = any (ln.publish_targets))
        )
        -- Aktivite postları ana akışta görünmez; "Şu An Trabzon'da" rayında yaşar.
        and not exists (
          select 1 from public.activities a
          where a.post_id = p.id
        )
        and (
          v_filter <> 'following'
          or p.author_id = v_me
          or public.is_following(p.author_id)
        )
        and (
          v_filter <> 'nearby'
          or p_city is null
          or (p.city is not null and lower(trim(p.city)) = lower(trim(p_city)))
        )
        and (v_filter <> 'popular' or p.created_at > now() - interval '30 days')
        and (
          v_filter <> 'news'
          or exists (
            select 1 from public.ai_news_publications pub
            where pub.post_id = p.id and pub.status = 'published'
          )
        )
      order by
        case when v_filter = 'popular' then
          (p.like_count + p.comment_count * 2 + p.save_count * 2)
        end desc nulls last,
        p.created_at desc
      limit v_limit + 1
    ),
    numbered as (
      select
        b.id,
        b.created_at,
        row_number() over (
          order by
            case when v_filter = 'popular' then b.score end desc nulls last,
            b.created_at desc
        ) as rn
      from base b
    )
    select jsonb_build_object(
      'items', coalesce(
        (
          select jsonb_agg(public.tz_post_json(n.id, v_me) order by n.rn)
          from numbered n
          where n.rn <= v_limit
        ),
        '[]'::jsonb
      ),
      'next_cursor', (select n.created_at from numbered n where n.rn = v_limit),
      'has_more', (select count(*) from numbered) > v_limit
    )
  );
end;
$$;

commit;
