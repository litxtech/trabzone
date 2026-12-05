-- 0347: Şipşak genişletmeleri
--
-- - visibility: 'public' | 'followers' (paylaşım ekranındaki hedef seçici)
-- - city: isteğe bağlı konum etiketi
-- - overlay şeması genişler: {text,x,y,color?,bg?} (renk + arka plan)
-- - sipsak_list gruplarına is_following bayrağı (galeri "Takip ettiklerin"
--   bölümü gerçek veriyle çalışır)
-- - Görünürlük kuralları RLS + mark_viewed + listeye işlenir.

alter table public.sipsaks
  add column if not exists visibility text not null default 'public',
  add column if not exists city text;

alter table public.sipsaks drop constraint if exists sipsaks_visibility_check;
alter table public.sipsaks
  add constraint sipsaks_visibility_check check (visibility in ('public', 'followers'));

alter table public.sipsaks drop constraint if exists sipsaks_city_length;
alter table public.sipsaks
  add constraint sipsaks_city_length check (city is null or char_length(city) <= 80);

-- 'followers' içeriği yalnızca takipçilere görünür (RLS).
drop policy if exists sipsaks_select on public.sipsaks;
create policy sipsaks_select on public.sipsaks
  for select to authenticated
  using (
    moderation_status = 'visible'
    and expires_at > now()
    and public.can_view_profile_content(author_id)
    and (
      visibility = 'public'
      or author_id = auth.uid()
      or public.is_following(author_id)
    )
  );

-- ---------------------------------------------------------------------------
-- RPC güncellemeleri
-- ---------------------------------------------------------------------------
create or replace function public.sipsak_create(
  p_media_path text,
  p_media_type text,
  p_caption    text  default null,
  p_overlay    jsonb default null,
  p_visibility text  default 'public',
  p_city       text  default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := public.tz_require_uid();
  v_type       text := coalesce(nullif(trim(p_media_type), ''), 'image');
  v_cap        text := nullif(trim(coalesce(p_caption, '')), '');
  v_visibility text := coalesce(nullif(trim(p_visibility), ''), 'public');
  v_city       text := nullif(trim(coalesce(p_city, '')), '');
  v_overlay    jsonb;
  v_text       text;
  v_x          double precision;
  v_y          double precision;
  v_color      text;
  v_bg         boolean;
  v_id         uuid;
  v_count      integer;
begin
  if v_type not in ('image', 'video') then
    raise exception 'invalid_media_type' using errcode = '22023';
  end if;

  if v_visibility not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if v_cap is not null and char_length(v_cap) > 200 then
    raise exception 'caption_too_long' using errcode = '22023';
  end if;

  if v_city is not null and char_length(v_city) > 80 then
    raise exception 'city_too_long' using errcode = '22023';
  end if;

  -- Overlay: {text,x,y} zorunlu; color (kısa metin) ve bg (bool) isteğe bağlı.
  -- Şema bozuksa reddetmek yerine katman düşürülür.
  if p_overlay is not null and jsonb_typeof(p_overlay) = 'object' then
    v_text := nullif(trim(coalesce(p_overlay ->> 'text', '')), '');
    begin
      v_x := (p_overlay ->> 'x')::double precision;
      v_y := (p_overlay ->> 'y')::double precision;
    exception when others then
      v_x := null;
      v_y := null;
    end;
    v_color := nullif(trim(coalesce(p_overlay ->> 'color', '')), '');
    if v_color is not null and char_length(v_color) > 12 then
      v_color := null;
    end if;
    v_bg := coalesce((p_overlay ->> 'bg')::boolean, false);
    if v_text is not null
       and char_length(v_text) <= 200
       and v_x between 0 and 1
       and v_y between 0 and 1 then
      v_overlay := jsonb_build_object(
        'text', v_text,
        'x', v_x,
        'y', v_y,
        'color', v_color,
        'bg', v_bg
      );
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

  insert into public.sipsaks (author_id, media_path, media_type, caption, overlay, visibility, city)
  values (v_uid, p_media_path, v_type, v_cap, v_overlay, v_visibility, v_city)
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

revoke all on function public.sipsak_create(text, text, text, jsonb) from public, anon;
revoke all on function public.sipsak_create(text, text, text, jsonb, text, text) from public, anon;
grant execute on function public.sipsak_create(text, text, text, jsonb, text, text) to authenticated;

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
      and (
        s.visibility = 'public'
        or s.author_id = v_uid
        or public.is_following(s.author_id)
      )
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
        'visibility', s.visibility,
        'city', s.city,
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
    and s.moderation_status = 'visible'
    and (
      s.visibility = 'public'
      or p_author = p_me
      or public.is_following(p_author)
    )
    and (
      p_author = p_me
      or not exists (
        select 1 from public.sipsak_views v
        where v.sipsak_id = s.id and v.viewer_id = p_me
      )
    );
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
            'is_following', public.is_following(g.author_id),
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
            and (
              s.visibility = 'public'
              or s.author_id = v_uid
              or public.is_following(s.author_id)
            )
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
