-- 0338: Uygulama içi moderasyon
--
-- Yetkili hesaplar (admin/super_admin ve izinli roller) artık yönetim paneline
-- girmeden uygulama içinden içerik kaldırıp kullanıcı yaptırımı uygulayabiliyor.
-- Bu migration istemcinin ihtiyaç duyduğu sunucu tarafı boşlukları kapatır:
--
--  * admin_user_action'a p_hours parametresi: saatlik askıya alma (1 saat,
--    24 saat gibi) desteklenir; p_days davranışı aynen korunur.
--  * moderator rolüne user.action / market.manage / realestate.manage izinleri:
--    içerik kaldırabilen moderatör hesap sahibine yaptırım da uygulayabilsin.
--  * live.moderate izni + live_stream_end'in bu izni kabul etmesi: canlı
--    yayını sonlandırma yalnızca adminlere değil izinli moderatörlere de açılır.
--
-- Her fonksiyon SECURITY DEFINER ve yetkiyi sunucuda yeniden denetler.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. İzin kataloğu + rol eşleşmeleri
-- ---------------------------------------------------------------------------

insert into public.admin_permissions (code, description_tr) values
  ('live.moderate', 'Canlı yayın sonlandırma ve izleyici moderasyonu')
on conflict (code) do update set description_tr = excluded.description_tr;

insert into public.admin_role_permissions (role_key, permission_code)
select v.role_key, v.permission_code
from (values
  ('admin',     'live.moderate'),
  ('moderator', 'live.moderate'),
  ('moderator', 'user.action'),
  ('moderator', 'market.manage'),
  ('moderator', 'realestate.manage')
) as v(role_key, permission_code)
where exists (select 1 from public.roles r where r.key = v.role_key)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 2. admin_user_action: saatlik askıya alma (p_hours)
-- ---------------------------------------------------------------------------

drop function public.admin_user_action(uuid, text, text, integer);

