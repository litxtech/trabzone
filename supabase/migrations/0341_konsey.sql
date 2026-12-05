-- 0341: KONSEY — akış içi tek canlı topluluk (sesli iletişim alanı)
--
-- Eski ses odaları mimarisi geri getirilmiyor: KONSEY'de oda listesi veya
-- kullanıcı oluşumlu oda yok; tek bir genel topluluk vardır. Bu yüzden
-- "oda" tablosu tutulmaz — üyelik, konuşma hakkı (floor) ve yaptırımlar
-- doğrudan kullanıcı anahtarlı tablolarla yönetilir.
--
-- Tablolar:
--   konsey_members : topluluğa katılmış kullanıcılar (presence).
--                    `last_seen` heartbeat ile tazelenir; 90 sn'den eski
--                    satırlar `konsey_members()` listesine girmez.
--   konsey_floor   : konuşma hakkı (basılı tut & konuş). Aynı anda en
--                    fazla FLOOR_MAX kişi söz alabilir; `expires_at`
--                    istemci kopması durumunda sıranın kilitlenmesini önler.
--   konsey_bans    : moderasyon yaptırımları. kind='join' konseye girişi,
--                    kind='speak' mikrofon açmayı engeller (dinleyebilir).
--   konsey_reports : ses/topluluk bildirimleri (yalnızca yetkililer okur).
--
-- Yetki modeli: tablolar yalnızca SELECT açıktır; tüm yazmalar
-- `security definer` RPC'ler veya service role (konsey-mod fn) üzerinden
-- yapılır — istemci ban/presence kaydını doğrudan değiştiremez.

