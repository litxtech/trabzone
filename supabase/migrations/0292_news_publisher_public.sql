-- ---------------------------------------------------------------------------
-- 0292 — Uygulama tarafı için haber yayıncısı bilgisi
--
-- Hesap değiştirici sheet'i adminlere "Trabzone Haber" hesabını listenin
-- tepesine sabitler. Yayıncı kullanıcı adı `ai_news_settings` içinde
-- tutulur; tablo admin'e özeldir. Bu RPC yalnızca iki herkese açık alanı
-- döndürür — yayıncının kullanıcı adı ve profil kimliği zaten tüm haber
-- kartlarında görünen bilgidir, sır içermez.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

create or replace function public.app_news_publisher()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'username', s.publisher_username,
    'user_id', s.publisher_user_id
  )
  from public.ai_news_settings s
  where s.id
    and s.publisher_username is not null
  limit 1;
$$;

revoke all on function public.app_news_publisher() from public;
grant execute on function public.app_news_publisher() to authenticated, anon;
