-- 0291 — Haber yayınında yönetici medya seçimi (resimli / resimsiz)
--
-- `news_publish_item` ve `admin_news_item_approve`'a `p_include_media`
-- parametresi eklenir:
--   null  -> mevcut davranış (ayar + izin bayrakları)
--   false -> yalnızca metin; görsel/video bağlantıları da gövdeye eklenmez
--   true  -> yönetici bilinçli olarak görselli yayınlar; izin bayrakları
--            aşılır (karar admin audit kaydına düşer)

-- Eski imzalar bırakılırsa aynı isimli iki overload PostgREST'te belirsiz
-- eşleşmeye yol açar; yenisi varsayılanlı parametre taşıdığı için eski
-- çağrılar aynen çalışır.
drop function if exists public.news_publish_item(uuid, uuid);
drop function if exists public.admin_news_item_approve(uuid, text);

create or replace function public.news_publish_item(p_item_id uuid, p_actor uuid default null, p_include_media boolean default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.news_source_items%rowtype;
  v_c public.news_api_connections%rowtype;
  v_perm public.news_source_permissions%rowtype;
  v_source_profile public.news_source_profiles%rowtype;
  v_publisher public.profiles%rowtype;
  v_category public.news_categories%rowtype;
  v_settings public.news_api_settings%rowtype;
  v_mode text;
  v_link_mode text;
  v_include_body boolean := false;
  v_editorial boolean := false;
  v_body text;
  v_post_id uuid;
  v_attribution text;
  v_media_paths text[] := array[]::text[];
  v_images_allowed boolean := true;
  v_videos_allowed boolean := true;
  v_entry jsonb;
  v_path text;
  v_type text;
  v_slot smallint := 0;
  v_video_links text[];
  v_video_section text;
begin
  select * into v_item from public.news_source_items where id = p_item_id for update;
  if not found then
    raise exception 'item_not_found' using errcode = 'P0002';
  end if;
  if v_item.post_id is not null then
    return jsonb_build_object('published', true, 'already_published', true, 'post_id', v_item.post_id);
  end if;

  select * into v_c from public.news_api_connections where id = v_item.connection_id;
  if not found then
    raise exception 'connection_not_found' using errcode = 'P0002';
  end if;
  if v_c.status not in ('active', 'paused') then
    raise exception 'connection_inactive' using errcode = '22023';
  end if;

  select * into v_settings from public.news_api_settings where id;

  select * into v_perm from public.news_source_permissions where connection_id = v_c.id;
  select * into v_source_profile from public.news_source_profiles where connection_id = v_c.id;

  if v_c.license_status = 'prohibited' then
    raise exception 'license_prohibited' using errcode = '22023';
  end if;

  v_mode := v_c.publish_mode;
  if v_mode = 'discovery' then
    if not coalesce(v_settings.allow_discovery_publish, true) then
      raise exception 'publish_mode_discovery' using errcode = '22023';
    end if;
    v_mode := 'trabzone_digest';
  end if;

  -- Gevşetilmiş varsayılan: yönetici izin kapısını yeniden açmadıkça yayın
  -- modu izin bayrakları yüzünden engellenmez; yalnızca "prohibited" lisans
  -- yukarıda durdurur.
  if coalesce(v_settings.auto_publish_requires_permission, false)
     and not public.news_publish_mode_permitted(
       v_mode, v_c.license_status, v_perm.can_republish_text, v_perm.can_republish_summary
     ) then
    raise exception 'publish_mode_not_permitted' using errcode = '22023';
  end if;

  if v_mode = 'source_profile' then
    v_include_body := true;
    v_link_mode := 'source_profile';
  elsif v_mode = 'editor_approval' then
    v_include_body := coalesce(v_perm.can_republish_text, false);
    v_link_mode := 'editor_approval';
  else
    v_include_body := false;
    v_link_mode := 'trabzone_digest';
  end if;

  -- Trabzone editoryasının kendi yazdığı metin telif kapsamı dışındadır:
  -- kaynak izni ne olursa olsun tam gövde olarak yayımlanır.
  v_editorial := coalesce(v_item.body_source, 'source') in ('ai', 'editor')
    and char_length(btrim(coalesce(v_item.body, ''))) >= 600;

  v_post_id := v_item.post_id;

  select * into v_publisher from public.profiles
  where id = coalesce(v_source_profile.profile_id, v_c.publisher_profile_id);
  if v_publisher.id is null then
    raise exception 'publisher_missing' using errcode = '22023';
  end if;
  if v_publisher.account_status <> 'active' then
    raise exception 'publisher_inactive' using errcode = '22023';
  end if;

  select * into v_category from public.news_categories
  where slug = coalesce(v_item.category_slug, 'trabzon-gundem');

  v_attribution := case
    when coalesce(v_perm.attribution_required, true) then
      coalesce(
        nullif(btrim(coalesce(v_perm.attribution_text, '')), ''),
        'Haberi yayına hazırlayan kaynak: ' || coalesce(v_item.source_name, v_c.name)
      )
    else null
  end;

  if v_editorial then
    v_body := left(
      concat_ws(
        E'\n\n',
        nullif(btrim(coalesce(v_item.lead, '')), ''),
        nullif(btrim(coalesce(v_item.body, '')), ''),
        E'📍 ' || coalesce(nullif(btrim(coalesce(v_item.district, '')), ''), 'Trabzon') || ', Trabzon'
          || E'\n🗂 ' || coalesce(nullif(btrim(coalesce(v_category.name_tr, '')), ''), 'Trabzon Gündem')
          || E'\n🔗 Kaynak: ' || coalesce(nullif(btrim(coalesce(v_item.source_name, '')), ''), 'Haber kaynağı')
          || ' — ' || coalesce(v_item.canonical_url, '')
          || case when nullif(btrim(coalesce(v_attribution, '')), '') is not null
                  then E'\n' || btrim(v_attribution) else '' end
      ),
      14000
    );
  else
    v_body := public.news_compose_body(
      v_item.title,
      v_item.summary,
      v_item.body,
      v_include_body,
      coalesce(v_item.district, 'Trabzon'),
      coalesce(v_category.name_tr, 'Trabzon Gündem'),
      coalesce(v_item.source_name, v_c.name),
      v_item.canonical_url,
      v_attribution
    );
  end if;

  if v_body is null or char_length(v_body) < 10 then
    raise exception 'empty_body' using errcode = '22023';
  end if;

  -- Medya izinleri: varsayılanda izin bayrağı aranmaz (gevşetilmiş mod).
  v_images_allowed := not coalesce(v_settings.media_publish_requires_permission, false)
    or coalesce(v_perm.can_use_images, false);
  v_videos_allowed := not coalesce(v_settings.video_publish_requires_permission, false)
    or coalesce(v_perm.can_use_video, false);

  -- Yönetici onayında açık medya seçimi. `false` metin-only yayını zorlar;
  -- `true` izin bayraklarını aşan bilinçli görselli yayındır (audit'te izlenir).
  if p_include_media = false then
    v_images_allowed := false;
    v_videos_allowed := false;
  elsif p_include_media = true then
    v_images_allowed := true;
    v_videos_allowed := true;
  end if;

  -- İndirilen videolar dışında kalan (YouTube/Vimeo gibi) video bağlantıları
  -- gövdeye tıklanabilir bağlantı olarak eklenir.
  if v_videos_allowed and coalesce(array_length(v_item.video_urls, 1), 0) > 0 then
    select array_agg(u) into v_video_links
    from unnest(v_item.video_urls) as u
    where u ~* '^https?://'
      and not exists (
        select 1
        from jsonb_array_elements(coalesce(v_item.media, '[]'::jsonb)) as e
        where e->>'source_url' = u
      );

    if coalesce(array_length(v_video_links, 1), 0) > 0 then
      v_video_section := E'\n\n## Video\n' || array_to_string(
        array(select '🎬 [Videoyu izle](' || u || ')' from unnest(v_video_links) as u),
        E'\n'
      );
    end if;
  end if;

  -- `posts.body` üst sınırı 2000 karakterdir. Video bağlantıları kesilmesin
  -- diye önce onlara yer ayrılır, ana metin kalan alana sığdırılır.
  v_body := left(v_body, greatest(0, 2000 - char_length(coalesce(v_video_section, ''))))
    || coalesce(v_video_section, '');

  insert into public.posts (author_id, body, visibility, city)
  values (v_publisher.id, v_body, 'public', 'Trabzon')
  returning id into v_post_id;

  -- Tüm indirilen görseller (en fazla 10) ve videolar sırayla bağlanır.
  -- Görseller önce gelir; kapak görseli ilk fotoğraf olur.
  if jsonb_typeof(v_item.media) = 'array' then
    for v_entry in
      select value
      from jsonb_array_elements(v_item.media) as t(value)
      order by (case when coalesce(value->>'media_type', value->>'type', 'image') = 'video' then 1 else 0 end),
               coalesce(nullif(value->>'sort_order', '')::int, 0)
    loop
      exit when v_slot >= 10;
      v_path := nullif(btrim(coalesce(v_entry->>'storage_path', '')), '');
      if v_path is null then
        continue;
      end if;
      v_type := case
        when coalesce(v_entry->>'media_type', v_entry->>'type', 'image') = 'video' then 'video'
        else 'image'
      end;
      if v_type = 'image' and not v_images_allowed then
        continue;
      end if;
      if v_type = 'video' and not v_videos_allowed then
        continue;
      end if;

      insert into public.post_media (post_id, storage_path, media_type, width, height, duration_ms, sort_order)
      values (
        v_post_id,
        v_path,
        v_type,
        nullif(v_entry->>'width', '')::integer,
        nullif(v_entry->>'height', '')::integer,
        nullif(v_entry->>'duration_ms', '')::integer,
        v_slot
      )
      on conflict do nothing;

      v_media_paths := v_media_paths || v_path;
      v_slot := v_slot + 1;
    end loop;
  end if;

  -- Eski kayıtlarda yalnızca tek görsel yolu vardır.
  if v_slot = 0 and v_images_allowed
     and nullif(btrim(coalesce(v_item.image_storage_path, '')), '') is not null then
    insert into public.post_media (post_id, storage_path, media_type, sort_order)
    values (v_post_id, v_item.image_storage_path, 'image', 0);
    v_media_paths := array[v_item.image_storage_path];
  end if;

  if p_include_media is distinct from true
     and coalesce(v_settings.media_publish_requires_permission, false)
     and not coalesce(v_perm.can_use_images, false) then
    v_media_paths := array[]::text[];
  end if;

  insert into public.news_publication_links (
    item_id, post_id, connection_id, kind, mode, status, published_at, created_by
  ) values (
    v_item.id, v_post_id, v_c.id, 'external_source', v_link_mode, 'published', now(), p_actor
  )
  on conflict (item_id, post_id) do update
    set status = 'published', published_at = now(), removed_at = null, removed_reason = null;

  update public.news_source_items
     set status = 'published',
         post_id = v_post_id,
         license_snapshot = jsonb_build_object(
           'license_status', v_c.license_status,
           'publish_mode', v_mode,
           'can_republish_text', v_perm.can_republish_text,
           'can_republish_summary', v_perm.can_republish_summary,
           'can_use_images', v_perm.can_use_images,
           'can_use_video', v_perm.can_use_video,
           'attribution_required', v_perm.attribution_required,
           'attribution_text', v_attribution,
           'editorial_body', v_editorial,
           'media_gallery', v_slot,
           'captured_at', now()
         )
   where id = v_item.id;

  update public.news_api_connections
     set last_success_at = now()
   where id = v_c.id;

  perform public.news_notify_followers(
    v_post_id, v_item.title, v_item.summary, v_publisher.id
  );

  return jsonb_build_object(
    'published', true,
    'post_id', v_post_id,
    'publisher', v_publisher.username::text,
    'mode', v_link_mode,
    'editorial_body', v_editorial,
    'media_paths', v_media_paths,
    'video_links', coalesce(v_video_links, array[]::text[])
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Yönetici onayı: medya seçimi yayın fonksiyonuna iletilir.
-- ---------------------------------------------------------------------------
create or replace function public.admin_news_item_approve(
  p_item_id uuid,
  p_note text default null,
  p_include_media boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.manage', false);
  v_result jsonb;
begin
  v_result := public.news_publish_item(p_item_id, v_admin, p_include_media);

  perform public.tz_admin_audit(
    'news.item.approve', 'Haber yönetici onayıyla yayımlandı', 'news_source_item', p_item_id::text,
    jsonb_build_object(
      'post_id', v_result->>'post_id',
      'note', p_note,
      'include_media', p_include_media
    )
  );

  return v_result;
end;
$$;

revoke all on function public.news_publish_item(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.news_publish_item(uuid, uuid, boolean) to service_role;
revoke all on function public.admin_news_item_approve(uuid, text, boolean) from public, anon;
grant execute on function public.admin_news_item_approve(uuid, text, boolean) to authenticated, service_role;