create table if not exists public.konsey_members (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create table if not exists public.konsey_floor (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists public.konsey_bans (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null,
  reason     text,
  banned_by  uuid references public.profiles (id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint konsey_bans_kind_check check (kind in ('join', 'speak')),
  constraint konsey_bans_reason_length check (reason is null or char_length(reason) <= 300)
);

-- Aynı kullanıcının aynı türde tek kalıcı banı olur.
create unique index if not exists konsey_bans_active_key
  on public.konsey_bans (user_id, kind)
  where expires_at is null;
create index if not exists konsey_bans_lookup_idx
  on public.konsey_bans (user_id, kind, expires_at);

create table if not exists public.konsey_reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  subject_id  uuid references public.profiles (id) on delete set null,
  category    text not null,
  description text,
  status      text not null default 'open',
  created_at  timestamptz not null default now(),
  constraint konsey_reports_category_check check (
    category in (
      'inappropriate', 'harassment', 'hate', 'violence',
      'sexual', 'spam', 'copyright', 'other'
    )
  ),
  constraint konsey_reports_status_check check (
    status in ('open', 'reviewing', 'resolved', 'dismissed')
  ),
  constraint konsey_reports_description_length check (
    description is null or char_length(description) <= 500
  )
);

create index if not exists konsey_reports_status_idx
  on public.konsey_reports (status, created_at desc);

alter table public.konsey_members enable row level security;
alter table public.konsey_floor   enable row level security;
alter table public.konsey_bans    enable row level security;
alter table public.konsey_reports enable row level security;

-- Katılım ve söz durumu herkes tarafından görülebilir: KONSEY'e katılmayan
-- kullanıcılar da akışta konuşanların avatarlarını ve animasyonlarını görür.
drop policy if exists konsey_members_select on public.konsey_members;
create policy konsey_members_select on public.konsey_members
  for select to authenticated using (true);

drop policy if exists konsey_floor_select on public.konsey_floor;
create policy konsey_floor_select on public.konsey_floor
  for select to authenticated using (true);

-- Ban kayıtları: kullanıcı kendi yaptırımını görebilir, yetkililer tümünü.
drop policy if exists konsey_bans_select on public.konsey_bans;
create policy konsey_bans_select on public.konsey_bans
  for select to authenticated
  using (user_id = auth.uid() or public.is_admin() or public.has_role('moderator'));

-- Bildirimler: yazan kendi kaydını, yetkililer hepsini görür.
drop policy if exists konsey_reports_select on public.konsey_reports;
create policy konsey_reports_select on public.konsey_reports
  for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin() or public.has_role('moderator'));

revoke all on public.konsey_members from anon, authenticated;
revoke all on public.konsey_floor   from anon, authenticated;
revoke all on public.konsey_bans    from anon, authenticated;
revoke all on public.konsey_reports from anon, authenticated;
grant select on public.konsey_members to authenticated;
grant select on public.konsey_floor   to authenticated;
grant select on public.konsey_bans    to authenticated;
grant select on public.konsey_reports to authenticated;

-- Realtime: avatar listesi ve konuşan animasyonu postgres_changes ile anlık.
do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['konsey_members', 'konsey_floor'] loop
      if not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- konsey_join: topluluğa katıl. 'join' banı varsa reddedilir; üyelik satırı
-- upsert edilir (yeniden katılım heartbeat'i de tazeler).
-- ---------------------------------------------------------------------------
create or replace function public.konsey_join()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.konsey_members;
begin
  if exists (
    select 1 from public.konsey_bans b
    where b.user_id = v_uid
      and b.kind = 'join'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'konsey_banned' using errcode = 'P0001';
  end if;

  insert into public.konsey_members (user_id, joined_at, last_seen)
  values (v_uid, now(), now())
  on conflict (user_id) do update
    set last_seen = excluded.last_seen
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.konsey_join() from public, anon;
grant execute on function public.konsey_join() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_leave: üyelik ve söz hakkı birlikte kapanır.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_leave()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.konsey_floor where user_id = v_uid;
  delete from public.konsey_members where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_leave() from public, anon;
grant execute on function public.konsey_leave() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_heartbeat: üyeyi canlı tutar; söz hakkı varsa süresini de uzatır.
-- Tek çağrıda ikisi — istemci 30 sn'de bir gönderir.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_heartbeat()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.konsey_members set last_seen = now() where user_id = v_uid;
  update public.konsey_floor
    set expires_at = now() + interval '45 seconds'
    where user_id = v_uid and expires_at > now();
end;
$$;

revoke all on function public.konsey_heartbeat() from public, anon;
grant execute on function public.konsey_heartbeat() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_members: canlı üye listesi + konuşma durumu. 90 saniyedir kalp
-- atışı gelmeyen üyeler listeden düşer (uygulama çökmesi/kapanış).
-- Her kayıtta profil özeti ve `speaking` bayrağı döner; rail animasyonu
-- bu bayrağa bağlanır.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_members()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  return (
    select coalesce(jsonb_agg(row_to_json(x) order by x.speaking desc, x.joined_at), '[]'::jsonb)
    from (
      select
        m.user_id,
        p.username,
        p.first_name,
        p.last_name,
        p.avatar_path,
        p.is_verified,
        m.joined_at,
        exists (
          select 1 from public.konsey_floor f
          where f.user_id = m.user_id and f.expires_at > now()
        ) as speaking
      from public.konsey_members m
      join public.profiles p on p.id = m.user_id
      where m.last_seen > now() - interval '90 seconds'
    ) x
  );
end;
$$;

revoke all on function public.konsey_members() from public, anon;
grant execute on function public.konsey_members() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_floor_acquire: basılı tut & konuş. Üye olmalı, 'speak' banı
-- olmamalı. Aynı anda en fazla 4 kişi konuşur; doluysa 'queued' döner —
-- istemci parmak basılı kaldıkça sıradaki boşlukta yeniden dener.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_acquire()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_count int;
begin
  if not exists (select 1 from public.konsey_members m where m.user_id = v_uid) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.konsey_bans b
    where b.user_id = v_uid
      and b.kind = 'speak'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'speak_banned' using errcode = 'P0001';
  end if;

  -- Süresi geçen söz haklarını süpür (istemci bırakmadan kopmuş olabilir).
  delete from public.konsey_floor where expires_at <= now();

  -- Zaten sözdeyse yenile ve devam et.
  update public.konsey_floor
    set expires_at = now() + interval '45 seconds'
    where user_id = v_uid;
  if found then
    return jsonb_build_object('status', 'granted');
  end if;

  select count(*) into v_count from public.konsey_floor;
  if v_count >= 4 then
    return jsonb_build_object('status', 'queued');
  end if;

  insert into public.konsey_floor (user_id, granted_at, expires_at)
  values (v_uid, now(), now() + interval '45 seconds')
  on conflict (user_id) do nothing;

  return jsonb_build_object('status', 'granted');
end;
$$;

revoke all on function public.konsey_floor_acquire() from public, anon;
grant execute on function public.konsey_floor_acquire() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_floor_release: parmak bırakıldığında söz hakkını geri verir.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_release()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.konsey_floor where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_floor_release() from public, anon;
grant execute on function public.konsey_floor_release() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_report_add: topluluk/ses bildirimi. Aynı bildirimci saatte en
-- fazla 5 kayıt açabilir (kötüye kullanım sınırı).
-- ---------------------------------------------------------------------------
create or replace function public.konsey_report_add(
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
  v_row  public.konsey_reports;
begin
  if p_category not in (
    'inappropriate', 'harassment', 'hate', 'violence',
    'sexual', 'spam', 'copyright', 'other'
  ) then
    raise exception 'invalid_category' using errcode = 'P0001';
  end if;

  if char_length(coalesce(v_desc, '')) > 500 then
    raise exception 'invalid_description' using errcode = 'P0001';
  end if;

  if (
    select count(*) from public.konsey_reports r
    where r.reporter_id = v_uid
      and r.created_at > now() - interval '1 hour'
  ) >= 5 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.konsey_reports (reporter_id, subject_id, category, description)
  values (v_uid, p_subject_id, p_category, v_desc)
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.konsey_report_add(text, text, uuid) from public, anon;
grant execute on function public.konsey_report_add(text, text, uuid) to authenticated;
