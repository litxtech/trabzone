-- 0437: caps_publish — p_template_id opsiyonel.
-- Kullanıcı artık kendi galeri görselinden veya videodan seçtiği kareden caps
-- üretebilir; şablon bağlantısı bu durumda boş kalır. Kategori doğrulaması
-- şablonsuz yayınlarda da yapılır; kategori verilmezse 'gunluk' atanır.
-- Gövde 0435 ile birebir; yalnızca şablon zorunluluğu ve kategori çözümü değişti.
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
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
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

  if char_length(coalesce(p_caption, '')) > 500 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;
  if char_length(coalesce(p_top_text, '')) > 160
     or char_length(coalesce(p_bottom_text, '')) > 160 then
    raise exception 'text_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('caps_create', 60, interval '1 day');

  insert into public.caps_posts (
    author_id, template_id, image_path, thumb_path, width, height,
    caption, top_text, bottom_text, category_key, idempotency_key
  )
  values (
    v_uid, v_template.id, p_image_path, nullif(p_thumb_path, ''),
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

revoke all on function public.caps_publish(uuid, text, text, int, int, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.caps_publish(uuid, text, text, int, int, text, text, text, text, text)
  to authenticated;
