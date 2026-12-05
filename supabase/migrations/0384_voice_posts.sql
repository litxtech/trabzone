-- ---------------------------------------------------------------------------
-- 0384 — Sesli gönderi (voice post)
--
-- * post_media.media_type 'audio' kabul eder.
-- * post_media.waveform: kayıt sırasında toplanan normalize edilmiş tepe
--   değerleri (0..1, ~48 bar). Akıştaki ses kartı gerçek dalga biçimini
--   dosyayı çözmeksizin çizer.
-- * feed_create_post: 'audio' medya tipi + waveform alanı kabul eder.
-- * tz_post_json: media çıktısına waveform eklenir.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

alter table public.post_media drop constraint if exists post_media_type_check;
alter table public.post_media
  add constraint post_media_type_check check (media_type in ('image', 'video', 'audio'));

alter table public.post_media add column if not exists waveform jsonb;

-- ---------------------------------------------------------------------------
-- tz_post_json: 0365 gövdesi + media içinde 'waveform'
-- ---------------------------------------------------------------------------
create or replace function public.tz_post_json(p_post_id uuid, p_me uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_staff', public.tz_is_staff(p.author_id),
    'author_is_child_protected', public.safety_is_child_protected(p.author_id),
    'body', p.body,
    'visibility', p.visibility,
    'surface', p.surface,
    'city', p.city,
    'moderation_status', p.moderation_status,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'save_count', p.save_count,
    'share_count', p.share_count,
    'view_count', coalesce(c.unique_views, 0),
    'view_legacy_count', coalesce(c.legacy_views, 0),
    'is_edited', p.is_edited,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'liked', exists (
      select 1 from public.post_likes l where l.post_id = p.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.post_saves s where s.post_id = p.id and s.user_id = p_me
    ),
    'is_mine', p.author_id = p_me,
    'news', public.ai_news_post_meta(p.id),
    'source', public.news_source_post_meta(p.id),
    'live_news', public.tz_live_news_brief(p.id, p_me),
    'topics', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', cat.id,
            'slug', cat.slug,
            'name', cat.name,
            'icon', cat.icon,
            'tone', cat.tone
          )
          order by cat.sort_order, cat.name
        )
        from public.content_categories cc
          join public.tag_categories cat on cat.id = cc.category_id
        where cc.content_type = 'post'
          and cc.content_id = p.id
          and cat.is_active
      ),
      '[]'::jsonb
    ),
    'location', (
      select case
          when cl.city_id is not null
            then jsonb_build_object('kind', 'city', 'id', cl.city_id, 'name', ci.name)
          when cl.district_id is not null
            then jsonb_build_object('kind', 'district', 'id', cl.district_id, 'name', d.name)
          when cl.neighborhood_id is not null
            then jsonb_build_object('kind', 'neighborhood', 'id', cl.neighborhood_id, 'name', n.name)
          else null
        end
      from public.content_locations cl
        left join public.cities ci on ci.id = cl.city_id
        left join public.districts d on d.id = cl.district_id
        left join public.neighborhoods n on n.id = cl.neighborhood_id
      where cl.content_type = 'post'
        and cl.content_id = p.id
      limit 1
    ),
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
        -- Koordinatlar yalnızca sahibine döner.
        'place_lat', case when p_me = a.user_id then a.place_lat end,
        'place_lng', case when p_me = a.user_id then a.place_lng end,
        'viewer_join_status', (
          select jr.status
            from public.activity_join_requests jr
           where jr.activity_post_id = a.post_id
             and jr.requester_id = p_me
             and jr.status in ('pending', 'accepted')
           order by jr.created_at desc
           limit 1
        ),
        'pending_requests', case when p_me = a.user_id then (
          select count(*)
            from public.activity_join_requests jr
           where jr.activity_post_id = a.post_id
             and jr.status = 'pending'
        ) end
      )
      from public.activities a
        left join public.places pl on pl.id = a.place_id
        left join public.place_categories pc on pc.id = pl.category_id
      where a.post_id = p.id
    ),
    'media', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'media_type', m.media_type,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'display_fit', m.display_fit,
            'waveform', m.waveform
          )
          order by m.sort_order, m.created_at
        )
        from public.post_media m
        where m.post_id = p.id
      ),
      '[]'::jsonb
    )
  )
  from public.posts p
    join public.profiles pr on pr.id = p.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = p.id
  where p.id = p_post_id;
$$;

