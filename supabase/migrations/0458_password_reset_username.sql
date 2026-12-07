-- 0458: şifre sıfırlamada kullanıcı adı desteği + hız sınırı
--
-- Kullanıcı adı/e-posta ile şifre sıfırlama `password-reset` edge function
-- üzerinden yapılır; hesap e-postası istemciye hiç dönmez. Bu uç herkese
-- açık olduğu için hem tanımlayıcı hem de IP başına istek sayacı tutulur;
-- sınır aşılınca istek sessizce yutulur (varlık bilgisi sızmaz, mail gitmez).

create table if not exists public.password_reset_throttle (
  bucket       text        not null,
  key_hash     text        not null,
  window_start timestamptz not null default now(),
  hits         integer     not null default 0,
  primary key (bucket, key_hash)
);

create or replace function public.password_reset_throttle(p_identifier text, p_ip text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id_hits integer;
  v_ip_hits integer;
begin
  -- Arada bir eski pencereleri temizle.
  if random() < 0.02 then
    delete from public.password_reset_throttle
     where window_start < now() - interval '1 day';
  end if;

  -- Tanımlayıcı başına 10 dakikada en fazla 3 istek.
  insert into public.password_reset_throttle (bucket, key_hash, window_start, hits)
  values ('id', md5(lower(coalesce(p_identifier, ''))), now(), 1)
  on conflict (bucket, key_hash) do update
     set hits = case
                  when public.password_reset_throttle.window_start < now() - interval '10 minutes'
                  then 1
                  else public.password_reset_throttle.hits + 1
                end,
         window_start = case
                  when public.password_reset_throttle.window_start < now() - interval '10 minutes'
                  then now()
                  else public.password_reset_throttle.window_start
                end
  returning hits into v_id_hits;

  -- IP başına saatte en fazla 30 istek (kullanıcı adı taramasını keser).
  insert into public.password_reset_throttle (bucket, key_hash, window_start, hits)
  values ('ip', md5(coalesce(p_ip, '')), now(), 1)
  on conflict (bucket, key_hash) do update
     set hits = case
                  when public.password_reset_throttle.window_start < now() - interval '1 hour'
                  then 1
                  else public.password_reset_throttle.hits + 1
                end,
         window_start = case
                  when public.password_reset_throttle.window_start < now() - interval '1 hour'
                  then now()
                  else public.password_reset_throttle.window_start
                end
  returning hits into v_ip_hits;

  return v_id_hits <= 3 and v_ip_hits <= 30;
end;
$$;

-- Yalnızca edge function (service_role) çağırır.
revoke all on function public.password_reset_throttle(text, text) from public, anon, authenticated;
grant execute on function public.password_reset_throttle(text, text) to service_role;
