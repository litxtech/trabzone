-- Hikâyeye paylaşılan gönderi/Reels medyası artık kopyalanmaz; hikâye
-- kaydı orijinal dosyayı (posts/reels bucket) referanslar. Böylece paylaşım
-- anında olur ve hikâye bağlantısı zaten orijinal içeriğe işaret eder.
--
-- stories.media_bucket: medyanın bulunduğu storage bucket'ı
-- ('stories' kendi yüklemeleri, 'posts'/'reels' paylaşılan içerik).

alter table public.stories
  add column if not exists media_bucket text not null default 'stories';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'stories_media_bucket_check'
  ) then
    alter table public.stories
      add constraint stories_media_bucket_check
      check (media_bucket in ('stories', 'posts', 'reels'));
  end if;
end $$;

-- Hikâye öğesi JSON'una bucket eklenir; istemci URL'yi doğru bucket'tan kurar.
create or replace function public.tz_story_items(p_author uuid, p_me uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'media_path', s.media_path,
        'media_bucket', s.media_bucket,
        'media_type', s.media_type,
        'caption', s.caption,
        'overlay', s.overlay,
        'kind', s.kind,
        'link_kind', s.link_kind,
        'link_id', s.link_id,
        'created_at', s.created_at,
        'expires_at', s.expires_at,
        'viewed', exists (
          select 1 from public.story_views v
          where v.story_id = s.id and v.viewer_id = p_me
        ),
        'view_count', case when p_author = p_me then (
          select count(*) from public.story_views v where v.story_id = s.id
        ) else null end
      )
      order by s.created_at asc
    ),
    '[]'::jsonb
  )
  from public.stories s
  where s.author_id = p_author
    and s.expires_at > now()
    and s.moderation_status = 'visible';
$function$;

revoke all on function public.tz_story_items(uuid, uuid) from public, anon, authenticated;

-- story_create: p_media_bucket parametresi eklenir. Kendi yüklemeleri
-- ('stories') sahiplik öneki doğrulamasından geçer; paylaşılan içerik
-- medyası yalnızca doğrulanmış bir link (reel/post) varken kabul edilir.
drop function if exists public.story_create(text, text, text, jsonb, text, jsonb, jsonb, jsonb);

create or replace function public.story_create(
  p_media_path text,
  p_media_type text,
  p_caption text default null::text,
  p_overlay jsonb default null::jsonb,
  p_kind text default 'story'::text,
  p_location jsonb default null::jsonb,
  p_map jsonb default null::jsonb,
  p_link jsonb default null::jsonb,
  p_media_bucket text default 'stories'::text
)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_uid     uuid := public.tz_require_uid();
  v_type    text := coalesce(nullif(trim(p_media_type), ''), 'image');
  v_kind    text := coalesce(nullif(trim(p_kind), ''), 'story');
  v_cap     text := nullif(trim(coalesce(p_caption, '')), '');
  v_overlay jsonb;
  v_text    text;
  v_x       double precision;
  v_y       double precision;
  v_id      uuid;
  v_count   integer;
  v_loc     jsonb := '{}'::jsonb;
  v_city    uuid;
  v_dist    bigint;
  v_hood    bigint;
  v_mlat    double precision;
  v_mlng    double precision;
  v_mlabel  text;
  v_link_kind text;
  v_link_id   uuid;
  v_bucket  text := coalesce(nullif(trim(p_media_bucket), ''), 'stories');
