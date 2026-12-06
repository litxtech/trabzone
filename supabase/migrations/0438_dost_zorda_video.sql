-- 0438_dost_zorda_video.sql
-- Dost Zorda çağrılarına kısa video eki (en çok 2, istemci tarafında
-- 30 sn'ye kırpılır). `help_create_request` ve `help_request_public_json`
-- gövdeleri 0437 ile birebir; yalnızca `video_paths` taşıması eklendi.

alter table public.help_requests
  add column if not exists video_paths text[] not null default '{}';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'help_requests_videos'
  ) then
    alter table public.help_requests
      add constraint help_requests_videos check (cardinality(video_paths) <= 2);
  end if;
end $$;

create or replace function public.help_request_public_json(
  r public.help_requests,
  p_user_id uuid,
  p_show_exact boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_show_coords boolean;
begin
  -- approx koordinatlar 'district' modunda tamamen gizli; 'accepted' ve
  -- 'meetup' modlarında herkese açık kart yaklaşık alanı gösterir.
  v_show_coords := r.share_mode in ('approx','accepted','meetup');

  return jsonb_build_object(
    'id', r.id,
    'user_id', r.user_id,
    'category', r.category,
    'sub_kind', r.sub_kind,
    'title', r.title,
    'description', r.description,
    'details', case when r.user_id = p_user_id or p_show_exact then r.details else '{}'::jsonb end,
    'urgency', r.urgency,
    'status', r.status,
    'city', r.city,
    'district', r.district,
    'share_mode', r.share_mode,
    'approx_lat', case when v_show_coords then r.approx_lat else null end,
    'approx_lng', case when v_show_coords then r.approx_lng else null end,
    'lat', case when p_show_exact then r.lat else null end,
    'lng', case when p_show_exact then r.lng else null end,
    'meetup_point', case when p_show_exact then r.meetup_point else null end,
    'audience', r.audience,
    'contact_pref', r.contact_pref,
    'photo_paths', r.photo_paths,
    'video_paths', r.video_paths,
    'offer_count', r.offer_count,
    'accepted_offer_id', r.accepted_offer_id,
    'requester_confirmed_at', r.requester_confirmed_at,
    'helper_confirmed_at', r.helper_confirmed_at,
    'resolved_at', r.resolved_at,
    'expires_at', r.expires_at,
    'created_at', r.created_at
  );
end;
$$;

revoke all on function public.help_request_public_json(public.help_requests, uuid, boolean)
  from public, anon, authenticated;

create or replace function public.help_create_request(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_category text;
  v_sub_kind text;
  v_title text;
  v_description text;
  v_urgency text;
  v_share_mode text;
  v_audience text;
  v_contact_pref text;
  v_city text;
  v_district text;
  v_lat numeric;
  v_lng numeric;
  v_meetup text;
  v_details jsonb;
  v_photos text[];
  v_videos text[];
  v_client_key uuid;
  v_hours int;
  v_id uuid;
  v_recipients int := 0;
  v_open_count int;
  v_daily int;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.profiles where id = v_uid and account_status in ('suspended','deleted')
  ) then
    raise exception 'account_not_allowed' using errcode = '42501';
  end if;

  v_client_key := nullif(p_payload ->> 'client_key', '')::uuid;

  -- İdempotency: aynı istemci anahtarıyla gelen tekrar mevcut çağrıyı döner.
  if v_client_key is not null then
    select id into v_id from public.help_requests
     where client_key = v_client_key and user_id = v_uid;
    if found then
      return jsonb_build_object('id', v_id, 'idempotent', true);
    end if;
  end if;

  v_category := lower(coalesce(nullif(trim(p_payload ->> 'category'), ''), 'other'));
  if v_category not in ('vehicle','shelter','transport','essentials','health','safety','other') then
    raise exception 'invalid_category' using errcode = '22023';
  end if;

  v_sub_kind := left(nullif(trim(coalesce(p_payload ->> 'sub_kind', '')), ''), 60);
  v_title := left(trim(coalesce(p_payload ->> 'title', '')), 120);
  v_description := left(nullif(trim(coalesce(p_payload ->> 'description', '')), ''), 800);

  if char_length(v_title) < 3 then
    raise exception 'title_required' using errcode = '22023';
  end if;

  v_urgency := lower(coalesce(nullif(trim(p_payload ->> 'urgency'), ''), 'normal'));
  if v_urgency not in ('low','normal','high','critical') then
    raise exception 'invalid_urgency' using errcode = '22023';
  end if;

  v_share_mode := lower(coalesce(nullif(trim(p_payload ->> 'share_mode'), ''), 'approx'));
  if v_share_mode not in ('district','approx','accepted','meetup') then
    raise exception 'invalid_share_mode' using errcode = '22023';
  end if;

  v_audience := lower(coalesce(nullif(trim(p_payload ->> 'audience'), ''), 'district'));
  if v_audience not in ('nearby','district','city','community') then
    raise exception 'invalid_audience' using errcode = '22023';
  end if;

  v_contact_pref := lower(coalesce(nullif(trim(p_payload ->> 'contact_pref'), ''), 'chat'));
  if v_contact_pref not in ('chat','any') then
    raise exception 'invalid_contact_pref' using errcode = '22023';
  end if;

  v_city := left(nullif(trim(coalesce(p_payload ->> 'city', '')), ''), 80);
  v_district := left(nullif(trim(coalesce(p_payload ->> 'district', '')), ''), 80);
  v_meetup := left(nullif(trim(coalesce(p_payload ->> 'meetup_point', '')), ''), 200);
  v_details := coalesce(nullif(p_payload -> 'details', 'null'::jsonb), '{}'::jsonb);
  if jsonb_typeof(v_details) <> 'object' or pg_column_size(v_details) > 4096 then
    raise exception 'invalid_details' using errcode = '22023';
  end if;

  v_lat := nullif(p_payload ->> 'lat', '')::numeric;
  v_lng := nullif(p_payload ->> 'lng', '')::numeric;
  if (v_lat is null) <> (v_lng is null) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;
  if v_lat is not null and (v_lat not between -90 and 90 or v_lng not between -180 and 180) then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  select coalesce(array_agg(x), '{}'::text[]) into v_photos
    from (select left(e, 400) as x from jsonb_array_elements_text(
            coalesce(nullif(p_payload -> 'photo_paths', 'null'::jsonb), '[]'::jsonb)) e limit 4) q;

  select coalesce(array_agg(x), '{}'::text[]) into v_videos
    from (select left(e, 400) as x from jsonb_array_elements_text(
            coalesce(nullif(p_payload -> 'video_paths', 'null'::jsonb), '[]'::jsonb)) e limit 2) q;

  -- Oran sınırları: en fazla 3 açık çağrı, günde 8 yeni çağrı.
  select count(*) into v_open_count from public.help_requests
   where user_id = v_uid and status in ('open','in_progress');
  if v_open_count >= 3 then
    raise exception 'too_many_open' using errcode = '22023';
  end if;

  select count(*) into v_daily from public.help_requests
   where user_id = v_uid and created_at > now() - interval '24 hours';
  if v_daily >= 8 then
    raise exception 'rate_limited' using errcode = '22023';
  end if;

  -- Tekrarlanan çağrı kontrolü: aynı kategori + alt tür hâlâ açıksa yeni
  -- çağrı yerine mevcut çağrıyı döndür.
  select id into v_id from public.help_requests
   where user_id = v_uid and category = v_category
     and coalesce(sub_kind, '') = coalesce(v_sub_kind, '')
     and status in ('open','in_progress')
   order by created_at desc limit 1;
  if found then
    return jsonb_build_object('id', v_id, 'duplicate', true);
  end if;

  v_hours := least(greatest(coalesce((p_payload ->> 'ttl_hours')::int, 24), 1), 168);

  insert into public.help_requests (
    user_id, client_key, category, sub_kind, title, description, details,
    urgency, status, city, district, lat, lng, approx_lat, approx_lng,
    share_mode, meetup_point, audience, contact_pref, photo_paths, video_paths, expires_at
  ) values (
    v_uid, v_client_key, v_category, v_sub_kind, v_title, v_description, v_details,
    v_urgency, 'open', v_city, v_district, v_lat, v_lng,
    round(v_lat, 2), round(v_lng, 2),
    v_share_mode, v_meetup, v_audience, v_contact_pref, v_photos, v_videos,
    now() + make_interval(hours => v_hours)
  ) returning id into v_id;

  perform public.help_log_event(v_id, v_uid, 'created',
    jsonb_build_object('category', v_category, 'audience', v_audience));
  perform public.help_log_event(v_id, v_uid, 'published');

  -- Hedef kitleye kontrollü dağıtım: gövdede konum/kişisel veri yok.
  v_recipients := public.help_notify_audience(
    v_id, v_uid,
    'Yardım çağrısı: ' || v_title,
    coalesce(v_district, v_city, 'Trabzon') || ' civarında bir dostumuz destek bekliyor.',
    '/help/request/' || v_id::text,
    case when v_audience = 'community' then 300 else 150 end
  );

  return jsonb_build_object('id', v_id, 'recipients', v_recipients);
end;
$$;

revoke all on function public.help_create_request(jsonb) from public, anon;
grant execute on function public.help_create_request(jsonb) to authenticated;
