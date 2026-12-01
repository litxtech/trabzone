-- 0324: YouTube arama/trend önbelleği.
--
-- youtube-search edge function'ı Data API kotası dolduğunda scrape
-- fallback'e düşer; her iki yolun da sonuçları burada kısa süreli
-- saklanır ki aynı sorgu/trend tekrarında kota harcanmasın.
-- Yalnızca service_role (edge function) erişir; kullanıcıya kapalı.

create table if not exists public.youtube_api_cache (
  cache_key  text primary key,
  payload    jsonb not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.youtube_api_cache enable row level security;
-- Bilinçli olarak policy yok: authenticated/anon erişemez,
-- service_role RLS'i bypass eder.

revoke all on public.youtube_api_cache from anon, authenticated;

-- Süresi dolmuş satırları ara sıra temizlemek için indeks.
create index if not exists youtube_api_cache_expires_idx
  on public.youtube_api_cache (expires_at);
