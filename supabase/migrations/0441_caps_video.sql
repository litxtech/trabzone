-- 0441: Video caps desteği
-- caps_post'a video_path + media_type; publish video kabul eder (yazı
-- istemcide ffmpeg ile videoya yakılır); repost video alanlarını kopyalar.
alter table public.caps_posts
  add column if not exists video_path text,
  add column if not exists media_type text not null default 'image';
alter table public.caps_posts drop constraint if exists caps_posts_media_type_chk;
alter table public.caps_posts add constraint caps_posts_media_type_chk
  check (media_type in ('image', 'video'));

-- PostgREST overload çakışmasın diye eski imzayı düşür.
drop function if exists public.caps_publish(uuid, text, text, int, int, text, text, text, text, text);

create or replace function public.caps_post_json(p_post_id uuid, p_me uuid)
returns jsonb language plpgsql stable security definer set search_path = public
as $$
declare
  p public.caps_posts;
  v_liked boolean;
  v_saved boolean;
  v_src public.caps_posts;
begin
  select * into p from public.caps_posts where id = p_post_id;
  if p.id is null then
    return null;
  end if;

  select exists (
    select 1 from public.caps_likes l where l.post_id = p.id and l.user_id = p_me
  ) into v_liked;
  select exists (
    select 1 from public.caps_saves s where s.post_id = p.id and s.user_id = p_me
  ) into v_saved;

  if p.repost_of is not null then
    select * into v_src from public.caps_posts where id = p.repost_of;
  end if;

  return jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', (select pr.username::text from public.profiles pr where pr.id = p.author_id),
    'author_first_name', (select pr.first_name from public.profiles pr where pr.id = p.author_id),
    'author_last_name', (select pr.last_name from public.profiles pr where pr.id = p.author_id),
    'author_avatar_path', (select pr.avatar_path from public.profiles pr where pr.id = p.author_id),
    'author_is_verified', (select public.tz_show_verified_badge(p.author_id)),
    'template_id', p.template_id,
    'template_title', (select t.title from public.caps_templates t where t.id = p.template_id),
    'image_path', p.image_path,
    'thumb_path', coalesce(p.thumb_path, p.image_path),
    'video_path', p.video_path,
    'media_type', p.media_type,
    'width', p.width,
    'height', p.height,
    'caption', p.caption,
    'top_text', p.top_text,
    'bottom_text', p.bottom_text,
    'category_key', p.category_key,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'save_count', p.save_count,
    'share_count', p.share_count,
    'view_count', p.view_count,
    'repost_count', p.repost_count,
    'status', p.status,
    'is_mine', p.author_id = p_me,
    'liked', v_liked,
    'saved', v_saved,
    'repost_of', p.repost_of,
    'original_author_username', case when v_src.id is not null
      then (select pr.username::text from public.profiles pr where pr.id = v_src.author_id)
      else null end,
    'created_at', p.created_at
  );
end;
$$;

revoke all on function public.caps_post_json(uuid, uuid) from public, anon, authenticated;
grant execute on function public.caps_post_json(uuid, uuid) to authenticated;

create or replace function public.caps_publish(
  p_template_id    uuid,
  p_image_path     text,
  p_thumb_path     text default null,
  p_width          int default null,
  p_height         int default null,
  p_caption        text default '',
  p_top_text       text default '',
  p_bottom_text    text default '',
  p_category       text default null,
  p_idempotency_key text default null,
  p_video_path     text default null
)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_template public.caps_templates;
  v_category text;
  v_id uuid;
  v_existing uuid;