begin
  if v_type not in ('image', 'video') then
    raise exception 'invalid_media_type' using errcode = '22023';
  end if;
  if v_kind not in ('story', 'sipsak') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;
  if v_bucket not in ('stories', 'posts', 'reels') then
    raise exception 'invalid_media_bucket' using errcode = '22023';
  end if;

  if v_cap is not null and char_length(v_cap) > 200 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;

  if p_overlay is not null and jsonb_typeof(p_overlay) = 'object' then
    v_text := nullif(trim(coalesce(p_overlay ->> 'text', '')), '');
    begin
      v_x := (p_overlay ->> 'x')::double precision;
      v_y := (p_overlay ->> 'y')::double precision;
    exception when others then
      v_x := null;
      v_y := null;
    end;
    if v_text is not null
       and char_length(v_text) <= 200
       and v_x between 0 and 1
       and v_y between 0 and 1 then
      v_overlay := jsonb_build_object('text', v_text, 'x', v_x, 'y', v_y);
    end if;
  end if;

  -- Konum etiketi: {city_id} | {district_id} | {neighborhood_id}
  if p_location is not null and jsonb_typeof(p_location) = 'object' then
    begin
      v_city := nullif(p_location ->> 'city_id', '')::uuid;
    exception when others then v_city := null; end;
    begin
      v_dist := nullif(p_location ->> 'district_id', '')::bigint;
    exception when others then v_dist := null; end;
    begin
      v_hood := nullif(p_location ->> 'neighborhood_id', '')::bigint;
    exception when others then v_hood := null; end;
    v_loc := jsonb_strip_nulls(jsonb_build_object(
      'city_id', v_city, 'district_id', v_dist, 'neighborhood_id', v_hood));
    if v_loc = '{}'::jsonb then v_loc := null; end if;
  end if;

  -- Açık pin: {lat, lng, label}
  if p_map is not null and jsonb_typeof(p_map) = 'object' then
    begin
      v_mlat := (p_map ->> 'lat')::double precision;
      v_mlng := (p_map ->> 'lng')::double precision;
      v_mlabel := nullif(trim(coalesce(p_map ->> 'label', '')), '');
    exception when others then
      v_mlat := null; v_mlng := null; v_mlabel := null;
    end;
    if not (v_mlat between -90 and 90 and v_mlng between -180 and 180) then
      v_mlat := null; v_mlng := null; v_mlabel := null;
    end if;
  end if;

  -- Çocuk hesaplar konum paylaşamaz
  if public.safety_is_child_protected(v_uid) then
    v_loc := null; v_mlat := null; v_mlng := null; v_mlabel := null;
  end if;


  -- Paylaşım bağlantısı: {kind:'reel'|'post', id}
  if p_link is not null and jsonb_typeof(p_link) = 'object' then
    v_link_kind := nullif(trim(coalesce(p_link ->> 'kind', '')), '');
    begin
      v_link_id := nullif(p_link ->> 'id', '')::uuid;
    exception when others then
      v_link_id := null;
    end;
    if v_link_kind not in ('reel', 'post') or v_link_id is null then
      v_link_kind := null;
      v_link_id := null;
    elsif (v_link_kind = 'reel' and not public.can_view_reel(v_link_id))
       or (v_link_kind = 'post' and not public.can_view_post(v_link_id)) then
      raise exception 'link_unavailable' using errcode = '22023';
    end if;
  end if;

  -- Kendi yüklemeleri sahiplik öneki doğrulamasından geçer. Paylaşılan
  -- içerik (posts/reels bucket) yalnızca doğrulanmış link varken kabul
  -- edilir; dosyalar zaten herkese açık okunur.
  if v_bucket = 'stories' then
    perform public.tz_validate_media_path(p_media_path, v_uid);
  elsif v_link_id is null then
    raise exception 'shared_media_requires_link' using errcode = '22023';
  end if;

  perform public.safety_check_rate('story_create', 30, interval '1 day');

  select count(*) into v_count
  from public.stories s
  where s.author_id = v_uid and s.expires_at > now() and s.moderation_status = 'visible';

  if v_count >= 20 then
    raise exception 'story_limit' using errcode = '22023';
  end if;

  insert into public.stories (author_id, media_path, media_bucket, media_type, caption, overlay, kind,
                              map_lat, map_lng, map_label, link_kind, link_id)
  values (v_uid, p_media_path, v_bucket, v_type, v_cap, v_overlay, v_kind,
          v_mlat, v_mlng, v_mlabel, v_link_kind, v_link_id)
  returning id into v_id;

  if v_loc is not null and v_kind = 'story' then
    insert into public.content_locations
      (content_type, content_id, city_id, district_id, neighborhood_id)
    select 'story', v_id, v_city, v_dist, v_hood;
  end if;

  return jsonb_build_object('id', v_id);
end;
$function$;

revoke all on function public.story_create(text, text, text, jsonb, text, jsonb, jsonb, jsonb, text) from public, anon;
grant execute on function public.story_create(text, text, text, jsonb, text, jsonb, jsonb, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
