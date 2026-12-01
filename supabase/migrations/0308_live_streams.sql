-- 0308: Canlı yayınlar — tek kişilik yayın temeli (Aşama 1)
--
-- Kapsam: tek yayıncı + LiveKit odası. Ortak yayın katılımcıları
-- (live_stream_participants), izleyici listesi, katılım istekleri,
-- yasaklar, bildirimler ve moderasyon sonraki aşamalarda aynı şema
-- ailesine eklenecek; `room_name` her yayın için ayrı LiveKit odasıdır.

create table if not exists public.live_streams (
  id                uuid primary key default gen_random_uuid(),
  host_id           uuid not null references public.profiles (id) on delete cascade,
  title             text not null default '',
  status            text not null default 'live',
  room_name         text not null,
  started_at        timestamptz not null default now(),
  ended_at          timestamptz,
  viewer_count      integer not null default 0,
  peak_viewer_count integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint live_streams_status_check check (status in ('live', 'ended')),
  constraint live_streams_title_length check (char_length(title) <= 120),
  constraint live_streams_counts_non_negative check (viewer_count >= 0 and peak_viewer_count >= 0)
);

create unique index if not exists live_streams_room_key on public.live_streams (room_name);
create index if not exists live_streams_active_idx
  on public.live_streams (started_at desc) where status = 'live';
create index if not exists live_streams_host_idx
  on public.live_streams (host_id, started_at desc);
-- Bir kullanıcının aynı anda tek aktif yayını olur; ikinci başlatma
-- unique_violation ile yakalanıp `already_live` olarak döner.
create unique index if not exists live_streams_one_live_per_host
  on public.live_streams (host_id) where status = 'live';

-- ---------------------------------------------------------------------------
-- RLS: yayınlar tüm oturum açmış kullanıcılara okunur; yazma yalnızca
-- security definer RPC'ler üzerinden yapılır (durum geçişleri sunucuda
-- doğrulanır, istemci status alanını doğrudan güncelleyemez).
-- ---------------------------------------------------------------------------
alter table public.live_streams enable row level security;

drop policy if exists live_streams_select on public.live_streams;
create policy live_streams_select on public.live_streams
  for select to authenticated
  using (true);

revoke all on public.live_streams from anon, authenticated;
grant select on public.live_streams to authenticated;

-- ---------------------------------------------------------------------------
-- Yayın başlat: satır + LiveKit oda adı sunucuda üretilir.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_start(p_title text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_row   public.live_streams;
begin
  if char_length(v_title) > 120 then
    raise exception 'invalid_title' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.account_status <> 'active'
  ) then
    raise exception 'account_restricted' using errcode = 'P0001';
  end if;

  insert into public.live_streams (host_id, title, room_name)
  values (v_uid, v_title, 'live-' || gen_random_uuid()::text)
  returning * into v_row;

  return to_jsonb(v_row);
exception
  when unique_violation then
    raise exception 'already_live' using errcode = 'P0001';
end;
$$;

revoke all on function public.live_stream_start(text) from public, anon;
grant execute on function public.live_stream_start(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Yayın bitir: yalnızca yayıncı (veya yönetici) sonlandırabilir.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_end(p_stream_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.live_streams;
begin
  select * into v_row
  from public.live_streams
  where id = p_stream_id
  for update;

  if not found or v_row.status <> 'live' then
    raise exception 'stream_not_found' using errcode = 'P0001';
  end if;
  if v_row.host_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.live_streams
  set status = 'ended',
      ended_at = now(),
      updated_at = now()
  where id = p_stream_id
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.live_stream_end(uuid) from public, anon;
grant execute on function public.live_stream_end(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Aktif yayın listesi: yayıncı profil özetiyle birlikte jsonb döner.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_active()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_agg(item order by (item ->> 'started_at') desc),
    '[]'::jsonb
  )
  from (
    select jsonb_build_object(
      'id',                 s.id,
      'host_id',            s.host_id,
      'title',              s.title,
      'status',             s.status,
      'started_at',         s.started_at,
      'ended_at',           s.ended_at,
      'viewer_count',       s.viewer_count,
      'peak_viewer_count',  s.peak_viewer_count,
      'host_username',      p.username,
      'host_first_name',    p.first_name,
      'host_last_name',     p.last_name,
      'host_avatar_path',   p.avatar_path,
      'host_is_verified',   p.is_verified
    ) as item
    from public.live_streams s
    join public.profiles p on p.id = s.host_id
    where s.status = 'live'
      and p.account_status = 'active'
    order by s.started_at desc
    limit 100
  ) t;
$$;

revoke all on function public.live_stream_active() from public, anon;
grant execute on function public.live_stream_active() to authenticated;
