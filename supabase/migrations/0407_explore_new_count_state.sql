-- ---------------------------------------------------------------------------
-- 0407 — explore_new_count: sayımla birlikte en yeni adayın zamanını döndür
--
-- Sorun: istemci hapı (keşfet "Yeni gönderiler") yalnızca YÜKLENEN
-- gönderilerin en yenisi üzerinden since basamağı kuruyordu. Sunucunun
-- saydığı ama istemcinin ilk sayfasına giremeyen (puan sıralaması) ya da
-- istemci tarafı ek filtrelerde elenen (bozuk medya vb.) gönderiler basamağı
-- hiç ilerletemediğinden hap dokunulsa bile kapanmıyordu.
--
-- Çözüm: dönüş tipi integer → jsonb { count, newest }. `newest`, sayılan
-- adayların en yeni created_at'i; istemci hapa dokununca basamağı buna
-- çeker — hap kapanır, ardından gelen gerçek yenilikler yine sayılır.
-- İstemci saati kullanılmadığı için saat sapması riski yok.
-- ---------------------------------------------------------------------------

-- Dönüş tipi değiştiği için create or replace yeterli değil: önce düşür.
drop function if exists public.explore_new_count(timestamptz);

create function public.explore_new_count(p_since timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'count', count(*)::integer,
    'newest', max(p.created_at)
  )
  from public.posts p
  where public.tz_explore_visible(p, public.tz_require_uid())
    and p.created_at > coalesce(p_since, '-infinity'::timestamptz);
$$;

revoke all on function public.explore_new_count(timestamptz) from public, anon;
grant execute on function public.explore_new_count(timestamptz) to authenticated;