-- ---------------------------------------------------------------------------
-- feed_create_post: 0346 gövdesi + 'audio' tipi + waveform yazımı
-- ---------------------------------------------------------------------------
drop function if exists public.feed_create_post(text, jsonb, text, text, uuid[], jsonb);

create or replace function public.feed_create_post(
  p_body       text default null,
  p_media      jsonb default '[]'::jsonb,
  p_visibility text default 'public',
  p_city       text default null,
  p_topics     uuid[] default null,
  p_location   jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_media    jsonb := coalesce(p_media, '[]'::jsonb);
  v_vis      text := coalesce(nullif(trim(p_visibility), ''), 'public');
  v_item     jsonb;
  v_count    integer := 0;
  v_post_id  uuid;
  v_type     text;
  v_thumb    text;
  v_wave     jsonb;
  v_index    integer := 0;
  v_loc_kind text;
  v_loc_id   bigint;
begin
  perform public.tz_require_supporter(v_uid);
  if v_vis not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(v_media);
  if v_count > 10 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  if v_body is null and v_count = 0 then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  -- Çocuk hesabı: herkese açık paylaşım ve konum etiketi sunucuda kapatılır.
  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
    p_city := null;
    p_location := null;
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  insert into public.posts (author_id, body, visibility, city)
  values (v_uid, v_body, v_vis, nullif(trim(coalesce(p_city, '')), ''))
  returning id into v_post_id;

  for v_item in select * from jsonb_array_elements(v_media)
  loop
    v_type := v_item ->> 'media_type';
    if v_type not in ('image', 'video', 'audio') then
      raise exception 'invalid_media_type' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_item ->> 'storage_path', v_uid);

    v_thumb := nullif(trim(coalesce(v_item ->> 'thumbnail_path', '')), '');
    if v_thumb is not null then
      perform public.tz_validate_media_path(v_thumb, v_uid);
    end if;

    -- Dalga biçimi yalnızca sesli gönderilerde anlamlıdır; dizi değilse yok sayılır.
    v_wave := case
      when jsonb_typeof(v_item -> 'waveform') = 'array'
        then v_item -> 'waveform'
      else null
    end;
    if v_wave is not null and jsonb_array_length(v_wave) > 200 then
      v_wave := null;
    end if;

    insert into public.post_media (
      post_id, storage_path, thumbnail_path, media_type, width, height, duration_ms, sort_order, waveform
    )
    values (
      v_post_id,
      v_item ->> 'storage_path',
      v_thumb,
      v_type,
      nullif(v_item ->> 'width', '')::integer,
      nullif(v_item ->> 'height', '')::integer,
      nullif(v_item ->> 'duration_ms', '')::integer,
      v_index,
      v_wave
    );

    v_index := v_index + 1;
  end loop;

  -- Konu kategorileri: en fazla 3 aktif kategori.
  insert into public.content_categories (category_id, content_type, content_id)
  select c.id, 'post', v_post_id
  from public.tag_categories c
  where c.id = any (coalesce(p_topics, '{}'::uuid[]))
    and c.is_active
  limit 3;

  -- Konum etiketi: {"kind":"district"|"neighborhood"|"city","id":<no>}
  if jsonb_typeof(coalesce(p_location, 'null'::jsonb)) = 'object' then
    v_loc_kind := p_location ->> 'kind';
    begin
      v_loc_id := nullif(p_location ->> 'id', '')::bigint;
    exception when others then
      v_loc_id := null;
    end;

    if v_loc_kind = 'city' then
      begin
        if exists (select 1 from public.cities c where c.id = (p_location ->> 'id')::uuid) then
          insert into public.content_locations (content_type, content_id, city_id)
          values ('post', v_post_id, (p_location ->> 'id')::uuid);
        end if;
      exception when others then null;
      end;
    elsif v_loc_id is not null then
      if v_loc_kind = 'district' and exists (select 1 from public.districts d where d.id = v_loc_id) then
        insert into public.content_locations (content_type, content_id, district_id)
        values ('post', v_post_id, v_loc_id);
      elsif v_loc_kind = 'neighborhood' and exists (select 1 from public.neighborhoods n where n.id = v_loc_id) then
        insert into public.content_locations (content_type, content_id, neighborhood_id)
        values ('post', v_post_id, v_loc_id);
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_post_id);
end;
$$;

revoke all on function public.feed_create_post(text, jsonb, text, text, uuid[], jsonb) from public, anon;
grant execute on function public.feed_create_post(text, jsonb, text, text, uuid[], jsonb) to authenticated;
