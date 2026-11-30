-- ---------------------------------------------------------------------------
-- 0284 — Kullanıcı oturum (session) takibi
--
-- Amaç: admin panelinde her kullanıcı için "en son ne zaman girdi" ve
-- "her girişte kaç dakika kaldı" bilgisi.
--
-- Akış:
--   Uygulama açılışında + uygulama öndeyken 60 sn'de bir `session_ping`
--   çağrılır. İstemci her soğuk açılışta (ve 30 dk'dan uzun arka plan
--   dönüşünde) yeni bir session_key üretir → her "giriş" ayrı satır olur.
--   Oturum süresi ≈ last_seen_at - started_at (son ping'ten hesaplanır).
--
--   Aynı RPC profile_private.last_seen_at'i de tazeler; admin kullanıcı
--   listesi ve detayındaki "Son görülme" alanı artık gerçek veriye bağlanır.
-- ---------------------------------------------------------------------------
set search_path = public;

create table if not exists public.user_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  session_key  text not null check (char_length(session_key) between 8 and 80),
  platform     text,
  app_version  text,
  user_agent   text,
  started_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (user_id, session_key)
);

create index if not exists user_sessions_user_started_idx
  on public.user_sessions (user_id, started_at desc);

alter table public.user_sessions enable row level security;
revoke all on public.user_sessions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Oturum ping'i: upsert + son görülme tazeleme.
-- last_seen_at güncellemesi 45 sn'den sık yapılmaz (yazma yükü azaltma);
-- süre hesabı için yeterli çözünürlük.
-- ---------------------------------------------------------------------------
create or replace function public.session_ping(
  p_session_key text,
  p_platform    text default null,
  p_app_version text default null,
  p_user_agent  text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_key text := left(btrim(coalesce(p_session_key, '')), 80);
begin
  if v_uid is null then
    raise exception 'auth_required' using errcode = '28000';
  end if;
  if char_length(v_key) < 8 then
    raise exception 'invalid_session_key' using errcode = '22023';
  end if;

  insert into public.user_sessions (user_id, session_key, platform, app_version, user_agent)
  values (
    v_uid,
    v_key,
    nullif(left(coalesce(p_platform, ''), 20), ''),
    nullif(left(coalesce(p_app_version, ''), 40), ''),
    nullif(left(coalesce(p_user_agent, ''), 240), '')
  )
  on conflict (user_id, session_key) do update
    set last_seen_at = case
          when user_sessions.last_seen_at < now() - interval '45 seconds' then now()
          else user_sessions.last_seen_at
        end,
        platform    = coalesce(excluded.platform, user_sessions.platform),
        app_version = coalesce(excluded.app_version, user_sessions.app_version);

  update public.profile_private
     set last_seen_at = now()
   where user_id = v_uid;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.session_ping(text, text, text, text) from public, anon;
grant execute on function public.session_ping(text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: kullanıcının son oturumları (detay paneli için).
-- ---------------------------------------------------------------------------
create or replace function public.admin_user_sessions(p_user_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('user.view');

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',            s.id,
      'platform',      s.platform,
      'app_version',   s.app_version,
      'started_at',    s.started_at,
      'last_seen_at',  s.last_seen_at,
      'duration_minutes', greatest(
        0,
        round(extract(epoch from (s.last_seen_at - s.started_at)) / 60)::int
      ),
      'is_active', s.last_seen_at > now() - interval '3 minutes'
    ) order by s.started_at desc)
    from (
      select *
        from public.user_sessions
       where user_id = p_user_id
       order by started_at desc
       limit 15
    ) s
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_user_sessions(uuid) from public, anon;
grant execute on function public.admin_user_sessions(uuid) to authenticated;
