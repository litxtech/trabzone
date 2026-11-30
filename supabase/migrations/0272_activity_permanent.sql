-- 0272: Süresiz aktivite ("Ben Buradayım" kalıcı paylaşım)
--
-- Kullanıcı süre seçmeyebilir: duration_minutes NULL = süresiz. expires_at
-- kolonu NOT NULL kalır; süresiz kayıtlarda uzak-gelecek sentinel
-- (now() + interval '100 years') yazılır — böylece activity_list,
-- activity_join, place_active_now ve checkin_nearby içindeki
-- `expires_at > now()` filtrelerinin hiçbiri değişmek zorunda kalmaz.
-- İstemci "süresiz" rozeti duration_minutes is null üzerinden gösterir.

begin;

alter table public.activities
  alter column duration_minutes drop not null;

alter table public.activities
  drop constraint activities_duration_check;
alter table public.activities
  add constraint activities_duration_check
  check (duration_minutes is null or duration_minutes in (60, 180, 360, 720, 1440));

comment on column public.activities.duration_minutes is
  'null = süresiz aktivite; expires_at uzak-gelecek sentinel taşır';

-- ---------------------------------------------------------------------------
-- activity_create: p_duration_minutes = null → süresiz (0270 sürümü üzerine)
-- ---------------------------------------------------------------------------
drop function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid, boolean);

create function public.activity_create(
  p_items           jsonb,
  p_body            text default null,
  p_media           jsonb default '[]'::jsonb,
  p_visibility      text default 'public',
  p_place_label     text default null,
  p_place_lat       double precision default null,
  p_place_lng       double precision default null,
  p_share_location  boolean default false,
  p_duration_minutes integer default 180,
  p_place_id        uuid default null,
  p_hide_profile    boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_post_id  uuid;
  v_duration integer := p_duration_minutes;
  v_label    text := nullif(trim(coalesce(p_place_label, '')), '');
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_lat      double precision;
  v_lng      double precision;
  v_place    public.places%rowtype;
  v_expires  timestamptz;
begin
  perform public.activity_validate_items(p_items);

  -- null süre = süresiz aktivite; sayısal değerler izinli listeyle sınırlı.
  if v_duration is not null and v_duration not in (60, 180, 360, 720, 1440) then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('activity_create', 8, interval '1 day');

  -- Mekân kaydı: yalnızca yayınlanmış işletmeler bağlanabilir; ad/koordinat
  -- işletmeden gelir (kullanıcı konumu değil).
  if p_place_id is not null then
    select * into v_place
      from public.places
     where id = p_place_id and status = 'published';
    if not found then
      raise exception 'place_not_found' using errcode = 'P0002';
    end if;
    v_label := coalesce(v_label, v_place.name);
    v_lat := v_place.lat;
    v_lng := v_place.lng;
  end if;

  -- Açıklama opsiyoneldir: boş bırakılırsa gönderi gövdesi aktivite
  -- öğelerinden üretilir; feed boş gövde kabul etmez.
  if v_body is null
     and coalesce(jsonb_array_length(coalesce(p_media, '[]'::jsonb)), 0) = 0 then
    select string_agg(
             trim(concat_ws(' ', it ->> 'emoji', it ->> 'label')),
             ' · '
           )
      into v_body
      from jsonb_array_elements(p_items) it;
  end if;

  -- Canlı konum yalnızca açık rıza ile ve mekân seçilmediyse; işletme
  -- koordinatı kamusal bilgi olduğundan rıza gerektirmez.
  if v_place.id is null
     and coalesce(p_share_location, false) and p_place_lat is not null and p_place_lng is not null
     and p_place_lat between -90 and 90 and p_place_lng between -180 and 180 then
    v_lat := round(p_place_lat::numeric, 3)::double precision;
    v_lng := round(p_place_lng::numeric, 3)::double precision;
  elsif v_place.id is null then
    v_lat := null;
    v_lng := null;
  end if;

  -- Kullanıcı başına tek aktif aktivite: eskisi otomatik sonlanır.
  update public.activities
     set ended_at = now()
   where user_id = v_uid and ended_at is null;

  v_post_id := (public.feed_create_post(v_body, coalesce(p_media, '[]'::jsonb),
                                        coalesce(p_visibility, 'public'), v_label) ->> 'id')::uuid;

  -- Süresiz aktivitede expires_at uzak geleceğe yazılır; mevcut tüm
  -- `expires_at > now()` filtreleri değişmeden çalışmaya devam eder.
  v_expires := case
    when v_duration is null then now() + interval '100 years'
    else now() + make_interval(mins => v_duration)
  end;

  insert into public.activities (
    post_id, user_id, items, place_label, place_id, place_lat, place_lng,
    share_location, duration_minutes, expires_at, hide_from_profile
  )
  values (
    v_post_id, v_uid, p_items, left(v_label, 120), v_place.id, v_lat, v_lng,
    coalesce(p_share_location, false), v_duration, v_expires,
    coalesce(p_hide_profile, false)
  );

  perform public.safety_log_activity(v_uid, 'activity.created',
    jsonb_build_object('post_id', v_post_id, 'duration', v_duration), 'app');

  return jsonb_build_object(
    'id', v_post_id,
    'post_id', v_post_id,
    'expires_at', v_expires,
    'duration_minutes', v_duration
  );
end;
$$;

revoke all on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid, boolean) from public, anon;
grant execute on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer, uuid, boolean) to authenticated;

commit;
