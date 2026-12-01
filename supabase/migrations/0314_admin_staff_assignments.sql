-- ---------------------------------------------------------------------------
-- 0314 — admin_staff_list: atama detayları (tarih, veren, süre)
--
-- Personel listesinde "hangi yetki, ne zaman verildi, kim verdi" görünsün
-- diye her kullanıcı için `assignments` dizisi döner:
--   [{ role_key, role_name, granted_at, expires_at, granted_by_name }]
-- `roles` (string[]) geriye dönük uyumluluk için korunur.
-- ---------------------------------------------------------------------------

create or replace function public.admin_staff_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('admin.manage');

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', s.user_id,
        'display_name', s.display_name,
        'username', s.username,
        'email', s.email,
        'roles', s.roles,
        'assignments', s.assignments,
        'last_seen_at', s.last_seen_at,
        'active_sessions', s.active_sessions
      ) order by s.display_name)
      from (
        select a.user_id,
               p.display_name,
               p.username::text as username,
               u.email::text as email,
               array_agg(a.role_key order by a.role_key) as roles,
               jsonb_agg(
                 jsonb_build_object(
                   'role_key', a.role_key,
                   'role_name', r.name,
                   'granted_at', a.granted_at,
                   'expires_at', a.expires_at,
                   'granted_by_name', coalesce(gp.display_name, gp.username::text)
                 )
                 order by a.granted_at desc
               ) as assignments,
               (select max(ss.last_seen_at) from public.admin_sessions ss where ss.user_id = a.user_id) as last_seen_at,
               (select count(*) from public.admin_sessions ss where ss.user_id = a.user_id and ss.revoked_at is null) as active_sessions
        from public.user_role_assignments a
        join public.profiles p on p.id = a.user_id
        join auth.users u on u.id = a.user_id
        left join public.roles r on r.key = a.role_key
        left join public.profiles gp on gp.id = a.granted_by
        where (a.expires_at is null or a.expires_at > now())
        group by a.user_id, p.display_name, p.username, u.email
      ) s
    ), '[]'::jsonb)
  );
end;
$$;
