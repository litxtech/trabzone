-- 0240: Haber galerisi yalnızca haberle ilgili görselleri taşır
--
-- Neden?
--   Kaynak haber sayfasının TAMAMI taranıyordu. Haberin kendi fotoğrafları
--   dışında "ilgili haberler" kartları, kenar çubuğu küçük resimleri ve
--   reklam görselleri de indiriliyor; her habere 10 görsel ekleniyordu.
--
-- Bu migration:
--   1) `media_rule_version` ekler. Kural sürümü eskide kalan haber galerileri
--      worker tarafından yeniden çekilir (ör. `{"action":"media-refresh"}`).
--   2) Galeri görsel sınırı varsayılanını 10'dan 6'ya indirir; sınır artık
--      "haberle ilgili en fazla N görsel" anlamına gelir.
--   3) Medya kaydını yenilenebilir yapar: yeni galeri eskisinin yerine geçer,
--      eski dosyalar gönderiden düşürülüp depo temizlik kuyruğuna alınır.
--   4) Gönderiye medya bağlarken görsel sayısını ayarlardaki sınıra uydurur.
-- ---------------------------------------------------------------------------

set search_path = public;

alter table public.news_source_items
  add column if not exists media_rule_version smallint not null default 0,
  add column if not exists media_refresh_attempted_at timestamptz;

alter table public.news_api_settings
  alter column max_gallery_images set default 6;

update public.news_api_settings
   set max_gallery_images = 6
 where max_gallery_images > 6;

create index if not exists news_source_items_media_rule_idx
  on public.news_source_items (media_rule_version);

-- ---------------------------------------------------------------------------
-- Worker medya kaydı: yeni galeri eskisinin yerine geçebilir
-- ---------------------------------------------------------------------------
create or replace function public.news_worker_item_media_save(p_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.news_source_items%rowtype;
  v_images text[] := array[]::text[];
  v_videos text[] := array[]::text[];
  v_media jsonb := '[]'::jsonb;
  v_old_media jsonb := '[]'::jsonb;
  v_new_paths text[] := array[]::text[];
  v_old_paths text[] := array[]::text[];
  v_drop_paths text[] := array[]::text[];
  v_first_path text;
  v_replace boolean := coalesce((p_payload->>'replace')::boolean, false);
  v_rule_version integer := greatest(coalesce((p_payload->>'rule_version')::integer, 0), 0);
begin
  select * into v_item from public.news_source_items where id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'item_not_found');
  end if;

  v_old_media := coalesce(v_item.media, '[]'::jsonb);

  if jsonb_typeof(p_payload->'image_urls') = 'array' then
    select coalesce(array_agg(btrim(value)), array[]::text[]) into v_images
    from jsonb_array_elements_text(p_payload->'image_urls')
    where btrim(value) <> '';
  end if;

  if jsonb_typeof(p_payload->'video_urls') = 'array' then
    select coalesce(array_agg(btrim(value)), array[]::text[]) into v_videos
    from jsonb_array_elements_text(p_payload->'video_urls')
    where btrim(value) <> '';
  end if;

  if jsonb_typeof(p_payload->'media') = 'array' then
    v_media := p_payload->'media';
  end if;

  select coalesce(array_agg(btrim(value->>'storage_path')), array[]::text[])
    into v_new_paths
  from jsonb_array_elements(v_media)
  where btrim(coalesce(value->>'storage_path', '')) <> '';

  select nullif(btrim(coalesce(value->>'storage_path', '')), '')
    into v_first_path
  from jsonb_array_elements(v_media) as value
  where coalesce(value->>'media_type', value->>'type', 'image') <> 'video'
  limit 1;

  -- Yeni galeri eskisinin yerine geçiyorsa eski görseller gönderiden düşürülür.
  -- Aynı haber daha önce birkaç kez çekildiği için gönderide yalnızca son
  -- galerinin değil, bu habere ait TÜM yüklemelerin satırları bulunur; hepsi
  -- (`news/<bağlantı>/<haber-kısa-id>-...` yolu) temizlenir.
  if v_replace and v_item.post_id is not null then
    select coalesce(array_agg(distinct candidate.path), array[]::text[])
      into v_old_paths
    from (
      select btrim(value->>'storage_path') as path
      from jsonb_array_elements(
        case when jsonb_typeof(v_old_media) = 'array' then v_old_media else '[]'::jsonb end
      )
      where btrim(coalesce(value->>'storage_path', '')) <> ''
      union
      select m.storage_path
      from public.post_media m
      where m.post_id = v_item.post_id
        and m.storage_path like (
          'news/' || v_item.connection_id::text || '/' || left(v_item.id::text, 8) || '-%'
        )
    ) as candidate;

    if coalesce(array_length(v_old_paths, 1), 0) > 0 then
      delete from public.post_media m
       using unnest(v_old_paths) as old_path
       where m.post_id = v_item.post_id
         and m.storage_path = old_path;
    end if;
  end if;

  update public.news_source_items
     set image_urls = v_images,
         video_urls = v_videos,
         media = v_media,
         media_checked_at = now(),
         media_rule_version = v_rule_version,
         image_url = coalesce(nullif(v_images[1], ''), image_url),
         video_url = coalesce(nullif(v_videos[1], ''), video_url),
         image_storage_path = coalesce(v_first_path, image_storage_path)
   where id = p_id
     and status not in ('removed', 'rejected');

  if v_item.post_id is not null then
    perform public.news_item_media_attach(v_item.id);

    -- Artık kullanılmayan eski dosyalar depodan silinmek üzere kuyruğa alınır.
    if v_replace and coalesce(array_length(v_old_paths, 1), 0) > 0 then
      select coalesce(array_agg(old_path), array[]::text[])
        into v_drop_paths
      from unnest(v_old_paths) as old_path
      where old_path <> ''
        and not (old_path = any (v_new_paths))
        and not exists (
          select 1 from public.post_media m
          where m.post_id = v_item.post_id and m.storage_path = old_path
        );

      perform public.news_media_cleanup_enqueue(
        v_item.connection_id, v_item.id, v_item.post_id, v_drop_paths
      );
    end if;
  end if;

  return jsonb_build_object(
    'ok', found,
    'media_count', jsonb_array_length(v_media),
    'image_count', coalesce(array_length(v_images, 1), 0),
    'video_count', coalesce(array_length(v_videos, 1), 0),
    'rule_version', v_rule_version
  );
