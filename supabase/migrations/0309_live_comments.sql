-- 0309: Canlı yayın yorumları (Aşama 2)
--
-- Yorumlar `live_streams`'e bağlıdır; yayın bitince satırlar korunur
-- (denetim/geçmiş için) ancak yeni yorum yalnızca `live` yayına yapılabilir.
-- Ekrandaki liste `postgres_changes` ile gerçek zamanlı akar.

create table if not exists public.live_stream_comments (
  id         uuid primary key default gen_random_uuid(),
  stream_id  uuid not null references public.live_streams (id) on delete cascade,
  author_id  uuid not null references public.profiles (id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now(),
  constraint live_stream_comments_body_length check (char_length(body) between 1 and 200)
);

create index if not exists live_stream_comments_stream_idx
  on public.live_stream_comments (stream_id, created_at desc);
create index if not exists live_stream_comments_author_idx
  on public.live_stream_comments (author_id, created_at desc);

alter table public.live_stream_comments enable row level security;

-- Yorumlar herkese açık okunur; ekleme yalnızca RPC üzerinden (yayın
-- canlı mı, kullanıcı engelli mi gibi kontroller sunucuda yapılır).
drop policy if exists live_stream_comments_select on public.live_stream_comments;
create policy live_stream_comments_select on public.live_stream_comments
  for select to authenticated
  using (true);

drop policy if exists live_stream_comments_delete_own on public.live_stream_comments;
create policy live_stream_comments_delete_own on public.live_stream_comments
  for delete to authenticated
  using (author_id = auth.uid() or public.is_admin());

revoke all on public.live_stream_comments from anon, authenticated;
grant select, delete on public.live_stream_comments to authenticated;

-- ---------------------------------------------------------------------------
-- Yorum ekle: yayın canlı olmalı, metin 1-200 karakter, kullanıcı başına
-- dakikada en fazla 10 yorum (basit hız sınırı).
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_comment_add(p_stream_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_row  public.live_stream_comments;
begin
  if char_length(v_body) = 0 or char_length(v_body) > 200 then
    raise exception 'invalid_comment' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.live_streams s
    where s.id = p_stream_id and s.status = 'live'
  ) then
    raise exception 'stream_not_found' using errcode = 'P0001';
  end if;

  if (
    select count(*) from public.live_stream_comments c
    where c.author_id = v_uid
      and c.created_at > now() - interval '1 minute'
  ) >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.live_stream_comments (stream_id, author_id, body)
  values (p_stream_id, v_uid, v_body)
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.live_stream_comment_add(uuid, text) from public, anon;
grant execute on function public.live_stream_comment_add(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Yorum listesi: en yeni N yorum, yazar özetiyle birlikte.
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_comments(p_stream_id uuid, p_limit integer default 50)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(item order by (item ->> 'created_at')), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id',            c.id,
      'stream_id',     c.stream_id,
      'author_id',     c.author_id,
      'body',          c.body,
      'created_at',    c.created_at,
      'author_username', p.username,
      'author_first_name', p.first_name,
      'author_last_name',  p.last_name,
      'author_avatar_path', p.avatar_path
    ) as item
    from public.live_stream_comments c
    join public.profiles p on p.id = c.author_id
    where c.stream_id = p_stream_id
    order by c.created_at desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
  ) t;
$$;

revoke all on function public.live_stream_comments(uuid, integer) from public, anon;
grant execute on function public.live_stream_comments(uuid, integer) to authenticated;
