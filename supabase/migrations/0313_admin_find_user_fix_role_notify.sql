-- ---------------------------------------------------------------------------
-- 0313 — admin_find_user alt sorgu takma adı hatası + rol atamada bildirim
--
-- 1) admin_find_user: içteki alt sorgu `public.profiles` için `p` takma adı
--    kullaniyordu ama `p` takma adı ancak alt sorgunun DIŞINDA tanımlıydı;
--    WHERE içinde `p.username` çözülemediği için fonksiyon hata veriyor ve
--    panelde "Sonuç bulunamadı" görünüyordu. Takma ad `pr` olarak düzeltildi.
--
-- 2) admin_assign_role: kullanıcıya yönetici/yetki rolü atandığında artık
--    `tz_notify` ile bildirim + push gider (kind='system'). Rol adı
--    `roles.name`'den okunur; self-assign'da tz_notify zaten sessiz geçer.
-- ---------------------------------------------------------------------------

create or replace function public.admin_find_user(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q text := nullif(trim(coalesce(p_query, '')), '');
begin
  perform public.tz_admin_require('admin.manage');

  if v_q is null or char_length(v_q) < 2 then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', pr.id,
      'display_name', pr.display_name,
      'username', pr.username,
      'email', u.email,
      'account_status', pr.account_status
    ) order by pr.display_name)
    from (
      select * from public.profiles
      where username::text ilike '%' || v_q || '%'
         or display_name ilike '%' || v_q || '%'
         or id::text = v_q
      order by created_at desc
      limit 20
    ) pr
    join auth.users u on u.id = pr.id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.admin_find_user(text) from public, anon;
grant execute on function public.admin_find_user(text) to authenticated;

create or replace function public.admin_assign_role(p_user_id uuid, p_role_key text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role_name text;
begin
  perform public.require_permission('admin.manage');

  select name into v_role_name from public.roles where key = p_role_key;
  if v_role_name is null then
    raise exception 'unknown_role' using errcode = '22023';
  end if;

  insert into public.user_role_assignments (user_id, role_key, granted_by)
  values (p_user_id, p_role_key, auth.uid())
  on conflict (user_id, role_key) do update set expires_at = null, granted_by = auth.uid();

  perform public.admin_log_action(
    'admin.role_assigned', 'Yönetici rolü atandı', 'profile', p_user_id::text,
    'success', jsonb_build_object('role', p_role_key)
  );

  perform public.tz_notify(
    p_user_id,
    auth.uid(),
    'system',
    'Yönetici yetkisi verildi',
    v_role_name || ' rolü hesabına tanımlandı. Bu yetkiyle yönetim panelindeki ilgili bölümlere erişebilirsin.',
    'profile',
    p_user_id::text,
    null
  );
end
$$;
