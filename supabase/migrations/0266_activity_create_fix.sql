-- 0266: "Şu An Trabzon'da" düzeltmeleri
--
-- 1) activity_create, mekân etiketi boşken place_label'a '' yazıyordu;
--    activities_place_label_check (1-120 karakter) ihlal edilip her
--    etiketsiz paylaşım invalid_input ile düşüyordu. Artık NULL yazılır.
-- 2) Açıklama opsiyonel: gövde + medya boşken feed 'empty_post' veriyordu.
--    Gövde boşsa aktivite öğelerinden üretilir ("☕ Kahvedeyim · 🚶 Geziyorum").
-- 3) activity_validate_items 'invalid_items' kodunu 'activity_invalid_items'
--    olarak değiştirir; marketplace sepetiyle aynı token'ı paylaşıp yanlış
--    mesaj göstermesin.

begin;

create or replace function public.activity_validate_items(p_items jsonb)
returns void
language plpgsql
immutable
as $$
declare
  v_item jsonb;
begin
  if jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1
     or jsonb_array_length(p_items) > 5 then
    raise exception 'activity_invalid_items' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or coalesce(char_length(trim(coalesce(v_item ->> 'label', ''))), 0) < 1
       or char_length(trim(coalesce(v_item ->> 'label', ''))) > 40
       or char_length(coalesce(v_item ->> 'emoji', '')) > 8
       or char_length(coalesce(v_item ->> 'code', '')) > 32 then
      raise exception 'activity_invalid_items' using errcode = '22023';
    end if;
  end loop;
end
$$;

create or replace function public.activity_create(
  p_items           jsonb,
  p_body            text default null,
  p_media           jsonb default '[]'::jsonb,
  p_visibility      text default 'public',
  p_place_label     text default null,
  p_place_lat       double precision default null,
  p_place_lng       double precision default null,
  p_share_location  boolean default false,
  p_duration_minutes integer default 180
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_post_id  uuid;
  v_duration integer := coalesce(p_duration_minutes, 180);
  v_label    text := nullif(trim(coalesce(p_place_label, '')), '');
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_lat      double precision;
  v_lng      double precision;
  v_expires  timestamptz;
begin
  perform public.activity_validate_items(p_items);

  if v_duration not in (60, 180, 360, 720, 1440) then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('activity_create', 8, interval '1 day');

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

  -- Koordinatlar yalnızca açık rıza ile; aksi halde yalnızca metin etiketi.
  if coalesce(p_share_location, false) and p_place_lat is not null and p_place_lng is not null
     and p_place_lat between -90 and 90 and p_place_lng between -180 and 180 then
    v_lat := round(p_place_lat::numeric, 3)::double precision;
    v_lng := round(p_place_lng::numeric, 3)::double precision;
  else
    v_lat := null;
    v_lng := null;
  end if;

  -- Kullanıcı başına tek aktif aktivite: eskisi otomatik sonlanır.
  update public.activities
     set ended_at = now()
   where user_id = v_uid and ended_at is null;

  -- Gönderi gövdesi mevcut feed kurallarıyla oluşturulur (medya doğrulama,
  -- görünürlük, çocuk kısıtları, günlük paylaşım limiti dahil).
  v_post_id := (public.feed_create_post(v_body, coalesce(p_media, '[]'::jsonb),
                                        coalesce(p_visibility, 'public'), v_label) ->> 'id')::uuid;

  v_expires := now() + make_interval(mins => v_duration);

  insert into public.activities (
    post_id, user_id, items, place_label, place_lat, place_lng,
    share_location, duration_minutes, expires_at
  )
  values (
    v_post_id, v_uid, p_items, left(v_label, 120), v_lat, v_lng,
    coalesce(p_share_location, false), v_duration, v_expires
  );

  perform public.safety_log_activity(v_uid, 'activity.created',
    jsonb_build_object('post_id', v_post_id, 'duration', v_duration), 'app');

  return jsonb_build_object(
    'id', v_post_id,
    'post_id', v_post_id,
    'expires_at', v_expires,
    'duration_minutes', v_duration
  );
end
$$;

revoke all on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer) from public, anon;
grant execute on function public.activity_create(jsonb, text, jsonb, text, text, double precision, double precision, boolean, integer) to authenticated;

commit;
