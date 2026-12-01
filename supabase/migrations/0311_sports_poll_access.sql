-- 0311 — Mobil maç sayfasındaki anket yönetimi için hafif yetki sorgusu.
-- admin_me yerinefixture bazlı döner: sayfa yöneticisi yalnızca kapsamındaki
-- maçlarda true görür. Tam yetki kontrolü yine sports_admin_* RPC'lerindedir.

create or replace function public.sports_poll_access(p_fixture bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('can_manage', false, 'can_approve', false);
  end if;
  if p_fixture is null then
    -- Genel yetki sorgusu (ayarlar ekranı): merkez ekibi ya da en az bir
    -- maç kapsamı olan sayfa yöneticisi.
    return jsonb_build_object(
      'can_manage', public.sports_poll_is_staff(v_uid)
        or (public.tz_user_has_permission(v_uid, 'sports.polls.manage')
            and exists (select 1 from public.sports_poll_scopes s where s.user_id = v_uid)),
      'can_approve', public.tz_user_has_permission(v_uid, 'sports.manage')
    );
  end if;
  return jsonb_build_object(
    'can_manage', public.sports_poll_can_manage(p_fixture, v_uid),
    'can_approve', public.tz_user_has_permission(v_uid, 'sports.manage')
  );
end;
$$;

revoke all on function public.sports_poll_access(bigint) from public, anon;
grant execute on function public.sports_poll_access(bigint) to authenticated;
