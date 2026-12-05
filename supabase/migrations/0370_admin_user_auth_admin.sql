-- 0370: admin kullanıcı kimlik/mail yönetimi
--
-- admin_user_identities   → auth.users email + bağlı kimlikler (provider listesi)
-- admin_user_email_set    → hesabı ilk/eski maile bağla (auth.users + email identity)
-- admin_user_unlink_identity → sonradan bağlanan mail/provider kimliğini kaldır
--
-- Not: şifre gösterimi mümkün değil — Supabase auth.users şifreyi bcrypt hash
-- olarak saklar; yalnızca sıfırlama yapılabilir.

create or replace function public.admin_user_identities(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  perform public.tz_admin_require('user.action', true);
  return jsonb_build_object(
    'user_id', p_user_id,
    'email', (select u.email from auth.users u where u.id = p_user_id),
    'email_confirmed_at', (select u.email_confirmed_at from auth.users u where u.id = p_user_id),
    'last_sign_in_at', (select u.last_sign_in_at from auth.users u where u.id = p_user_id),
    'identities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id,
        'provider', i.provider,
        'email', i.identity_data ->> 'email',
        'created_at', i.created_at,
        'last_sign_in_at', i.last_sign_in_at
      ) order by i.created_at)
        from auth.identities i
       where i.user_id = p_user_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_user_email_set(p_user_id uuid, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid   uuid := public.tz_admin_require('user.action', true);
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email' using errcode = '22023';
  end if;

  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'user_not_found' using errcode = '22023';
  end if;

  if exists (select 1 from auth.users where lower(email) = v_email and id <> p_user_id) then
    raise exception 'email_in_use' using errcode = '23505';
  end if;

  update auth.users
     set email = v_email,
         email_change = '',
         email_change_confirm_status = 0,
         email_confirmed_at = coalesce(email_confirmed_at, now()),
         updated_at = now()
   where id = p_user_id;

  update auth.identities
     set identity_data = jsonb_set(identity_data, '{email}', to_jsonb(v_email)),
         updated_at = now()
   where user_id = p_user_id
     and provider = 'email';

  perform public.tz_admin_audit(
    'user.email_set', 'Kullanıcı e-postası admin tarafından güncellendi',
    'profile', p_user_id::text, jsonb_build_object('email', v_email)
  );

  return jsonb_build_object('user_id', p_user_id, 'email', v_email);
end;
$$;

create or replace function public.admin_user_unlink_identity(p_user_id uuid, p_identity_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_uid      uuid := public.tz_admin_require('user.action', true);
  v_identity record;
  v_count    integer;
  v_primary  text;
begin
  select i.id, i.provider, i.identity_data ->> 'email' as email
    into v_identity
    from auth.identities i
   where i.id = p_identity_id and i.user_id = p_user_id;
  if not found then
    raise exception 'identity_not_found' using errcode = 'P0002';
  end if;

  select count(*) into v_count from auth.identities where user_id = p_user_id;
  if v_count <= 1 then
    raise exception 'last_identity' using errcode = '22023';
  end if;

  -- Birincil e-posta kimliği kaldırılamaz: önce admin_user_email_set ile
  -- hesabı eski/başka maile bağlayın.
  select u.email into v_primary from auth.users u where u.id = p_user_id;
  if v_identity.provider = 'email'
     and lower(coalesce(v_identity.email, '')) = lower(coalesce(v_primary, '')) then
    raise exception 'primary_identity' using errcode = '22023';
  end if;

  delete from auth.identities where id = p_identity_id;

  perform public.tz_admin_audit(
    'user.identity_unlinked', 'Kullanıcı kimliği admin tarafından kaldırıldı',
    'profile', p_user_id::text,
    jsonb_build_object('provider', v_identity.provider, 'email', v_identity.email)
  );

  return jsonb_build_object(
    'user_id', p_user_id,
    'removed', jsonb_build_object('provider', v_identity.provider, 'email', v_identity.email)
  );
end;
$$;

revoke all on function public.admin_user_identities(uuid) from public, anon;
revoke all on function public.admin_user_email_set(uuid, text) from public, anon;
revoke all on function public.admin_user_unlink_identity(uuid, uuid) from public, anon;
grant execute on function public.admin_user_identities(uuid) to authenticated;
grant execute on function public.admin_user_email_set(uuid, text) to authenticated;
grant execute on function public.admin_user_unlink_identity(uuid, uuid) to authenticated;
