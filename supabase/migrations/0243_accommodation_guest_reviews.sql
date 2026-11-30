-- =============================================================================
-- TRABZONE KONAKLAMA — Misafir/ziyaretçi yorumları ve fotoğrafları
--
-- Otel detay sayfasındaki "deneyimini paylaş" paneli bu RPC'leri kullanır:
--   * acc_public_reviews  : yayınlanan yorumlar + fotoğraflar + kendi yorumum
--   * acc_review_submit   : giriş yapmış herkesin yorum/fotoğraf göndermesi
--
-- Ziyaretçi yorumu tekildir: aynı kullanıcı aynı tesis için ikinci bir yorum
-- oluşturmaz, mevcut yorumunu düzenler. Konaklaması tamamlanmış misafirin
-- yorumu otomatik olarak rezervasyona bağlanır ve "doğrulanmış konaklama"
-- olarak işaretlenir.
-- =============================================================================

set search_path = public, extensions;

-- -----------------------------------------------------------------------------
-- 1. Yorum fotoğrafları
-- -----------------------------------------------------------------------------
alter table public.acc_reviews
  add column if not exists photo_paths text[] not null default '{}'::text[];

-- Ziyaretçi yorumu tesis + kullanıcı başına tekildir. Rezervasyon yorumları
-- kendi rezervasyon kimliğiyle ayrıldığı için bu kısıttan etkilenmez.
create unique index if not exists acc_reviews_guest_unique_idx
  on public.acc_reviews (property_id, guest_user_id)
  where reservation_id is null;

create index if not exists acc_reviews_photos_idx
  on public.acc_reviews using gin (photo_paths)
  where cardinality(photo_paths) > 0;

-- -----------------------------------------------------------------------------
-- 2. Herkese açık yorum listesi
--
-- Detay ekranı 12 yorumla sınırlı gömülü listeyi değil bu RPC'yi kullanır:
-- fotoğraflar, doğrulanmış konaklama işareti ve "kendi yorumum" tek turda
-- gelir. Anonim ziyaretçi de okuyabilir; my_review yalnızca giriş yapmış
-- kullanıcı için dolar.
-- -----------------------------------------------------------------------------
create or replace function public.acc_public_reviews(
  p_property_id uuid,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_items jsonb;
  v_my jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'reservation_id', r.reservation_id,
    'guest_name', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username, 'Misafir'),
    'guest_avatar_path', pr.avatar_path,
    'rating', r.rating,
    'cleanliness', r.cleanliness,
    'staff_score', r.staff_score,
    'location_score', r.location_score,
    'value_score', r.value_score,
    'comment', r.comment,
    'owner_reply', r.owner_reply,
    'photo_paths', coalesce(r.photo_paths, '{}'::text[]),
    'stay_verified', r.reservation_id is not null,
    'created_at', r.created_at
  ) order by r.created_at desc), '[]'::jsonb)
  into v_items
  from (
    select *
    from public.acc_reviews
    where property_id = p_property_id
      and status = 'published'
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 100))
  ) r
  left join public.profiles pr on pr.id = r.guest_user_id;

  if v_uid is not null then
    select to_jsonb(x)
    into v_my
    from (
      select
        r.id,
        r.reservation_id,
        coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username, 'Misafir') as guest_name,
        pr.avatar_path as guest_avatar_path,
        r.rating,
        r.cleanliness,
        r.staff_score,
        r.location_score,
        r.value_score,
        r.comment,
        r.owner_reply,
        coalesce(r.photo_paths, '{}'::text[]) as photo_paths,
        (r.reservation_id is not null) as stay_verified,
        r.status,
        r.created_at
      from public.acc_reviews r
      left join public.profiles pr on pr.id = r.guest_user_id
      where r.property_id = p_property_id
        and r.guest_user_id = v_uid
      order by r.created_at desc
      limit 1
    ) x;
  end if;

  return jsonb_build_object(
    'items', v_items,
    'my_review', v_my,
    'count', (
      select count(*) from public.acc_reviews
      where property_id = p_property_id and status = 'published'
    ),
    'average', (
      select coalesce(round(avg(rating)::numeric, 2), 0)
      from public.acc_reviews
      where property_id = p_property_id and status = 'published'
    )
  );
end;
$$;

grant execute on function public.acc_public_reviews(uuid, integer)
  to anon, authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 3. Ziyaretçi yorumu gönder / düzenle
