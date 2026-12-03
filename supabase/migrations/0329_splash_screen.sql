-- 0329: Dinamik açılış ekranı ( splash contents )
--
-- Yönetici panelinden yüklenen görsel/video/Lottie açılış içerikleri.
-- Yayında tek kayıt olur; taslaklar ve arşivler korunur, böylece "önceki
-- görsele dön" yayınlama yoluyla yapılır. Medya dosyaları R2'de
-- `splash-media` kovasında durur; bu tablo yalnızca depo yolunu tutar.
--
-- Güvenlik: bütün yönetici RPC'leri SECURITY DEFINER'dır ve
-- tz_admin_require ile izin denetler. Public RPC yalnızca yayında olan tek
-- kaydı döner; tabloya doğrudan erişim yoktur.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Tablo
-- ---------------------------------------------------------------------------

create table if not exists public.splash_contents (
  id                    uuid primary key default gen_random_uuid(),
  title                 text not null,
  media_type            text not null check (media_type in ('image', 'video', 'lottie')),
  -- R2 nesne yolu: <uid>/r2/splash-....<ext> (kova adı yolda yok)
  storage_path          text not null,
  thumbnail_path        text,
  duration_ms           integer not null default 1800 check (duration_ms between 400 and 10000),
  transition_type       text not null default 'slide_down'
                        check (transition_type in ('fade', 'slide_up', 'slide_down', 'zoom')),
  transition_duration_ms integer not null default 400
                        check (transition_duration_ms between 100 and 2000),
  -- Odak noktası (0..1) ve yakınlaştırma: görselin hangi bölgesinin ekranda
  -- kalacağını belirler. 0.5/0.5 + 1.0 varsayılan merkez kırpmadır.
  focal_x               double precision not null default 0.5 check (focal_x between 0 and 1),
  focal_y               double precision not null default 0.5 check (focal_y between 0 and 1),
  zoom_scale            double precision not null default 1.0 check (zoom_scale between 1 and 3),
  status                text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  is_active             boolean not null default true,
  version               integer not null default 1,
  starts_at             timestamptz,
  ends_at               timestamptz,
  created_by            uuid references auth.users(id) on delete set null,
  published_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- Aynı anda yalnızca bir yayında içerik olabilir.
create unique index if not exists splash_contents_one_published
  on public.splash_contents (status) where status = 'published';

create index if not exists splash_contents_status_idx
  on public.splash_contents (status, is_active, starts_at, ends_at);

alter table public.splash_contents enable row level security;
-- RLS politikası yok: erişim yalnızca SECURITY DEFINER RPC'ler üzerinden.
revoke all on public.splash_contents from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Yardımcılar
-- ---------------------------------------------------------------------------

-- Depo yolu biçimi ve uzantı denetimi. R2 yolu `<uid>/r2/splash-...` olmalı;
-- böylece yanlış kovaya ait ya da rastgele nesne adresleri kaydedilemez.
create or replace function public.splash_valid_storage_path(p_path text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select p_path is not null
     and p_path ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/r2/splash-[A-Za-z0-9._-]{1,120}\.(jpg|jpeg|png|webp|gif|mp4|webm|json)$';
$$;

-- ---------------------------------------------------------------------------
-- 3. Admin RPC'leri
-- ---------------------------------------------------------------------------

create or replace function public.admin_splash_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('settings.view');
  return coalesce((
    select jsonb_agg(row_to_json(s) order by s.created_at desc)
    from public.splash_contents s
  ), '[]'::jsonb);
end;
$$;

create or replace function public.admin_splash_save(
  p_id                 uuid default null,
  p_title              text default null,
  p_media_type         text default null,
  p_storage_path       text default null,
  p_thumbnail_path     text default null,
  p_duration_ms        integer default null,
  p_transition_type    text default null,
  p_transition_duration_ms integer default null,
  p_focal_x            double precision default null,
  p_focal_y            double precision default null,
  p_zoom_scale         double precision default null,
  p_starts_at          timestamptz default null,
  p_ends_at            timestamptz default null,
  p_reason             text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('settings.manage');
  v_id uuid;
  v_row public.splash_contents;
begin
  if p_id is null then
    -- Yeni taslak: zorunlu alanlar.
    if coalesce(trim(p_title), '') = '' then
      raise exception 'title_required' using errcode = '22023';
    end if;
    if p_media_type not in ('image', 'video', 'lottie') then
      raise exception 'invalid_media_type' using errcode = '22023';
    end if;
    if not public.splash_valid_storage_path(p_storage_path) then
      raise exception 'invalid_storage_path' using errcode = '22023';
    end if;
    if p_ends_at is not null and p_starts_at is not null and p_ends_at <= p_starts_at then
      raise exception 'end_before_start' using errcode = '22023';
    end if;

    insert into public.splash_contents (
      title, media_type, storage_path, thumbnail_path,
      duration_ms, transition_type, transition_duration_ms,
      focal_x, focal_y, zoom_scale, starts_at, ends_at, created_by
    ) values (
      left(trim(p_title), 120), p_media_type, p_storage_path, p_thumbnail_path,
      coalesce(p_duration_ms, 1800), coalesce(p_transition_type, 'slide_down'),
      coalesce(p_transition_duration_ms, 400),
      coalesce(p_focal_x, 0.5), coalesce(p_focal_y, 0.5), coalesce(p_zoom_scale, 1.0),
      p_starts_at, p_ends_at, v_uid
    ) returning * into v_row;
    v_id := v_row.id;
  else
    select * into v_row from public.splash_contents where id = p_id for update;
    if not found then
      raise exception 'content_not_found' using errcode = '22023';
    end if;
    if v_row.status = 'published' then
      -- Yayındaki içeriğin ayarları doğrudan değiştirilemez; önce arşivlenip
      -- düzenlenmeli ya da yeni sürüm yayınlanmalıdır.
      raise exception 'published_content_locked' using errcode = '22023';
    end if;
    if p_title is not null then
      if trim(p_title) = '' then
        raise exception 'title_required' using errcode = '22023';
      end if;
      v_row.title := left(trim(p_title), 120);
    end if;
    if p_media_type is not null then
      if p_media_type not in ('image', 'video', 'lottie') then
        raise exception 'invalid_media_type' using errcode = '22023';
      end if;
      v_row.media_type := p_media_type;
    end if;
    if p_storage_path is not null then
      if not public.splash_valid_storage_path(p_storage_path) then
        raise exception 'invalid_storage_path' using errcode = '22023';
      end if;
      v_row.storage_path := p_storage_path;
    end if;
    if p_thumbnail_path is not null then
      v_row.thumbnail_path := p_thumbnail_path;
    end if;
    if p_duration_ms is not null then v_row.duration_ms := p_duration_ms; end if;
    if p_transition_type is not null then v_row.transition_type := p_transition_type; end if;
    if p_transition_duration_ms is not null then v_row.transition_duration_ms := p_transition_duration_ms; end if;
    if p_focal_x is not null then v_row.focal_x := p_focal_x; end if;
    if p_focal_y is not null then v_row.focal_y := p_focal_y; end if;
    if p_zoom_scale is not null then v_row.zoom_scale := p_zoom_scale; end if;
    if p_starts_at is not null or p_ends_at is not null then
      v_row.starts_at := p_starts_at;
      v_row.ends_at := p_ends_at;
    end if;
    if v_row.ends_at is not null and v_row.starts_at is not null and v_row.ends_at <= v_row.starts_at then
      raise exception 'end_before_start' using errcode = '22023';
    end if;

    update public.splash_contents set
      title = v_row.title,
      media_type = v_row.media_type,
      storage_path = v_row.storage_path,
      thumbnail_path = v_row.thumbnail_path,
      duration_ms = v_row.duration_ms,
      transition_type = v_row.transition_type,
      transition_duration_ms = v_row.transition_duration_ms,
      focal_x = v_row.focal_x,
      focal_y = v_row.focal_y,
      zoom_scale = v_row.zoom_scale,
      starts_at = v_row.starts_at,
      ends_at = v_row.ends_at,
      updated_at = now()
    where id = p_id
    returning * into v_row;
    v_id := p_id;
  end if;

  perform public.tz_admin_audit(
    'splash.save',
    'Açılış ekranı kaydedildi: ' || v_row.title,
    'splash_content',
    v_id::text,
    jsonb_build_object('media_type', v_row.media_type, 'status', v_row.status, 'reason', left(coalesce(p_reason, ''), 400))
  );

  return row_to_json(v_row);
end;
$$;

create or replace function public.admin_splash_publish(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('settings.manage');
  v_row public.splash_contents;
  v_prev public.splash_contents;
begin
  select * into v_row from public.splash_contents where id = p_id for update;
  if not found then
    raise exception 'content_not_found' using errcode = '22023';
  end if;
  if v_row.status = 'published' then
    return row_to_json(v_row);
  end if;

  -- Mevcut yayındaki içerik arşive alınır; hiçbir zaman silinmez.
  select * into v_prev from public.splash_contents where status = 'published' for update;
  if found then
    update public.splash_contents
    set status = 'archived', is_active = false, updated_at = now()
    where id = v_prev.id;
  end if;

  update public.splash_contents
  set status = 'published',
      is_active = true,
      version = version + 1,
      published_at = now(),
      updated_at = now()
  where id = p_id
  returning * into v_row;

  perform public.tz_admin_audit(
    'splash.publish',
    'Açılış ekranı yayına alındı: ' || v_row.title,
    'splash_content',
    p_id::text,
    jsonb_build_object(
      'version', v_row.version,
      'previous_id', v_prev.id,
      'reason', left(coalesce(p_reason, ''), 400)
    )
  );

  return row_to_json(v_row);
end;
$$;

create or replace function public.admin_splash_archive(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.splash_contents;
begin
  perform public.tz_admin_require('settings.manage');
  update public.splash_contents
  set status = 'archived', is_active = false, updated_at = now()
  where id = p_id and status = 'published'
  returning * into v_row;
  if not found then
    raise exception 'content_not_found' using errcode = '22023';
  end if;
  perform public.tz_admin_audit(
    'splash.archive',
    'Açılış ekranı yayından kaldırıldı: ' || v_row.title,
    'splash_content',
    p_id::text,
    jsonb_build_object('reason', left(coalesce(p_reason, ''), 400))
  );
  return row_to_json(v_row);
end;
$$;

create or replace function public.admin_splash_delete(p_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.splash_contents;
begin
  perform public.tz_admin_require('settings.manage');
  delete from public.splash_contents
  where id = p_id and status <> 'published'
  returning * into v_row;
  if not found then
    raise exception 'content_not_found' using errcode = '22023';
  end if;
  perform public.tz_admin_audit(
    'splash.delete',
    'Açılış ekranı taslağı silindi: ' || v_row.title,
    'splash_content',
    p_id::text,
    jsonb_build_object('reason', left(coalesce(p_reason, ''), 400))
  );
  return jsonb_build_object('id', p_id, 'deleted', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Public RPC: uygulama açılışta bunu okur
-- ---------------------------------------------------------------------------

create or replace function public.splash_active()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when s.id is null then null else jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'media_type', s.media_type,
    'storage_path', s.storage_path,
    'thumbnail_path', s.thumbnail_path,
    'duration_ms', s.duration_ms,
    'transition_type', s.transition_type,
    'transition_duration_ms', s.transition_duration_ms,
    'focal_x', s.focal_x,
    'focal_y', s.focal_y,
    'zoom_scale', s.zoom_scale,
    'version', s.version,
    'published_at', s.published_at
  ) end
  from public.splash_contents s
  where s.status = 'published'
    and s.is_active
    and (s.starts_at is null or s.starts_at <= now())
    and (s.ends_at is null or s.ends_at > now())
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- 5. Yetkiler ve grant'ler
-- ---------------------------------------------------------------------------

revoke all on function public.admin_splash_list() from public, anon;
revoke all on function public.admin_splash_save(uuid, text, text, text, text, integer, text, integer, double precision, double precision, double precision, timestamptz, timestamptz, text) from public, anon;
revoke all on function public.admin_splash_publish(uuid, text) from public, anon;
revoke all on function public.admin_splash_archive(uuid, text) from public, anon;
revoke all on function public.admin_splash_delete(uuid, text) from public, anon;
revoke all on function public.splash_valid_storage_path(text) from public, anon, authenticated;

grant execute on function public.admin_splash_list() to authenticated;
grant execute on function public.admin_splash_save(uuid, text, text, text, text, integer, text, integer, double precision, double precision, double precision, timestamptz, timestamptz, text) to authenticated;
grant execute on function public.admin_splash_publish(uuid, text) to authenticated;
grant execute on function public.admin_splash_archive(uuid, text) to authenticated;
grant execute on function public.admin_splash_delete(uuid, text) to authenticated;
grant execute on function public.splash_active() to anon, authenticated;
