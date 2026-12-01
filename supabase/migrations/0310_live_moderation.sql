-- 0310: Canlı yayın moderasyonu — izleyici yasakları ve yayın bildirimleri
-- (Aşama 3)
--
-- `live_stream_bans`: yayından çıkarma / yayında engelleme / yorum engelleme
-- tek tabloda `kind` ile ayrılır. `expires_at` boşsa ban yayının sonuna
-- kadar geçerlidir (stream_id'ye bağlı). Kontroller sunucudadır:
--   - yayın token'ı  → live-stream-token fn `kind='stream'` bakar
--   - yorum RPC'si   → live_stream_comment_add `kind='comment'` bakar
--   - odadan atma    → live-stream-mod fn LiveKit RemoveParticipant çağırır
-- İstemci ban kaydını kaldıramaz (tabloda UPDATE/DELETE yetkisi yok).

create table if not exists public.live_stream_bans (
  id         uuid primary key default gen_random_uuid(),
  stream_id  uuid not null references public.live_streams (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null,
  reason     text,
  banned_by  uuid references public.profiles (id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint live_stream_bans_kind_check check (kind in ('stream', 'comment')),
  constraint live_stream_bans_reason_length check (reason is null or char_length(reason) <= 300)
);

-- Bir kullanıcının aynı yayında aynı türde tek aktif banı olur.
create unique index if not exists live_stream_bans_active_key
  on public.live_stream_bans (stream_id, user_id, kind)
  where expires_at is null;
create index if not exists live_stream_bans_lookup_idx
  on public.live_stream_bans (stream_id, user_id, kind, expires_at);

create table if not exists public.live_stream_reports (
  id          uuid primary key default gen_random_uuid(),
  stream_id   uuid not null references public.live_streams (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  subject_id  uuid references public.profiles (id) on delete set null,
  category    text not null,
  description text,
  status      text not null default 'open',
  created_at  timestamptz not null default now(),
  constraint live_stream_reports_category_check check (
    category in (
      'inappropriate', 'harassment', 'hate', 'violence',
      'sexual', 'spam', 'copyright', 'other'
    )
  ),
  constraint live_stream_reports_status_check check (
    status in ('open', 'reviewing', 'resolved', 'dismissed')
  ),
  constraint live_stream_reports_description_length check (
    description is null or char_length(description) <= 500
  )
);

create index if not exists live_stream_reports_stream_idx
  on public.live_stream_reports (stream_id, created_at desc);
create index if not exists live_stream_reports_status_idx
  on public.live_stream_reports (status, created_at desc);

alter table public.live_stream_bans enable row level security;
alter table public.live_stream_reports enable row level security;

-- Banler yalnızca yayıncı ve yönetici tarafından görülür/yönetilir;
-- kullanıcılar başkalarının ban durumunu öğrenemez.
drop policy if exists live_stream_bans_select on public.live_stream_bans;
create policy live_stream_bans_select on public.live_stream_bans
  for select to authenticated
  using (
    exists (
      select 1 from public.live_streams s
      where s.id = stream_id and s.host_id = auth.uid()
    )
    or public.is_admin()
  );

-- Raporlar herkese yazılabilir (RPC üzerinden) ama yalnızca yönetici okur.
drop policy if exists live_stream_reports_admin_select on public.live_stream_reports;
create policy live_stream_reports_admin_select on public.live_stream_reports
  for select to authenticated
  using (public.is_admin() or reporter_id = auth.uid());

revoke all on public.live_stream_bans from anon, authenticated;
grant select on public.live_stream_bans to authenticated;

revoke all on public.live_stream_reports from anon, authenticated;
grant select on public.live_stream_reports to authenticated;

-- ---------------------------------------------------------------------------
-- Yayın bildirimi: kategori zorunlu, açıklama opsiyonel. Aynı kullanıcının
-- aynı yayına saatte en fazla 5 bildirimi olur (kötüye kullanım sınırı).
-- ---------------------------------------------------------------------------
create or replace function public.live_stream_report_add(
  p_stream_id uuid,
  p_category text,
  p_description text default null,
  p_subject_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_desc text := nullif(btrim(coalesce(p_description, '')), '');
  v_row  public.live_stream_reports;
begin
  if not exists (
    select 1 from public.live_streams s
    where s.id = p_stream_id and s.status = 'live'
  ) then
    raise exception 'stream_not_found' using errcode = 'P0001';
  end if;

  if p_category not in (
    'inappropriate', 'harassment', 'hate', 'violence',
    'sexual', 'spam', 'copyright', 'other'
  ) then
    raise exception 'invalid_category' using errcode = 'P0001';
  end if;

  if char_length(coalesce(v_desc, '')) > 500 then
    raise exception 'invalid_description' using errcode = 'P0001';
  end if;

  -- Kişi bildirimi: konu kullanıcının yayında olması gerekmez; aynı
  -- yayına tekrar bildirimler ayrı satır olarak ilişkilendirilir.
  if (
    select count(*) from public.live_stream_reports r
    where r.reporter_id = v_uid
      and r.stream_id = p_stream_id
      and r.created_at > now() - interval '1 hour'
  ) >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.live_stream_reports
    (stream_id, reporter_id, subject_id, category, description)
  values (p_stream_id, v_uid, p_subject_id, p_category, v_desc)
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.live_stream_report_add(uuid, text, text, uuid) from public, anon;
grant execute on function public.live_stream_report_add(uuid, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Yorum yasağı kontrolü: live_stream_comment_add yeniden yazılır,
-- `kind='comment'` aktif banı olan kullanıcı yorum yapamaz.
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

  if exists (
    select 1 from public.live_stream_bans b
    where b.stream_id = p_stream_id
      and b.user_id = v_uid
      and b.kind = 'comment'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'comment_banned' using errcode = 'P0001';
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