-- -----------------------------------------------------------------------------
create or replace function public.acc_review_submit(
  p_property_id uuid,
  p_rating integer,
  p_comment text default null,
  p_cleanliness integer default null,
  p_staff_score integer default null,
  p_location_score integer default null,
  p_value_score integer default null,
  p_photo_paths text[] default '{}'::text[]
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_prop public.acc_properties%rowtype;
  v_reservation_id uuid;
  v_review public.acc_reviews%rowtype;
  v_existing public.acc_reviews%rowtype;
  v_paths text[] := coalesce(p_photo_paths, '{}'::text[]);
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_path text;
  v_avg numeric;
  v_count integer;
  v_guest_name text;
  v_guest_avatar text;
begin
  select * into v_prop
  from public.acc_properties
  where id = p_property_id;

  if not found then
    raise exception 'property_not_found' using errcode = 'P0002';
  end if;

  if v_prop.status <> 'published' and not public.acc_can(v_prop.id, 'read') then
    raise exception 'property_not_available' using errcode = 'P0002';
  end if;

  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;

  if p_cleanliness is not null and p_cleanliness not between 1 and 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;
  if p_staff_score is not null and p_staff_score not between 1 and 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;
  if p_location_score is not null and p_location_score not between 1 and 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;
  if p_value_score is not null and p_value_score not between 1 and 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;

  if v_comment is not null and length(v_comment) > 1000 then
    raise exception 'invalid_comment' using errcode = '22023';
  end if;

  if coalesce(array_length(v_paths, 1), 0) > 6 then
    raise exception 'too_many_review_photos' using errcode = '22023';
  end if;

  foreach v_path in array v_paths loop
    if v_path is null
      or length(v_path) < 8
      or length(v_path) > 400
      or left(v_path, length(v_uid::text) + 1) <> v_uid::text || '/'
    then
      raise exception 'invalid_review_photo_path' using errcode = '22023';
    end if;
  end loop;

  if v_comment is null and coalesce(array_length(v_paths, 1), 0) = 0 then
    raise exception 'review_content_required' using errcode = '22023';
  end if;

  -- Misafirin tamamlanmış konaklaması varsa yorum rezervasyona bağlanır;
  -- böylece "doğrulanmış konaklama" işareti ve otel yanıtı akışı çalışır.
  select r.id into v_reservation_id
  from public.acc_reservations r
  where r.property_id = p_property_id
    and r.guest_user_id = v_uid
    and r.status in ('checked_out', 'completed')
    and not exists (
      select 1 from public.acc_reviews ar
      where ar.reservation_id = r.id and ar.guest_user_id <> v_uid
    )
  order by r.check_out desc
  limit 1;

  select * into v_existing
  from public.acc_reviews
  where property_id = p_property_id
    and guest_user_id = v_uid
  order by created_at desc
  limit 1;

  if found then
    update public.acc_reviews
       set rating = p_rating,
           cleanliness = p_cleanliness,
           staff_score = p_staff_score,
           location_score = p_location_score,
           value_score = p_value_score,
           comment = v_comment,
           photo_paths = v_paths,
           reservation_id = coalesce(reservation_id, v_reservation_id)
     where id = v_existing.id
    returning * into v_review;
  else
    insert into public.acc_reviews (
      property_id, reservation_id, guest_user_id, rating,
      cleanliness, staff_score, location_score, value_score,
      comment, photo_paths
    ) values (
      p_property_id, v_reservation_id, v_uid, p_rating,
      p_cleanliness, p_staff_score, p_location_score, p_value_score,
      v_comment, v_paths
    )
    returning * into v_review;
  end if;

  select round(avg(rating)::numeric, 2), count(*)
  into v_avg, v_count
  from public.acc_reviews
  where property_id = p_property_id and status = 'published';

  update public.acc_properties
     set rating_avg = coalesce(v_avg, 0),
         rating_count = coalesce(v_count, 0)
   where id = p_property_id;

  insert into public.acc_activity (
    property_id, actor_id, action, entity_type, entity_id, detail
  ) values (
    p_property_id, v_uid, 'review_submitted', 'acc_reviews', v_review.id::text,
    jsonb_build_object(
      'rating', v_review.rating,
      'photos', coalesce(array_length(v_paths, 1), 0),
      'verified_stay', v_review.reservation_id is not null
    )
  );

  if v_prop.owner_id is not null and v_prop.owner_id <> v_uid then
    insert into public.notifications (
      user_id, actor_id, kind, title, body, entity_type, entity_id, route
    ) values (
      v_prop.owner_id, v_uid, 'accommodation_review',
      'Yeni misafir yorumu',
      left(coalesce(v_comment, 'Misafir fotoğraf paylaştı.'), 120),
      'accommodation_review', v_review.id::text,
      '/konaklama/yonetim/yorumlar?property=' || p_property_id::text
    );
  end if;

  select
    coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username, 'Misafir'),
    pr.avatar_path
  into v_guest_name, v_guest_avatar
  from public.profiles pr
  where pr.id = v_uid;

  return jsonb_build_object(
    'id', v_review.id,
    'reservation_id', v_review.reservation_id,
    'guest_name', coalesce(v_guest_name, 'Misafir'),
    'guest_avatar_path', v_guest_avatar,
    'rating', v_review.rating,
    'cleanliness', v_review.cleanliness,
    'staff_score', v_review.staff_score,
    'location_score', v_review.location_score,
    'value_score', v_review.value_score,
    'comment', v_review.comment,
    'owner_reply', v_review.owner_reply,
    'photo_paths', coalesce(v_review.photo_paths, '{}'::text[]),
    'stay_verified', v_review.reservation_id is not null,
    'status', v_review.status,
    'created_at', v_review.created_at
  );