end;
$$;

revoke all on function public.news_worker_item_media_save(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.news_worker_item_media_save(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Gönderiye galeri bağlama: ayarlardaki görsel sınırına uy
-- ---------------------------------------------------------------------------
create or replace function public.news_item_media_attach(p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.news_source_items%rowtype;
  v_c public.news_api_connections%rowtype;
  v_perm public.news_source_permissions%rowtype;
  v_settings public.news_api_settings%rowtype;
  v_images_allowed boolean := true;
  v_videos_allowed boolean := true;
  v_max_images integer := 6;
  v_slot smallint := 0;
  v_images integer := 0;
  v_videos integer := 0;
  v_entry jsonb;
  v_path text;
  v_type text;
  v_added integer := 0;
begin
  select * into v_item from public.news_source_items where id = p_item_id;
  if not found or v_item.post_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_published');
  end if;

  select * into v_c from public.news_api_connections where id = v_item.connection_id;
  select * into v_perm from public.news_source_permissions where connection_id = v_item.connection_id;
  select * into v_settings from public.news_api_settings where id;

  v_max_images := least(greatest(coalesce(v_settings.max_gallery_images, 6), 1), 10);

  v_images_allowed := not coalesce(v_settings.media_publish_requires_permission, false)
    or coalesce(v_perm.can_use_images, false);
  v_videos_allowed := not coalesce(v_settings.video_publish_requires_permission, false)
    or coalesce(v_perm.can_use_video, false);

  select coalesce(max(sort_order) + 1, 0) into v_slot
  from public.post_media where post_id = v_item.post_id;

  if jsonb_typeof(v_item.media) = 'array' then
    for v_entry in
      select value
      from jsonb_array_elements(v_item.media) as t(value)
      order by (case when coalesce(value->>'media_type', value->>'type', 'image') = 'video' then 1 else 0 end),
               coalesce(nullif(value->>'sort_order', '')::int, 0)
    loop
      v_path := nullif(btrim(coalesce(v_entry->>'storage_path', '')), '');
      if v_path is null then
        continue;
      end if;
      v_type := case
        when coalesce(v_entry->>'media_type', v_entry->>'type', 'image') = 'video' then 'video'
        else 'image'
      end;
      if v_type = 'image' then
        exit when v_images >= v_max_images;
        if not v_images_allowed then
          continue;
        end if;
      else
        exit when v_videos >= 2;
        if not v_videos_allowed then
          continue;
        end if;
      end if;
      if exists (
        select 1 from public.post_media m
        where m.post_id = v_item.post_id and m.storage_path = v_path
      ) then
        continue;
      end if;

      insert into public.post_media (post_id, storage_path, media_type, width, height, duration_ms, sort_order)
      values (
        v_item.post_id,
        v_path,
        v_type,
        nullif(v_entry->>'width', '')::integer,
        nullif(v_entry->>'height', '')::integer,
        nullif(v_entry->>'duration_ms', '')::integer,
        v_slot
      );
      v_added := v_added + 1;
      v_slot := v_slot + 1;
      if v_type = 'image' then
        v_images := v_images + 1;
      else
        v_videos := v_videos + 1;
      end if;
    end loop;
  end if;

  return jsonb_build_object('ok', true, 'added', v_added, 'post_id', v_item.post_id);
end;
$$;

revoke all on function public.news_item_media_attach(uuid) from public, anon, authenticated;
grant execute on function public.news_item_media_attach(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Eski kural sürümüyle toplanmış galeriler
-- ---------------------------------------------------------------------------
create or replace function public.news_worker_media_refresh_candidates(p_limit integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'item_id', i.id,
        'connection_id', i.connection_id,
        'post_id', i.post_id,
        'url', i.canonical_url,
        'rule_version', i.media_rule_version
      )
      order by i.media_refresh_attempted_at asc nulls first, i.media_checked_at desc nulls last
    )
    from (
      select id, connection_id, post_id, canonical_url, media_rule_version,
             media_checked_at, media_refresh_attempted_at
      from public.news_source_items
      where media_rule_version < 2
        and canonical_url ~* '^https?://'
        and status not in ('removed', 'rejected')
        and (
          media_refresh_attempted_at is null
          or media_refresh_attempted_at < now() - interval '6 hours'
        )
      order by media_refresh_attempted_at asc nulls first, media_checked_at desc nulls last
      limit least(greatest(coalesce(p_limit, 10), 1), 50)
    ) i
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.news_worker_media_refresh_candidates(integer) from public, anon, authenticated;
grant execute on function public.news_worker_media_refresh_candidates(integer) to service_role;

-- Deneme damgası: başarısız kalan haberler her turda yeniden denenip diğer
-- haberlerin önünü kesmez.
create or replace function public.news_worker_media_refresh_mark(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.news_source_items
     set media_refresh_attempted_at = now()
   where id = p_id;
  return jsonb_build_object('ok', found);
end;
$$;

revoke all on function public.news_worker_media_refresh_mark(uuid) from public, anon, authenticated;
grant execute on function public.news_worker_media_refresh_mark(uuid) to service_role;
