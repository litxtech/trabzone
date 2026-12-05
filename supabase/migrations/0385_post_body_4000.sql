-- ---------------------------------------------------------------------------
-- 0385 — Gönderi gövdesi uzunluk limiti 2000 → 4000
--
-- * posts_body_length CHECK kısıtı 4000'e çıkarılır.
-- * feed_create_post / feed_update_post / community_post_create gövdeleri
--   4000 karakter kabul edecek şekilde yeniden tanımlanır (önceki sürümlerin
--   birebir kopyası, yalnızca sınır değişti).
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

alter table public.posts drop constraint if exists posts_body_length;
alter table public.posts
  add constraint posts_body_length
  check (body is null or char_length(body) between 1 and 4000);

-- ---------------------------------------------------------------------------
-- feed_create_post: 0384 gövdesi + 4000 karakter sınırı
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

  if v_body is not null and char_length(v_body) > 4000 then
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

-- ---------------------------------------------------------------------------
-- feed_update_post: 0365 gövdesi + 4000 karakter sınırı
-- ---------------------------------------------------------------------------
create or replace function public.feed_update_post(
  p_post_id    uuid,
  p_body       text default null,
  p_visibility text default null,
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
  v_vis      text := nullif(trim(coalesce(p_visibility, '')), '');
  v_surface  text := 'feed';
  v_loc_kind text;
  v_loc_id   bigint;
begin
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.author_id = v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select coalesce(p.surface, 'feed') into v_surface
  from public.posts p where p.id = p_post_id;

  if v_body is null and not exists (
    select 1 from public.post_media m where m.post_id = p_post_id
  ) then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 4000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if v_vis is not null and v_vis not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
    p_location := null; -- çocuk hesapta konum etiketi değiştirilemez (dokunma)
  end if;

  -- Topluluk Masası gönderisi: ortak alanda kalır, görünürlük ve
  -- konu/konum etiketi değiştirilemez.
  if v_surface = 'community' then
    v_vis := 'public';
    p_topics := null;
    p_location := null;
  end if;

  update public.posts
     set body = v_body,
         visibility = coalesce(v_vis, visibility),
         is_edited = true
   where id = p_post_id;

  -- Konu kategorileri: yalnızca açıkça gönderildiyse yenile (en fazla 3).
  if p_topics is not null then
    delete from public.content_categories
     where content_type = 'post' and content_id = p_post_id;
    insert into public.content_categories (category_id, content_type, content_id)
    select c.id, 'post', p_post_id
    from public.tag_categories c
    where c.id = any (p_topics)
      and c.is_active
    limit 3;
  end if;

  -- Konum etiketi: null → dokunma, '{}' → kaldır, {"kind","id"} → yaz.
  if jsonb_typeof(coalesce(p_location, 'null'::jsonb)) = 'object' then
    v_loc_kind := p_location ->> 'kind';
    if v_loc_kind is null then
      delete from public.content_locations
       where content_type = 'post' and content_id = p_post_id;
    else
      delete from public.content_locations
       where content_type = 'post' and content_id = p_post_id;
      begin
        v_loc_id := nullif(p_location ->> 'id', '')::bigint;
      exception when others then
        v_loc_id := null;
      end;

      if v_loc_kind = 'city' then
        begin
          if exists (select 1 from public.cities c where c.id = (p_location ->> 'id')::uuid) then
            insert into public.content_locations (content_type, content_id, city_id)
            values ('post', p_post_id, (p_location ->> 'id')::uuid);
          end if;
        exception when others then null;
        end;
      elsif v_loc_id is not null then
        if v_loc_kind = 'district' and exists (select 1 from public.districts d where d.id = v_loc_id) then
          insert into public.content_locations (content_type, content_id, district_id)
          values ('post', p_post_id, v_loc_id);
        elsif v_loc_kind = 'neighborhood' and exists (select 1 from public.neighborhoods n where n.id = v_loc_id) then
          insert into public.content_locations (content_type, content_id, neighborhood_id)
          values ('post', p_post_id, v_loc_id);
        end if;
      end if;
    end if;
  end if;

  return public.tz_post_json(p_post_id, v_uid);
end;
$$;

revoke all on function public.feed_update_post(uuid, text, text, uuid[], jsonb)
  from public, anon;
grant execute on function public.feed_update_post(uuid, text, text, uuid[], jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- community_post_create: 0366 gövdesi + 4000 karakter sınırı
-- ---------------------------------------------------------------------------
create or replace function public.community_post_create(
  p_body  text  default null,
  p_media jsonb default '[]'::jsonb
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
  v_item     jsonb;
  v_count    integer := 0;
  v_post_id  uuid;
  v_type     text;
  v_thumb    text;
  v_index    integer := 0;
  v_author   text;
  v_title    text;
begin
  -- Kısıtlı (çocuk) hesaplar ortak alana herkese açık içerik yazamaz.
  if public.safety_is_child_protected(v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_body is not null and char_length(v_body) > 4000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(v_media);
  if v_count > 4 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  if v_body is null and v_count = 0 then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  insert into public.posts (author_id, body, visibility, city, surface)
  values (v_uid, v_body, 'public', null, 'community')
  returning id into v_post_id;

  for v_item in select * from jsonb_array_elements(v_media)
  loop
    v_type := v_item ->> 'media_type';
    if v_type not in ('image', 'video') then
      raise exception 'invalid_media_type' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_item ->> 'storage_path', v_uid);

    v_thumb := nullif(trim(coalesce(v_item ->> 'thumbnail_path', '')), '');
    if v_thumb is not null then
      perform public.tz_validate_media_path(v_thumb, v_uid);
    end if;

    insert into public.post_media (
      post_id, storage_path, thumbnail_path, media_type, width, height, duration_ms, sort_order
    )
    values (
      v_post_id,
      v_item ->> 'storage_path',
      v_thumb,
      v_type,
      nullif(v_item ->> 'width', '')::integer,
      nullif(v_item ->> 'height', '')::integer,
      nullif(v_item ->> 'duration_ms', '')::integer,
      v_index
    );

    v_index := v_index + 1;
  end loop;

  -- Genel paylaşım bildirimi: sessize almamış tüm kullanıcılara + yetkililere
  -- (yetkili sessize almış olsa bile görür). Uygulama içi; push kuyruğuna
  -- girmez (push_enqueue_from_notification 'community_post' türünü atlar).
  select pr.username into v_author
    from public.profiles pr
   where pr.id = v_uid;
  v_title := coalesce(v_author, 'Bir kullanıcı') || ' Topluluk Masası''nda paylaştı';

  insert into public.notifications (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  select p.id,
         v_uid,
         'community_post',
         left(v_title, 160),
         left(coalesce(v_body, 'Yeni paylaşımı görmek için masaya göz at.'), 400),
         'post',
         v_post_id::text,
         '/topluluk-masasi'
    from public.profiles p
   where p.id <> v_uid
     and p.account_status in ('active', 'restricted')
     and not public.is_blocked(p.id, v_uid)
     and (
       public.tz_is_staff(p.id)
       or not exists (
         select 1
           from public.notification_preferences np
          where np.user_id = p.id
            and np.muted_kinds && array['community', 'community_post']::text[]
       )
     );

  return jsonb_build_object('id', v_post_id);
end;
$$;

revoke all on function public.community_post_create(text, jsonb) from public, anon;
grant execute on function public.community_post_create(text, jsonb) to authenticated;
