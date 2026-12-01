-- ---------------------------------------------------------------------------
-- 0311 — Admin: "şu anda aktif" kullanıcılar
--
-- user_sessions.last_seen_at (SessionTracker 60 sn'de bir ping atar) ve
-- profile_private.last_seen_at üzerinden son 5 dakikada hareketi olan
-- kullanıcıları döndürür. Admin kullanıcı yönetimi sayfasındaki
-- "Şu anda aktif" bölümünü besler.
-- ---------------------------------------------------------------------------
set search_path = public;

create or replace function public.admin_online_users(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  perform public.tz_admin_require('user.view');

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',             u.id,
      'username',       u.username,
      'display_name',   u.display_name,
      'avatar_path',    u.avatar_path,
      'account_status', u.account_status,
      'platform',       u.platform,
      'app_version',    u.app_version,
      'session_started_at', u.session_started_at,
      'last_seen_at',   u.last_seen_at
    ) order by u.last_seen_at desc)
    from (
      select
        p.id,
        p.username::text as username,
        p.display_name,
        p.avatar_path,
        p.account_status,
        ls.platform,
        ls.app_version,
        ls.started_at as session_started_at,
        greatest(coalesce(pp.last_seen_at, '-infinity'::timestamptz),
                 coalesce(ls.last_seen_at, '-infinity'::timestamptz)) as last_seen_at
      from public.profiles p
      left join public.profile_private pp on pp.user_id = p.id
      left join lateral (
        select s.platform, s.app_version, s.started_at, s.last_seen_at
          from public.user_sessions s
         where s.user_id = p.id
         order by s.last_seen_at desc
         limit 1
      ) ls on true
      where greatest(coalesce(pp.last_seen_at, '-infinity'::timestamptz),
                     coalesce(ls.last_seen_at, '-infinity'::timestamptz))
            > now() - interval '5 minutes'
      order by last_seen_at desc
      limit v_limit
    ) u
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_online_users(integer) from public, anon;
grant execute on function public.admin_online_users(integer) to authenticated;
