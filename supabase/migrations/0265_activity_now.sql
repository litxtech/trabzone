-- 0265: "Şu An Trabzon'da" — gerçek zamanlı sosyal aktivite sistemi
--
-- Aktivite = posts satırı (body/media/visibility/beğeni/yorum/şikâyet için
-- mevcut altyapı) + activities uzantısı (aktivite listesi, konum etiketi,
-- süre, bitiş zamanı). Katılım istekleri ayrı tabloda; kabul sonrası mevcut
-- DM altyapısı (chat_start_direct) ile iletişim kurulur.
--
-- Konum: koordinatlar yalnızca açık rıza ile (share_location=true) ve
-- 3 ondalık basamağa yuvarlanarak saklanır (~110 m). Liste yükümlerinde
-- koordinat sahibi dışına asla dönmez; herkese yalnızca place_label gider.

begin;

create table if not exists public.activities (
  post_id          uuid primary key references public.posts (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  items            jsonb not null,
  place_label      text,
  place_lat        double precision,
  place_lng        double precision,
  share_location   boolean not null default false,
  duration_minutes smallint not null,
  expires_at       timestamptz not null,
  ended_at         timestamptz,
  join_count       integer not null default 0,
  created_at       timestamptz not null default now(),
  constraint activities_items_check check (
    jsonb_typeof(items) = 'array'
    and jsonb_array_length(items) between 1 and 5
  ),
  constraint activities_duration_check check (
    duration_minutes in (60, 180, 360, 720, 1440)
  ),
  constraint activities_place_label_check check (
    place_label is null or char_length(place_label) between 1 and 120
  )
);

create index if not exists activities_active_idx
  on public.activities (expires_at)
  where ended_at is null;
create index if not exists activities_user_idx
  on public.activities (user_id, created_at desc);

create table if not exists public.activity_join_requests (
  id               uuid primary key default gen_random_uuid(),
  activity_post_id uuid not null references public.activities (post_id) on delete cascade,
  requester_id     uuid not null references public.profiles (id) on delete cascade,
  status           text not null default 'pending',
  created_at       timestamptz not null default now(),
  responded_at     timestamptz,
  constraint activity_join_requests_status_check check (
    status in ('pending', 'accepted', 'declined', 'cancelled')
  ),
  constraint activity_join_requests_unique unique (activity_post_id, requester_id)
);

create index if not exists activity_join_requests_req_idx
  on public.activity_join_requests (requester_id, created_at desc);

alter table public.activities enable row level security;
alter table public.activity_join_requests enable row level security;
revoke all on public.activities from anon, authenticated;
revoke all on public.activity_join_requests from anon, authenticated;

-- ---------------------------------------------------------------------------
-- yardımcı: aktivite öğelerinin şema denetimi
-- ---------------------------------------------------------------------------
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
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object'
       or coalesce(char_length(trim(coalesce(v_item ->> 'label', ''))), 0) < 1
       or char_length(trim(coalesce(v_item ->> 'label', ''))) > 40
       or char_length(coalesce(v_item ->> 'emoji', '')) > 8
       or char_length(coalesce(v_item ->> 'code', '')) > 32 then
      raise exception 'invalid_items' using errcode = '22023';
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- activity_create: post + aktivite kaydı; aynı anda tek aktif aktivite
-- ---------------------------------------------------------------------------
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
  v_lat      double precision;
  v_lng      double precision;
  v_expires  timestamptz;
begin
  perform public.activity_validate_items(p_items);

  if v_duration not in (60, 180, 360, 720, 1440) then
    raise exception 'invalid_duration' using errcode = '22023';
  end if;

  if p_body is not null and char_length(p_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  perform public.safety_check_rate('activity_create', 8, interval '1 day');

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
  v_post_id := (public.feed_create_post(p_body, coalesce(p_media, '[]'::jsonb),
                                        coalesce(p_visibility, 'public'), v_label) ->> 'id')::uuid;

  v_expires := now() + make_interval(mins => v_duration);

  insert into public.activities (
    post_id, user_id, items, place_label, place_lat, place_lng,
    share_location, duration_minutes, expires_at
  )
  values (
    v_post_id, v_uid, p_items, left(coalesce(v_label, ''), 120), v_lat, v_lng,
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

-- ---------------------------------------------------------------------------
-- activity_json: tek aktivitenin görüntüleyene özel yükü
-- ---------------------------------------------------------------------------
create or replace function public.activity_json(p_post_id uuid, p_me uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_a   public.activities%rowtype;
  v_me_join text;
  v_pending integer;
begin
  select * into v_a from public.activities where post_id = p_post_id;
  if not found then
    return null;
  end if;

  select jr.status into v_me_join
    from public.activity_join_requests jr
   where jr.activity_post_id = p_post_id
     and jr.requester_id = p_me
     and jr.status in ('pending', 'accepted')
   order by jr.created_at desc
   limit 1;

  select count(*) into v_pending
    from public.activity_join_requests jr
   where jr.activity_post_id = p_post_id
     and jr.status = 'pending';

  return jsonb_build_object(
    'post', public.tz_post_json(p_post_id, p_me),
    'activity', jsonb_build_object(
      'id', v_a.post_id,
      'user_id', v_a.user_id,
      'items', v_a.items,
      'place_label', v_a.place_label,
      'share_location', v_a.share_location,
      'duration_minutes', v_a.duration_minutes,
      'expires_at', v_a.expires_at,
      'ended_at', v_a.ended_at,
      'is_active', (v_a.ended_at is null and v_a.expires_at > now()),
      'join_count', v_a.join_count,
      'created_at', v_a.created_at,
      -- Koordinatlar yalnızca sahibine döner.
      'place_lat', case when p_me = v_a.user_id then v_a.place_lat end,
      'place_lng', case when p_me = v_a.user_id then v_a.place_lng end,
      'viewer_join_status', v_me_join,
      'pending_requests', case when p_me = v_a.user_id then v_pending end
    )
  );
end
$$;

-- ---------------------------------------------------------------------------
-- activity_list: aktif aktiviteler
-- p_sort: 'new' | 'friends' | 'nearby'  (nearby için p_lat/p_lng)
-- ---------------------------------------------------------------------------
create or replace function public.activity_list(
  p_sort  text default 'new',
  p_limit integer default 12,
  p_cursor timestamptz default null,
  p_lat   double precision default null,
  p_lng   double precision default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me    uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_sort  text := coalesce(nullif(trim(p_sort), ''), 'new');
  v_items jsonb;
  v_next  timestamptz;
begin
  if v_sort not in ('new', 'friends', 'nearby') then
    raise exception 'invalid_filter' using errcode = '22023';
  end if;

  with base as (
    select
      a.post_id,
      a.created_at,
      case when p_lat is not null and p_lng is not null and a.place_lat is not null
           then (a.place_lat - p_lat) * (a.place_lat - p_lat)
              + (a.place_lng - p_lng) * (a.place_lng - p_lng)
      end as dist2
    from public.activities a
      join public.posts p on p.id = a.post_id
      join public.profiles pr on pr.id = a.user_id
    where a.ended_at is null
      and a.expires_at > now()
      and p.moderation_status = 'visible'
      and pr.account_status = 'active'
      and not public.is_blocked(v_me, a.user_id)
      and (
        p.visibility = 'public'
        or p.author_id = v_me
        or public.is_following(p.author_id)
      )
      and (p_cursor is null or a.created_at < p_cursor)
      and (
        v_sort <> 'friends'
        or a.user_id = v_me
        or public.is_following(a.user_id)
      )
    order by
      case when v_sort = 'nearby' then dist2 end asc nulls last,
      a.created_at desc
    limit v_limit + 1
  ),
  numbered as (
    select b.*, row_number() over (
      order by case when v_sort = 'nearby' then b.dist2 end asc nulls last,
               b.created_at desc
    ) as rn
    from base b
  )
  select
    coalesce((
      select jsonb_agg(public.activity_json(n.post_id, v_me) order by n.rn)
      from numbered n where n.rn <= v_limit
    ), '[]'::jsonb),
    (select max(n.created_at) from numbered n where n.rn <= v_limit)
  into v_items, v_next;

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end
$$;

revoke all on function public.activity_list(text, integer, timestamptz, double precision, double precision) from public, anon;
grant execute on function public.activity_list(text, integer, timestamptz, double precision, double precision) to authenticated;

-- ---------------------------------------------------------------------------
-- activity_mine: aktif + geçmiş aktivitelerim
-- ---------------------------------------------------------------------------
create or replace function public.activity_mine()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(public.activity_json(a.post_id, v_me) order by a.created_at desc)
      from (
        select a2.post_id, a2.created_at
          from public.activities a2
         where a2.user_id = v_me
         order by a2.created_at desc
         limit 20
      ) a
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function public.activity_mine() from public, anon;
grant execute on function public.activity_mine() to authenticated;

-- ---------------------------------------------------------------------------
-- activity_end: sahibi aktiviteyi erken sonlandırır
-- ---------------------------------------------------------------------------
create or replace function public.activity_end(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.activities
     set ended_at = now()
   where post_id = p_post_id
     and user_id = v_uid
     and ended_at is null;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('id', p_post_id, 'ended', true);
end
$$;

revoke all on function public.activity_end(uuid) from public, anon;
grant execute on function public.activity_end(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- activity_join: katılım isteği gönder
-- ---------------------------------------------------------------------------
create or replace function public.activity_join(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_a   public.activities%rowtype;
  v_vis text;
  v_status text;
begin
  select a.* into v_a
    from public.activities a
   where a.post_id = p_post_id;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select p.visibility into v_vis
    from public.posts p
   where p.id = p_post_id;

  if v_a.user_id = v_uid then
    raise exception 'own_activity' using errcode = '22023';
  end if;

  if v_a.ended_at is not null or v_a.expires_at <= now() then
    raise exception 'activity_ended' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, v_a.user_id) or public.is_blocked(v_a.user_id, v_uid) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if v_vis = 'followers' and not public.is_following(v_a.user_id) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  perform public.safety_check_rate('activity_join', 20, interval '1 day');

  -- Bekleyen istek varsa dokunma; declined/cancelled istekler yeniden açılır.
  select status into v_status
    from public.activity_join_requests
   where activity_post_id = p_post_id and requester_id = v_uid;

  if v_status = 'pending' or v_status = 'accepted' then
    return jsonb_build_object('status', v_status, 'post_id', p_post_id);
  end if;

  insert into public.activity_join_requests (activity_post_id, requester_id, status)
  values (p_post_id, v_uid, 'pending')
  on conflict (activity_post_id, requester_id)
  do update set status = 'pending', created_at = now(), responded_at = null;

  perform public.safety_notify(
    v_a.user_id, 'activity_join_request', 'Aktivitene katılım isteği',
    'Bir kullanıcı aktivitene katılmak istiyor. İsteği Başvurularından yönetebilirsin.',
    'activity', p_post_id::text
  );

  return jsonb_build_object('status', 'pending', 'post_id', p_post_id);
end
$$;

revoke all on function public.activity_join(uuid) from public, anon;
grant execute on function public.activity_join(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- activity_join_cancel: kendi beklemedeki isteğimi geri çek
-- ---------------------------------------------------------------------------
create or replace function public.activity_join_cancel(p_post_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.activity_join_requests
     set status = 'cancelled', responded_at = now()
   where activity_post_id = p_post_id
     and requester_id = v_uid
     and status = 'pending';

  return jsonb_build_object('status', 'cancelled', 'post_id', p_post_id);
end
$$;

revoke all on function public.activity_join_cancel(uuid) from public, anon;
grant execute on function public.activity_join_cancel(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- activity_join_requests: aktivite sahibi istekleri listeler
-- ---------------------------------------------------------------------------
create or replace function public.activity_join_requests(p_post_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_items jsonb;
begin
  if not exists (
    select 1 from public.activities a
     where a.post_id = p_post_id and a.user_id = v_uid
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(item order by item ->> 'created_at' desc), '[]'::jsonb)
    into v_items
    from (
      select jsonb_build_object(
        'id', jr.id,
        'requester_id', jr.requester_id,
        'status', jr.status,
        'created_at', jr.created_at,
        'profile', jsonb_build_object(
          'username', pr.username,
          'first_name', pr.first_name,
          'last_name', pr.last_name,
          'avatar_path', pr.avatar_path
        )
      ) as item
      from public.activity_join_requests jr
        join public.profiles pr on pr.id = jr.requester_id
      where jr.activity_post_id = p_post_id
        and jr.status in ('pending', 'accepted')
    ) s;

  return jsonb_build_object('items', v_items);
end
$$;

revoke all on function public.activity_join_requests(uuid) from public, anon;
grant execute on function public.activity_join_requests(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- activity_join_respond: kabul / red
-- ---------------------------------------------------------------------------
create or replace function public.activity_join_respond(
  p_request_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_jr  public.activity_join_requests%rowtype;
  v_action text := lower(trim(coalesce(p_action, '')));
  v_owner uuid;
begin
  if v_action not in ('accept', 'decline') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  select * into v_jr
    from public.activity_join_requests jr
   where jr.id = p_request_id and jr.status = 'pending'
   for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0002';
  end if;

  select a.user_id into v_owner
    from public.activities a
   where a.post_id = v_jr.activity_post_id;

  if v_owner is distinct from v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.activity_join_requests
     set status = case v_action when 'accept' then 'accepted' else 'declined' end,
         responded_at = now()
   where id = p_request_id;

  if v_action = 'accept' then
    update public.activities
       set join_count = join_count + 1
     where post_id = v_jr.activity_post_id;

    perform public.safety_notify(
      v_jr.requester_id, 'activity_join_accepted', 'Katılım isteğin kabul edildi',
      'Aktivite sahibi isteğini kabul etti. Mesajlar bölümünden iletişime geçebilirsin.',
      'activity', v_jr.activity_post_id::text
    );
  end if;

  return jsonb_build_object(
    'id', p_request_id,
    'status', case v_action when 'accept' then 'accepted' else 'declined' end,
    'requester_id', v_jr.requester_id,
    'activity_post_id', v_jr.activity_post_id
  );
end
$$;

revoke all on function public.activity_join_respond(uuid, text) from public, anon;
grant execute on function public.activity_join_respond(uuid, text) to authenticated;

commit;
