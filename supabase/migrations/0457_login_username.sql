-- 0457: kullanıcı adı + şifre ile giriş
--
-- Supabase Auth yalnızca e-posta ile giriş yapar. Giriş alanına kullanıcı adı
-- yazıldığında istemci önce bu fonksiyonu çağırır: kullanıcı adı profiles
-- tablosundan bulunur, şifre auth.users.encrypted_password ile DOĞRULANIR ve
-- yalnızca doğrulama başarılıysa e-posta döner. Böylece kullanıcı adı →
-- e-posta eşlemesi şifresiz sorgulanamaz; yanlış kullanıcı adı, OAuth-only
-- hesap ve yanlış şifre aynı 'invalid_credentials' hatasını verir.
--
-- İstemci dönen e-postayla normal signInWithPassword çağrısını yapar; oturum
-- açma, rate limit ve "email not confirmed" kontrolleri Supabase Auth'ta kalır.

create or replace function public.resolve_login_identifier(p_identifier text, p_password text)
returns text
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  v_uid   uuid;
  v_hash  text;
  v_email text;
begin
  if p_identifier is null or char_length(trim(p_identifier)) = 0 then
    raise exception 'invalid_credentials' using errcode = '28000';
  end if;

  if p_password is null or char_length(p_password) = 0 then
    raise exception 'password_required' using errcode = '28000';
  end if;

  select u.id, u.encrypted_password, u.email::text
    into v_uid, v_hash, v_email
    from public.profiles p
    join auth.users u on u.id = p.id
   where lower(p.username) = lower(trim(p_identifier))
      or lower(u.email::text) = lower(trim(p_identifier))
   limit 1;

  if v_uid is null or v_hash is null
     or extensions.crypt(p_password, v_hash) <> v_hash then
    raise exception 'invalid_credentials' using errcode = '28P01';
  end if;

  return v_email;
end;
$$;

-- Giriş oturum açılmadan önce çağrılır; anon de çalıştırabilmeli.
grant execute on function public.resolve_login_identifier(text, text) to anon, authenticated;
