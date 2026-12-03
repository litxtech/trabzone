-- 0327: YouTube Data API kullanım sayacı.
--
-- youtube-search edge function her istekte önce bu sayacı kontrol eder.
-- Kota dolduğunda kullanıcı yine de sonuç alır; sistem YouTube web
-- scrape fallback'ine düşer. Sayaç kullanıcıya değil tüm sisteme aittir.

create table if not exists public.youtube_api_quota (
  bucket_key   text not null,
  day          date not null,
  requests     integer not null default 0 check (requests >= 0),
  quota_limit  integer not null check (quota_limit > 0),
  updated_at   timestamptz not null default now(),
  primary key (bucket_key, day)
);

alter table public.youtube_api_quota enable row level security;
revoke all on public.youtube_api_quota from anon, authenticated;
grant select, insert, update on public.youtube_api_quota to service_role;

create index if not exists youtube_api_quota_day_idx
  on public.youtube_api_quota (day);

create or replace function public.youtube_api_quota_consume(
  p_bucket_key text,
  p_quota_limit integer,
  p_units integer default 1
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'UTC')::date;
  v_units integer := greatest(coalesce(p_units, 1), 1);
  v_count integer;
begin
  if p_bucket_key is null or length(trim(p_bucket_key)) = 0 or coalesce(p_quota_limit, 0) <= 0 then
    return false;
  end if;

  insert into public.youtube_api_quota as q (bucket_key, day, requests, quota_limit)
  values (p_bucket_key, v_day, v_units, greatest(p_quota_limit, 1))
  on conflict (bucket_key, day) do update
    set requests = q.requests + excluded.requests,
        quota_limit = excluded.quota_limit,
        updated_at = now()
  where q.requests + v_units <= excluded.quota_limit
  returning requests into v_count;

  return v_count is not null;
end;
$$;

drop function if exists public.youtube_api_quota_consume(text, integer);
revoke all on function public.youtube_api_quota_consume(text, integer, integer) from public, anon, authenticated;
grant execute on function public.youtube_api_quota_consume(text, integer, integer) to service_role;

create or replace function public.youtube_api_quota_status(
  p_bucket_key text,
  p_quota_limit integer
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'bucket', p_bucket_key,
    'day', (now() at time zone 'UTC')::date,
    'limit', greatest(coalesce(p_quota_limit, 0), 0),
    'used', coalesce((
      select requests from public.youtube_api_quota
      where bucket_key = p_bucket_key and day = (now() at time zone 'UTC')::date
    ), 0),
    'remaining', greatest(coalesce(p_quota_limit, 0) - coalesce((
      select requests from public.youtube_api_quota
      where bucket_key = p_bucket_key and day = (now() at time zone 'UTC')::date
    ), 0), 0)
  );
$$;

revoke all on function public.youtube_api_quota_status(text, integer) from public, anon, authenticated;
grant execute on function public.youtube_api_quota_status(text, integer) to service_role;