create or replace function public.admin_user_action(
  p_user_id uuid,
  p_action text,
  p_reason text default null,
  p_days integer default null,
  p_hours integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('user.action', true);
  v_action text := lower(trim(coalesce(p_action, '')));
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_row public.profiles%rowtype;
  v_is_target_super boolean;
  v_old_status text;
  v_new_status text;
  v_until timestamptz;
  v_title text;
  v_body text;
begin
  if p_user_id = v_uid then
    raise exception 'cannot_action_self' using errcode = '42501';
  end if;

  if v_action not in (
    'warn', 'suspend', 'ban', 'restrict', 'reactivate', 'verify', 'unverify',
    'remove_avatar', 'request_deletion', 'restore_deleted'
  ) then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  if v_action not in ('reactivate', 'verify', 'unverify') and (v_reason is null or char_length(v_reason) < 3) then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_row from public.profiles where id = p_user_id;
  if not found then
    raise exception 'user_not_found' using errcode = '22023';
  end if;

  select exists (
    select 1 from public.user_role_assignments a
    where a.user_id = p_user_id and a.role_key = 'super_admin'
      and (a.expires_at is null or a.expires_at > now())
  ) into v_is_target_super;

  if v_is_target_super and not public.is_super_admin() then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;

  v_old_status := v_row.account_status;

  if v_action = 'warn' then
    insert into public.admin_user_flags (user_id, warning_count, last_warning_at, updated_by, updated_at)
    values (p_user_id, 1, now(), v_uid, now())
    on conflict (user_id) do update
      set warning_count = public.admin_user_flags.warning_count + 1,
          last_warning_at = now(),
          updated_by = v_uid,
          updated_at = now();

    perform public.tz_notify(
      p_user_id, null, 'security', 'Hesabına uyarı verildi',
      left(v_reason, 500), 'profile', p_user_id::text, '/notifications'
    );

    perform public.tz_admin_audit(
      'user.warned', 'Kullanıcıya uyarı verildi', 'profile', p_user_id::text,
      jsonb_build_object('reason', left(v_reason, 400))
    );

    return jsonb_build_object('user_id', p_user_id, 'action', 'warn', 'account_status', v_row.account_status);
  end if;

  if v_action = 'suspend' then
    if p_hours is not null then
      if p_hours < 1 or p_hours > 87600 then
        raise exception 'invalid_hours' using errcode = '22023';
      end if;
      v_until := now() + make_interval(hours => p_hours);
      v_body := 'Hesabın ' || p_hours || ' saat süreyle askıya alındı. Gerekçe: ' || left(v_reason, 400);
    else
      if p_days is null or p_days < 1 or p_days > 3650 then
        raise exception 'invalid_days' using errcode = '22023';
      end if;
      v_until := now() + make_interval(days => p_days);
      v_body := 'Hesabın ' || p_days || ' gün süreyle askıya alındı. Gerekçe: ' || left(v_reason, 400);
    end if;
    v_new_status := 'suspended';
    v_title := 'Hesabın geçici olarak askıya alındı';
  elsif v_action = 'ban' then
    v_new_status := 'suspended';
    v_until := null;
    v_title := 'Hesabın kalıcı olarak kapatıldı';
    v_body := 'Hesabın kalıcı olarak kapatıldı. Gerekçe: ' || left(v_reason, 400);
  elsif v_action = 'restrict' then
    v_new_status := 'restricted';
    v_title := 'Hesabın kısıtlandı';
    v_body := 'Hesabında bazı özellikler kısıtlandı. Gerekçe: ' || left(v_reason, 400);
  elsif v_action = 'reactivate' then
    v_new_status := 'active';
    v_title := 'Hesabın yeniden etkinleştirildi';
    v_body := 'Hesabın yeniden etkinleştirildi.';
  elsif v_action = 'request_deletion' then
    v_new_status := 'deleted';
    v_title := 'Hesap silme süreci başlatıldı';
    v_body := 'Hesabın için silme süreci başlatıldı. Gerekçe: ' || left(v_reason, 400);
  elsif v_action = 'restore_deleted' then
    v_new_status := 'active';
    v_title := 'Hesabın geri yüklendi';
    v_body := 'Hesabın yeniden etkinleştirildi.';
  else
    v_new_status := v_old_status;
  end if;

  if v_action in ('verify', 'unverify') then
    update public.profiles
       set is_verified = (v_action = 'verify'),
           updated_at = now()
     where id = p_user_id;

    perform public.tz_admin_audit(
      case when v_action = 'verify' then 'user.verified' else 'user.unverified' end,
      case when v_action = 'verify' then 'Kullanıcı doğrulandı' else 'Kullanıcı doğrulaması kaldırıldı' end,
      'profile', p_user_id::text, '{}'::jsonb
    );

    return jsonb_build_object('user_id', p_user_id, 'action', v_action, 'is_verified', v_action = 'verify');
  end if;

  if v_action = 'remove_avatar' then
    update public.profiles set avatar_path = null, updated_at = now() where id = p_user_id;
    perform public.tz_notify(
      p_user_id, null, 'security', 'Profil görselin kaldırıldı',
      'Profil görselin moderasyon kuralları gereği kaldırıldı.', 'profile', p_user_id::text, '/settings/edit-profile'
    );
    perform public.tz_admin_audit(
      'user.avatar_removed', 'Profil görseli kaldırıldı', 'profile', p_user_id::text,
      jsonb_build_object('reason', left(v_reason, 400))
    );
    return jsonb_build_object('user_id', p_user_id, 'action', v_action);
  end if;

  update public.profiles
     set account_status = v_new_status,
         deletion_requested_at = case
           when v_action = 'request_deletion' then now()
           when v_action in ('reactivate', 'restore_deleted') then null
           else deletion_requested_at
         end,
         deletion_scheduled_at = case
           when v_action = 'request_deletion' then now() + interval '30 days'
           when v_action in ('reactivate', 'restore_deleted') then null
           else deletion_scheduled_at
         end,
         updated_at = now()
   where id = p_user_id;

  insert into public.admin_user_flags (user_id, suspended_until, ban_reason, updated_by, updated_at)
  values (
    p_user_id,
    v_until,
    case when v_action in ('ban', 'suspend') then left(v_reason, 500) else null end,
    v_uid,
    now()
  )
  on conflict (user_id) do update
    set suspended_until = excluded.suspended_until,
        ban_reason = excluded.ban_reason,
        updated_by = v_uid,
        updated_at = now();

  if v_action in ('reactivate', 'restore_deleted') then
    update public.admin_user_flags
       set suspended_until = null, ban_reason = null
     where user_id = p_user_id;
  end if;

  perform public.tz_notify(
    p_user_id, null,
    case when v_action in ('restrict', 'suspend', 'ban') then 'security' else 'system' end,
    v_title, v_body, 'profile', p_user_id::text, '/notifications'
  );

  perform public.tz_admin_audit(
    'user.' || v_action,
    case v_action
      when 'suspend' then 'Kullanıcı askıya alındı'
      when 'ban' then 'Kullanıcı kalıcı olarak yasaklandı'
      when 'restrict' then 'Kullanıcı kısıtlandı'
      when 'reactivate' then 'Kullanıcı yeniden etkinleştirildi'
      when 'request_deletion' then 'Hesap silme süreci başlatıldı'
      when 'restore_deleted' then 'Silinen hesap geri yüklendi'
      else 'Kullanıcı işlemi'
    end,
    'profile', p_user_id::text,
    jsonb_build_object(
      'old_status', v_old_status,
      'new_status', v_new_status,
      'suspended_until', v_until,
      'reason', left(coalesce(v_reason, ''), 400)
    )
  );

  return jsonb_build_object(
    'user_id', p_user_id,
    'action', v_action,
    'account_status', v_new_status,
    'suspended_until', v_until
  );
end;
$$;

revoke all on function public.admin_user_action(uuid, text, text, integer, integer) from public, anon;
grant execute on function public.admin_user_action(uuid, text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. live_stream_end: live.moderate izni (admin + moderator)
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
  if v_row.host_id <> v_uid
     and not public.is_admin()
     and not public.has_permission('live.moderate') then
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
