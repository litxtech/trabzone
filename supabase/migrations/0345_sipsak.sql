-- 0345: Şipşak — bağımsız içerik türü (story'den ayrı)
--
-- Şipşak feed kenarındaki yüzen kontrolden erişilen, kendi veri modeli
-- olan ayrı bir özelliktir. Gizlilik kuralları stories ile aynıdır:
-- içerik sahibi + admin silebilir, görüntüleyenler listesi yalnızca
-- yazara açılır, engellenen kullanıcılar birbirini görmez.

-- Medya bucket'ı (görsel odaklı; 26 MB üst sınır stories ile aynı).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('sipsak', 'sipsak', true, 26214400,
   array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Storage politikalarına sipsak bucket'ını ekle (owner-klasör kuralı aynı).
drop policy if exists social_media_insert on storage.objects;
create policy social_media_insert
  on storage.objects for insert to authenticated
  with check (
    bucket_id in ('posts', 'stories', 'listing-images', 'sipsak')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists social_media_update on storage.objects;
create policy social_media_update
  on storage.objects for update to authenticated
  using (
    bucket_id in ('posts', 'stories', 'listing-images', 'sipsak')
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id in ('posts', 'stories', 'listing-images', 'sipsak')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists social_media_delete on storage.objects;
create policy social_media_delete
  on storage.objects for delete to authenticated
  using (
    bucket_id in ('posts', 'stories', 'listing-images', 'sipsak')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ---------------------------------------------------------------------------
-- Tablolar
-- ---------------------------------------------------------------------------
create table if not exists public.sipsaks (
  id                uuid primary key default gen_random_uuid(),
  author_id         uuid not null references public.profiles (id) on delete cascade,
  media_path        text not null,
  media_type        text not null default 'image',
  caption           text,
  -- Sürüklenebilir metin katmanı: {"text", "x", "y"} (0..1 normalize)
  overlay           jsonb,
  moderation_status text not null default 'visible',
  expires_at        timestamptz not null default (now() + interval '24 hours'),
  created_at        timestamptz not null default now(),
  constraint sipsaks_media_type_check check (media_type in ('image', 'video')),
  constraint sipsaks_path_check check (char_length(media_path) between 3 and 400),
  constraint sipsaks_caption_length check (caption is null or char_length(caption) <= 200),
  constraint sipsaks_moderation_check check (moderation_status in ('visible', 'hidden', 'removed')),
  constraint sipsaks_expiry_check check (expires_at > created_at)
);

create index if not exists sipsaks_author_idx on public.sipsaks (author_id, created_at desc);
create index if not exists sipsaks_expiry_idx on public.sipsaks (expires_at);

-- Tekil görüntüleme kaydı: (içerik, izleyen) çifti benzersiz; aynı kullanıcı
-- tekrar izlediğinde sayaç şişmez.
create table if not exists public.sipsak_views (
  sipsak_id uuid not null references public.sipsaks (id) on delete cascade,
  viewer_id uuid not null references public.profiles (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (sipsak_id, viewer_id)
);

create index if not exists sipsak_views_viewer_idx on public.sipsak_views (viewer_id);

-- ---------------------------------------------------------------------------
-- RLS: doğrudan tablo erişimi yalnızca okuma + görünür içerik
-- ---------------------------------------------------------------------------
alter table public.sipsaks enable row level security;
alter table public.sipsak_views enable row level security;

drop policy if exists sipsaks_select on public.sipsaks;
create policy sipsaks_select on public.sipsaks
  for select to authenticated
  using (
    moderation_status = 'visible'
    and expires_at > now()
    and public.can_view_profile_content(author_id)
  );

drop policy if exists sipsak_views_select on public.sipsak_views;
create policy sipsak_views_select on public.sipsak_views
  for select to authenticated
  using (viewer_id = auth.uid());

revoke all on public.sipsaks from anon, authenticated;
grant select on public.sipsaks to authenticated;

revoke all on public.sipsak_views from anon, authenticated;
grant select on public.sipsak_views to authenticated;

-- ---------------------------------------------------------------------------
-- RPC'ler
-- ---------------------------------------------------------------------------
create or replace function public.sipsak_create(
  p_media_path text,
  p_media_type text,
  p_caption    text  default null,
  p_overlay    jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_type    text := coalesce(nullif(trim(p_media_type), ''), 'image');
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
  perform public.safety_check_rate('sipsak_create', 30, interval '1 day');

  select count(*) into v_count
  from public.sipsaks s
  where s.author_id = v_uid and s.expires_at > now() and s.moderation_status = 'visible';

  if v_count >= 20 then
    raise exception 'sipsak_limit' using errcode = '22023';
  end if;

  insert into public.sipsaks (author_id, media_path, media_type, caption, overlay)
  values (v_uid, p_media_path, v_type, v_cap, v_overlay)
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.sipsak_create(text, text, text, jsonb) from public, anon;
grant execute on function public.sipsak_create(text, text, text, jsonb) to authenticated;

create or replace function public.sipsak_mark_viewed(p_sipsak_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (
    select 1 from public.sipsaks s
    where s.id = p_sipsak_id
      and s.expires_at > now()
      and s.moderation_status = 'visible'
      and public.can_view_profile_content(s.author_id)
  ) then
    raise exception 'sipsak_not_found' using errcode = '22023';
  end if;

  insert into public.sipsak_views (sipsak_id, viewer_id)
  values (p_sipsak_id, v_uid)
  on conflict do nothing;
end;
$$;

revoke all on function public.sipsak_mark_viewed(uuid) from public, anon;
grant execute on function public.sipsak_mark_viewed(uuid) to authenticated;

create or replace function public.tz_sipsak_items(p_author uuid, p_me uuid)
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
        'created_at', s.created_at,
        'expires_at', s.expires_at,
        'viewed', exists (
          select 1 from public.sipsak_views v
          where v.sipsak_id = s.id and v.viewer_id = p_me
        ),
        'view_count', case when p_author = p_me then (
          select count(*) from public.sipsak_views v where v.sipsak_id = s.id
        ) else null end
      )
      order by s.created_at asc
    ),
    '[]'::jsonb
  )
  from public.sipsaks s
  where s.author_id = p_author
    and s.expires_at > now()
    and s.moderation_status = 'visible';
$$;

revoke all on function public.tz_sipsak_items(uuid, uuid) from public, anon, authenticated;

create or replace function public.sipsak_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'author_id', g.author_id,
            'username', g.username,
            'first_name', g.first_name,
            'last_name', g.last_name,
            'avatar_path', g.avatar_path,
            'is_verified', g.is_verified,
            'is_me', g.author_id = v_uid,
            'has_unseen', g.has_unseen,
            'latest_at', g.latest_at,
            'items', public.tz_sipsak_items(g.author_id, v_uid)
          )
          order by (g.author_id = v_uid) desc, g.has_unseen desc, g.latest_at desc
        )
        from (
          select
            s.author_id,
            p.username,
            p.first_name,
            p.last_name,
            p.avatar_path,
            p.is_verified,
            max(s.created_at) as latest_at,
            bool_or(
              not exists (
                select 1 from public.sipsak_views v
                where v.sipsak_id = s.id and v.viewer_id = v_uid
              )
            ) as has_unseen
          from public.sipsaks s
            join public.profiles p on p.id = s.author_id
          where s.expires_at > now()
            and s.moderation_status = 'visible'
            and p.account_status = 'active'
            and not public.is_blocked(v_uid, s.author_id)
            and public.can_view_profile_content(s.author_id)
          group by s.author_id, p.username, p.first_name, p.last_name, p.avatar_path, p.is_verified
          order by max(s.created_at) desc
          limit 40
        ) g
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.sipsak_list() from public, anon;
grant execute on function public.sipsak_list() to authenticated;

create or replace function public.sipsak_delete(p_sipsak_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (
    select 1 from public.sipsaks s
    where s.id = p_sipsak_id and (s.author_id = v_uid or public.is_admin())
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  delete from public.sipsaks where id = p_sipsak_id;
end;
$$;

revoke all on function public.sipsak_delete(uuid) from public, anon;
grant execute on function public.sipsak_delete(uuid) to authenticated;

-- Görüntüleyenler listesi yalnızca içerik sahibine açık.
create or replace function public.sipsak_viewers(p_sipsak_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (
    select 1 from public.sipsaks s where s.id = p_sipsak_id and s.author_id = v_uid
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'viewed_at', v.viewed_at
          )
          order by v.viewed_at desc
        )
        from public.sipsak_views v
          join public.profiles p on p.id = v.viewer_id
        where v.sipsak_id = p_sipsak_id
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.sipsak_viewers(uuid) from public, anon;
grant execute on function public.sipsak_viewers(uuid) to authenticated;
