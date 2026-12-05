-- 0349: feed_update_post konu/konum etiketi desteği.
--
-- p_topics null → dokunma; dolu/boş dizi → content_categories yenilenir
-- (boş dizi tüm konuları kaldırır). p_location null → dokunma;
-- '{}' → konum etiketi kaldırılır; {"kind","id"} → etiket yazılır.

begin;

-- Eski 3-parametreli imza kalırsa RPC çağrıları belirsizleşir; önce düşürülür.
drop function if exists public.feed_update_post(uuid, text, text);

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
  v_loc_kind text;
  v_loc_id   bigint;
begin
  if not exists (select 1 from public.posts p where p.id = p_post_id and p.author_id = v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_body is null and not exists (
    select 1 from public.post_media m where m.post_id = p_post_id
  ) then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if v_vis is not null and v_vis not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
    p_location := null; -- çocuk hesapta konum etiketi değiştirilemez (dokunma)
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

commit;