end;
$$;

grant execute on function public.acc_review_submit(uuid, integer, text, integer, integer, integer, integer, text[])
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Rezervasyon yorumunu da tekilleştir
--
-- Eski "Değerlendir" akışı, ziyaretçi yorumu olan bir misafir için ikinci bir
-- satır açabiliyordu. Artık mevcut yorum güncellenir; rezervasyon bağı eklenir.
-- -----------------------------------------------------------------------------
create or replace function public.acc_review_create(
  p_reservation_id uuid,
  p_rating int,
  p_comment text default null,
  p_cleanliness int default null,
  p_staff_score int default null,
  p_location_score int default null,
  p_value_score int default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  r public.acc_reservations%rowtype;
  v_review public.acc_reviews%rowtype;
  v_existing public.acc_reviews%rowtype;
  v_avg numeric;
  v_count int;
begin
  if p_rating not between 1 and 5 then
    raise exception 'invalid_rating' using errcode = '22023';
  end if;

  select * into r
  from public.acc_reservations
  where id = p_reservation_id and guest_user_id = v_uid;

  if not found then
    raise exception 'reservation_not_found' using errcode = 'P0002';
  end if;

  if r.status not in ('checked_out', 'completed') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  select * into v_existing
  from public.acc_reviews
  where property_id = r.property_id
    and guest_user_id = v_uid
  order by created_at desc
  limit 1;

  if found then
    update public.acc_reviews
       set reservation_id = r.id,
           rating = p_rating,
           cleanliness = p_cleanliness,
           staff_score = p_staff_score,
           location_score = p_location_score,
           value_score = p_value_score,
           comment = nullif(btrim(coalesce(p_comment, '')), '')
     where id = v_existing.id
    returning * into v_review;
  else
    insert into public.acc_reviews (
      property_id, reservation_id, guest_user_id, rating,
      cleanliness, staff_score, location_score, value_score, comment
    ) values (
      r.property_id, r.id, v_uid, p_rating,
      p_cleanliness, p_staff_score, p_location_score, p_value_score,
      nullif(btrim(coalesce(p_comment, '')), '')
    )
    returning * into v_review;
  end if;

  select round(avg(rating)::numeric, 2), count(*)
  into v_avg, v_count
  from public.acc_reviews
  where property_id = r.property_id and status = 'published';

  update public.acc_properties
     set rating_avg = coalesce(v_avg, 0),
         rating_count = coalesce(v_count, 0)
   where id = r.property_id;

  return to_jsonb(v_review);
end;
$$;

grant execute on function public.acc_review_create(uuid, int, text, int, int, int, int)
  to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Otel paneli yorum listesi: fotoğraflar ve doğrulanmış konaklama bilgisi
-- -----------------------------------------------------------------------------
create or replace function public.acc_reviews_list(
  p_property_id uuid,
  p_status text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.acc_require(p_property_id, 'read');
  v_items jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'reservation_id', r.reservation_id,
    'guest_name', coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username, 'Misafir'),
    'guest_avatar_path', pr.avatar_path,
    'rating', r.rating,
    'cleanliness', r.cleanliness,
    'staff_score', r.staff_score,
    'location_score', r.location_score,
    'value_score', r.value_score,
    'comment', r.comment,
    'owner_reply', r.owner_reply,
    'photo_paths', coalesce(r.photo_paths, '{}'::text[]),
    'stay_verified', r.reservation_id is not null,
    'status', r.status,
    'created_at', r.created_at,
    'replied_at', r.replied_at
  ) order by r.created_at desc), '[]'::jsonb)
  into v_items
  from public.acc_reviews r
  join public.profiles pr on pr.id = r.guest_user_id
  where r.property_id = p_property_id
    and (p_status is null or p_status = 'all' or r.status = p_status);

  return jsonb_build_object(
    'items', v_items,
    'average', (
      select coalesce(round(avg(rating)::numeric, 2), 0)
      from public.acc_reviews
      where property_id = p_property_id and status = 'published'
    ),
    'count', (
      select count(*) from public.acc_reviews
      where property_id = p_property_id and status = 'published'
    )
  );
end;
$$;

grant execute on function public.acc_reviews_list(uuid, text)
  to authenticated, service_role;