begin
  if not coalesce((select enabled from public.feature_flags where key = 'module.caps'), true) then
    raise exception 'feature_disabled' using errcode = '22023';
  end if;

  -- Mükerrer yayın: aynı idempotency anahtarı varsa mevcut kaydı döndür.
  if nullif(p_idempotency_key, '') is not null then
    select id into v_existing from public.caps_posts
     where idempotency_key = p_idempotency_key and author_id = v_uid;
    if v_existing is not null then
      return public.caps_post_json(v_existing, v_uid);
    end if;
  end if;

  -- Şablon opsiyonel: kullanıcı kaynaklı caps'te null kalır.
  if p_template_id is not null then
    select * into v_template from public.caps_templates
     where id = p_template_id and is_active;
    if v_template.id is null then
      raise exception 'template_not_found' using errcode = 'P0002';
    end if;
  end if;

  -- Kategori çözümü: istek → şablon kategorisi → 'gunluk'. Geçerlilik zorunlu.
  v_category := coalesce(nullif(p_category, ''), v_template.category_key, 'gunluk');
  if not exists (select 1 from public.caps_categories where key = v_category) then
    raise exception 'invalid_category' using errcode = '22023';
  end if;

  perform public.tz_validate_media_path(p_image_path, v_uid);
  if nullif(p_thumb_path, '') is not null then
    perform public.tz_validate_media_path(p_thumb_path, v_uid);
  end if;
  if nullif(p_video_path, '') is not null then
    perform public.tz_validate_media_path(p_video_path, v_uid);
  end if;

  if char_length(coalesce(p_caption, '')) > 500 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;
  if char_length(coalesce(p_top_text, '')) > 160
     or char_length(coalesce(p_bottom_text, '')) > 160 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('caps_create', 60, interval '1 day');

  insert into public.caps_posts (
    author_id, template_id, image_path, thumb_path, video_path, media_type,
    width, height, caption, top_text, bottom_text, category_key, idempotency_key
  )
  values (
    v_uid, v_template.id, p_image_path, nullif(p_thumb_path, ''),
    nullif(p_video_path, ''),
    case when nullif(p_video_path, '') is not null then 'video' else 'image' end,
    p_width, p_height,
    left(coalesce(p_caption, ''), 500),
    left(coalesce(p_top_text, ''), 160),
    left(coalesce(p_bottom_text, ''), 160),
    v_category,
    nullif(p_idempotency_key, '')
  )
  returning id into v_id;

  if v_template.id is not null then
    update public.caps_templates
       set usage_count = usage_count + 1
     where id = v_template.id;
  end if;

  return public.caps_post_json(v_id, v_uid);
end;
$$;

revoke all on function public.caps_publish(uuid, text, text, int, int, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.caps_publish(uuid, text, text, int, int, text, text, text, text, text, text)
  to authenticated;

create or replace function public.caps_repost(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_src public.caps_posts;
  v_root uuid;
  v_id uuid;
begin
  select * into v_src from public.caps_posts where id = p_id and status = 'active';
  if v_src.id is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;
  if v_src.author_id = v_uid then
    raise exception 'cannot_repost_own' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.user_blocks b
    where (b.blocker_id = v_uid and b.blocked_id = v_src.author_id)
       or (b.blocker_id = v_src.author_id and b.blocked_id = v_uid)
  ) then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  -- Zincir repost'ları köke bağla; orijinal üretici asla kaybolmaz.
  v_root := coalesce(v_src.repost_of, v_src.id);

  select p.id into v_id from public.caps_posts p
   where p.author_id = v_uid and p.repost_of = v_root and p.status = 'active';
  if v_id is not null then
    return public.caps_post_json(v_id, v_uid);
  end if;

  insert into public.caps_posts (
    author_id, template_id, image_path, thumb_path, video_path, media_type,
    width, height, caption, top_text, bottom_text, category_key, repost_of
  )
  values (
    v_uid, v_src.template_id, v_src.image_path, v_src.thumb_path,
    v_src.video_path, v_src.media_type,
    v_src.width, v_src.height, v_src.caption, v_src.top_text, v_src.bottom_text,
    v_src.category_key, v_root
  )
  returning id into v_id;

  update public.caps_posts
     set repost_count = repost_count + 1
   where id = v_root;

  perform public.tz_notify(
    (select author_id from public.caps_posts where id = v_root),
    v_uid, 'system', 'Caps’in yeniden paylaşıldı',
    'Bir kullanıcı caps’ini akışında paylaştı.',
    'caps', v_id::text, '/caps/' || v_id::text
  );

  return public.caps_post_json(v_id, v_uid);
end;
$$;

revoke all on function public.caps_repost(uuid) from public, anon, authenticated;
grant execute on function public.caps_repost(uuid) to authenticated;
