-- 0344: Hikâye içerik türü — 'story' | 'sipsak'
--
-- Şipşak, stories altyapısını (görüntüleyenler, silme, şerit, süre)
-- paylaşır ama ürün yüzeyinde ayrı kimlik taşır.

alter table public.stories
  add column if not exists kind text not null default 'story';

alter table public.stories
  drop constraint if exists stories_kind_check;
alter table public.stories
  add constraint stories_kind_check check (kind in ('story', 'sipsak'));

-- story_create: p_kind ile içerik türü ayrışır (varsayılan 'story' —
-- mevcut çağrılar davranış değiştirmez).
drop function if exists public.story_create(text, text, text, jsonb);

create or replace function public.story_create(
  p_media_path text,
  p_media_type  text,
  p_caption     text  default null,
  p_overlay     jsonb default null,
  p_kind        text  default 'story'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
begin
  if v_type not in ('image', 'video') then
    raise exception 'invalid_media_type' using errcode = '22023';
  end if;
  if v_kind not in ('story', 'sipsak') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  if v_cap is not null and char_length(v_cap) > 200 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;

  -- Overlay isteğe bağlıdır; şema bozuksa reddetmek yerine görmezden gel.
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

  perform public.tz_validate_media_path(p_media_path, v_uid);
  perform public.safety_check_rate('story_create', 30, interval '1 day');

  select count(*) into v_count
  from public.stories s
  where s.author_id = v_uid and s.expires_at > now() and s.moderation_status = 'visible';

  if v_count >= 20 then
    raise exception 'story_limit' using errcode = '22023';
  end if;

  insert into public.stories (author_id, media_path, media_type, caption, overlay, kind)
  values (v_uid, p_media_path, v_type, v_cap, v_overlay, v_kind)
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.story_create(text, text, text, jsonb, text) from public, anon;
grant execute on function public.story_create(text, text, text, jsonb, text) to authenticated;

-- Hikâye item'larına kind alanı ekle.
create or replace function public.tz_story_items(p_author uuid, p_me uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'media_path', s.media_path,
        'media_type', s.media_type,
        'caption', s.caption,
        'overlay', s.overlay,
        'kind', s.kind,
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
$$;

revoke all on function public.tz_story_items(uuid, uuid) from public, anon, authenticated;
