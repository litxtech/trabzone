-- 0319: Ses odaları (audio rooms) — Clubhouse tarzı canlı ses sohbeti.
--
-- Canlı yayın altyapısından (0308-0313) ayrı ama aynı kalıpla: tüm yazmalar
-- `security definer` RPC'ler üzerinden, roller sunucuda doğrulanır, ses
-- medyası LiveKit üzerinden `audio-room-token` edge function'ı ile akar.
--
-- Model:
--   audio_rooms            → oda kartı (public/followers/private, live/ended)
--   audio_room_members     → katılımcı: seat (owner/cohost/speaker/listener)
--                            + status (active/invited/left) + oturum bazlı
--                            joined_at (sohbet görünürlüğü) + last_seen_at
--                            (liderlik devri için 30sn tolerans)
--   audio_room_bans        → kind: room (katılamaz) / chat (süreli susturma)
--   audio_room_chat_*      → oda sohbeti + sabitleme + yanıt
--   audio_room_polls*      → canlı anket (anonim sonuç)
--   audio_room_events      → liderlik + moderasyon denetim kaydı
--   audio_room_reports     → şikayetler
--
-- Konuşmacı akışı:
--   dinleyici el kaldırır (hand_raised) → mod kabul → seat='speaker'
--   veya mod davet eder (invite_seat='speaker') → kullanıcı kabul → seat
--
-- Özel oda: yalnızca `invited` üye satırı olanlar katılabilir; davet linki
-- tek başına yetki vermez (sunucu tarafı kontrol).

set search_path = public;

-- ---------------------------------------------------------------------------
-- Bildirim türleri
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'follow', 'like', 'comment', 'message', 'group_invite', 'order',
  'market_message', 'support', 'security', 'system', 'mention',
  'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
  'pharmacy', 'earthquake', 'sports',
  'accommodation_reservation', 'accommodation_message', 'accommodation_review',
  'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
  'admin_new_user', 'admin_daily_signups',
  'new_member', 'new_member_digest',
  'live_invite', 'live_request', 'live_accept',
  'room_invite', 'room_request', 'room_accept', 'room_cohost',
  'room_started', 'room_speaker'
));

create or replace function public.notification_kind_is_valid(p_kind text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_kind = any (array[
    'follow', 'like', 'comment', 'message', 'group_invite', 'order',
    'market_message', 'support', 'security', 'system', 'mention',
    'ride', 'news', 'live_news', 'live_news_verified', 'live_news_moderation',
    'pharmacy', 'earthquake', 'sports',
    'accommodation_reservation', 'accommodation_message', 'accommodation_review',
    'accommodation_property', 'accommodation_staff', 'accommodation_complaint',
    'admin_new_user', 'admin_daily_signups',
    'new_member', 'new_member_digest',
    'live_invite', 'live_request', 'live_accept',
    'room_invite', 'room_request', 'room_accept', 'room_cohost',
    'room_started', 'room_speaker'
  ]::text[]), false);
$$;

revoke all on function public.notification_kind_is_valid(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tablolar
-- ---------------------------------------------------------------------------
create table if not exists public.audio_rooms (
  id                   uuid primary key default gen_random_uuid(),
  owner_id             uuid not null references public.profiles (id) on delete cascade,
  prior_owner_id       uuid references public.profiles (id) on delete set null,
  title                text not null default '',
  description          text,
  room_type            text not null default 'public',
  status               text not null default 'live',
  room_name            text not null,
  started_at           timestamptz not null default now(),
  ended_at             timestamptz,
  listener_count       integer not null default 0,
  peak_listener_count  integer not null default 0,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint audio_rooms_type_check check (room_type in ('public', 'followers', 'private')),
  constraint audio_rooms_status_check check (status in ('live', 'ended')),
  constraint audio_rooms_title_length check (char_length(title) <= 120),
  constraint audio_rooms_desc_length check (description is null or char_length(description) <= 280),
  constraint audio_rooms_counts_non_negative check (listener_count >= 0 and peak_listener_count >= 0)
);

create unique index if not exists audio_rooms_room_key on public.audio_rooms (room_name);
create index if not exists audio_rooms_active_idx
  on public.audio_rooms (started_at desc) where status = 'live';
create index if not exists audio_rooms_owner_idx
  on public.audio_rooms (owner_id, started_at desc);
-- Bir kullanıcı aynı anda tek aktif odanın sahibi olabilir.
create unique index if not exists audio_rooms_one_live_per_owner
  on public.audio_rooms (owner_id) where status = 'live';

create table if not exists public.audio_room_members (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.audio_rooms (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  seat          text not null,
  status        text not null default 'active',
  invite_seat   text,
  hand_raised   boolean not null default false,
  mic_muted     boolean not null default false,
  invited_by    uuid references public.profiles (id) on delete set null,
  decided_by    uuid references public.profiles (id) on delete set null,
  joined_at     timestamptz,
  left_at       timestamptz,
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint audio_room_members_seat_check check (
    seat in ('owner', 'cohost', 'speaker', 'listener')
  ),
  constraint audio_room_members_status_check check (
    status in ('active', 'invited', 'left')
  ),
  constraint audio_room_members_invite_seat_check check (
    invite_seat is null or invite_seat in ('speaker', 'listener')
  )
);

-- Aynı anda tek aktif (davetli/katılmış) satır kullanıcı başına.
create unique index if not exists audio_room_members_active_key
  on public.audio_room_members (room_id, user_id)
  where status in ('active', 'invited');
create index if not exists audio_room_members_room_idx
  on public.audio_room_members (room_id, seat, status);
create index if not exists audio_room_members_user_idx
  on public.audio_room_members (user_id, status);
create index if not exists audio_room_members_seen_idx
  on public.audio_room_members (room_id, last_seen_at)
  where status = 'active';

create table if not exists public.audio_room_bans (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.audio_rooms (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null,
  reason     text,
  banned_by  uuid references public.profiles (id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  constraint audio_room_bans_kind_check check (kind in ('room', 'chat')),
  constraint audio_room_bans_reason_length check (reason is null or char_length(reason) <= 300)
);

create index if not exists audio_room_bans_lookup_idx
  on public.audio_room_bans (room_id, user_id, kind, expires_at);

create table if not exists public.audio_room_chat_messages (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.audio_rooms (id) on delete cascade,
  author_id   uuid not null references public.profiles (id) on delete cascade,
  body        text not null,
  reply_to_id uuid references public.audio_room_chat_messages (id) on delete set null,
  pinned      boolean not null default false,
  deleted_at  timestamptz,
  created_at  timestamptz not null default now(),
  constraint audio_room_chat_body_length check (char_length(body) between 1 and 300)
);

create index if not exists audio_room_chat_room_idx
  on public.audio_room_chat_messages (room_id, created_at desc);
create index if not exists audio_room_chat_author_idx
  on public.audio_room_chat_messages (author_id, created_at desc);
create index if not exists audio_room_chat_pinned_idx
  on public.audio_room_chat_messages (room_id, pinned) where pinned = true;

create table if not exists public.audio_room_polls (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.audio_rooms (id) on delete cascade,
  question    text not null,
  status      text not null default 'active',
  created_by  uuid not null references public.profiles (id) on delete cascade,
  ends_at     timestamptz,
  closed_at   timestamptz,
  created_at  timestamptz not null default now(),
  -- Oy eklenince artar; realtime UPDATE olarak yayınlanır (oy verenler
  -- anonim kalır — yalnızca sayaçlar RPC'den gelir).
  version     integer not null default 0,
  constraint audio_room_polls_status_check check (status in ('active', 'closed')),
  constraint audio_room_polls_question_length check (char_length(question) between 1 and 200)
);

create table if not exists public.audio_room_poll_options (
  id       uuid primary key default gen_random_uuid(),
  poll_id  uuid not null references public.audio_room_polls (id) on delete cascade,
  label    text not null,
  sort     integer not null default 0,
  constraint audio_room_poll_options_label_length check (char_length(label) between 1 and 100)
);

create index if not exists audio_room_poll_options_poll_idx
  on public.audio_room_poll_options (poll_id, sort);

create table if not exists public.audio_room_poll_votes (
  poll_id   uuid not null references public.audio_room_polls (id) on delete cascade,
  option_id uuid not null references public.audio_room_poll_options (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

create index if not exists audio_room_poll_votes_option_idx
  on public.audio_room_poll_votes (option_id);

-- Oy değişiminde anket satırını 'güncelle' → postgres_changes UPDATE
-- olarak akar; istemci sonuçları poll_state RPC'sinden tazeler.
create or replace function public.audio_room_poll_vote_bump()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.audio_room_polls
  set version = version + 1
  where id = coalesce(new.poll_id, old.poll_id);
  return coalesce(new, old);
end;
$$;

revoke all on function public.audio_room_poll_vote_bump() from public, anon, authenticated;

drop trigger if exists audio_room_poll_votes_bump on public.audio_room_poll_votes;
create trigger audio_room_poll_votes_bump
  after insert or delete on public.audio_room_poll_votes
  for each row execute function public.audio_room_poll_vote_bump();

-- Liderlik devri + moderasyon denetim kaydı (salt okunur, RPC yazar).
create table if not exists public.audio_room_events (
  id         uuid primary key default gen_random_uuid(),
  room_id    uuid not null references public.audio_rooms (id) on delete cascade,
  actor_id   uuid references public.profiles (id) on delete set null,
  action     text not null,
  target_id  uuid references public.profiles (id) on delete set null,
  meta       jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audio_room_events_room_idx
  on public.audio_room_events (room_id, created_at desc);

create table if not exists public.audio_room_reports (
  id          uuid primary key default gen_random_uuid(),
  room_id     uuid not null references public.audio_rooms (id) on delete cascade,
  reporter_id uuid not null references public.profiles (id) on delete cascade,
  subject_id  uuid references public.profiles (id) on delete set null,
  category    text not null,
  description text,
  status      text not null default 'open',
  created_at  timestamptz not null default now(),
  constraint audio_room_reports_category_check check (
    category in (
      'inappropriate', 'harassment', 'hate', 'violence',
      'sexual', 'spam', 'other'
    )
  ),
  constraint audio_room_reports_status_check check (
    status in ('open', 'reviewing', 'resolved', 'dismissed')
  ),
  constraint audio_room_reports_description_length check (
    description is null or char_length(description) <= 500
  )
);

create index if not exists audio_room_reports_room_idx
  on public.audio_room_reports (room_id, created_at desc);
create index if not exists audio_room_reports_status_idx
  on public.audio_room_reports (status, created_at desc);

-- ---------------------------------------------------------------------------
-- RLS: okumalar authenticate'e açık (RPC'ler detay süzer); yazmalar yalnızca
-- security definer RPC'ler. Banler yalnızca modlar/admin görür.
-- ---------------------------------------------------------------------------
alter table public.audio_rooms enable row level security;
alter table public.audio_room_members enable row level security;
alter table public.audio_room_bans enable row level security;
alter table public.audio_room_chat_messages enable row level security;
alter table public.audio_room_polls enable row level security;
alter table public.audio_room_poll_options enable row level security;
alter table public.audio_room_poll_votes enable row level security;
alter table public.audio_room_events enable row level security;
alter table public.audio_room_reports enable row level security;

drop policy if exists audio_rooms_select on public.audio_rooms;
create policy audio_rooms_select on public.audio_rooms
  for select to authenticated using (status = 'live' or owner_id = auth.uid() or public.is_admin());

drop policy if exists audio_room_members_select on public.audio_room_members;
create policy audio_room_members_select on public.audio_room_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.audio_rooms r
      where r.id = room_id and r.status = 'live'
    )
  );

drop policy if exists audio_room_chat_select on public.audio_room_chat_messages;
create policy audio_room_chat_select on public.audio_room_chat_messages
  for select to authenticated
  using (
    deleted_at is null
    and exists (
      select 1 from public.audio_room_members m
      where m.room_id = audio_room_chat_messages.room_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.joined_at is not null
        and m.joined_at <= audio_room_chat_messages.created_at
    )
  );

drop policy if exists audio_room_polls_select on public.audio_room_polls;
create policy audio_room_polls_select on public.audio_room_polls
  for select to authenticated using (true);

drop policy if exists audio_room_poll_options_select on public.audio_room_poll_options;
create policy audio_room_poll_options_select on public.audio_room_poll_options
  for select to authenticated using (true);

drop policy if exists audio_room_bans_select on public.audio_room_bans;
create policy audio_room_bans_select on public.audio_room_bans
  for select to authenticated
  using (
    public.is_admin()
    or user_id = auth.uid()
    or exists (
      select 1 from public.audio_rooms r
      where r.id = room_id and r.owner_id = auth.uid()
    )
  );

drop policy if exists audio_room_reports_select on public.audio_room_reports;
create policy audio_room_reports_select on public.audio_room_reports
  for select to authenticated
  using (public.is_admin() or reporter_id = auth.uid());

revoke all on public.audio_rooms from anon, authenticated;
revoke all on public.audio_room_members from anon, authenticated;
revoke all on public.audio_room_bans from anon, authenticated;
revoke all on public.audio_room_chat_messages from anon, authenticated;
revoke all on public.audio_room_polls from anon, authenticated;
revoke all on public.audio_room_poll_options from anon, authenticated;
revoke all on public.audio_room_poll_votes from anon, authenticated;
revoke all on public.audio_room_events from anon, authenticated;
revoke all on public.audio_room_reports from anon, authenticated;

grant select on public.audio_rooms to authenticated;
grant select on public.audio_room_members to authenticated;
grant select on public.audio_room_bans to authenticated;
grant select on public.audio_room_chat_messages to authenticated;
grant select on public.audio_room_polls to authenticated;
grant select on public.audio_room_poll_options to authenticated;
grant select on public.audio_room_reports to authenticated;
-- poll_votes ve events: istemci doğrudan okuyamaz; sonuçlar RPC'den gelir.

-- ---------------------------------------------------------------------------
-- Realtime yayını (0313'teki guarded kalıp)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.audio_rooms;
    exception when duplicate_object then null; end;
    begin
      alter publication supabase_realtime add table public.audio_room_members;
    exception when duplicate_object then null; end;
    begin
      alter publication supabase_realtime add table public.audio_room_chat_messages;
    exception when duplicate_object then null; end;
    begin
      alter publication supabase_realtime add table public.audio_room_polls;
    exception when duplicate_object then null; end;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Yardımcılar
-- ---------------------------------------------------------------------------

-- Çağıranın odadaki aktif üyeliği (yoksa null).
create or replace function public.audio_room_my_member(p_room_id uuid)
returns public.audio_room_members
language sql
stable
security definer
set search_path = public
as $$
  select m.* from public.audio_room_members m
  where m.room_id = p_room_id
    and m.user_id = auth.uid()
    and m.status in ('active', 'invited')
  order by m.created_at desc
  limit 1;
$$;

revoke all on function public.audio_room_my_member(uuid) from public, anon;
grant execute on function public.audio_room_my_member(uuid) to authenticated, service_role;

-- p_uid kullanıcısının odadaki aktif üyeliği (mod/edge fn kontrolleri için).
create or replace function public.audio_room_member_of(p_room_id uuid, p_uid uuid)
returns public.audio_room_members
language sql
stable
security definer
set search_path = public
as $$
  select m.* from public.audio_room_members m
  where m.room_id = p_room_id
    and m.user_id = p_uid
    and m.status in ('active', 'invited')
  order by m.created_at desc
  limit 1;
$$;

revoke all on function public.audio_room_member_of(uuid, uuid) from public, anon;
grant execute on function public.audio_room_member_of(uuid, uuid) to authenticated, service_role;

-- Moderasyon yetkisi: owner / cohost / platform admin.
create or replace function public.audio_room_is_mod(p_room_id uuid, p_uid uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.audio_rooms r
    where r.id = p_room_id and r.owner_id = coalesce(p_uid, auth.uid())
  )
  or exists (
    select 1 from public.audio_room_members m
    where m.room_id = p_room_id
      and m.user_id = coalesce(p_uid, auth.uid())
      and m.status = 'active'
      and m.seat = 'cohost'
  )
  or public.is_admin();
$$;

revoke all on function public.audio_room_is_mod(uuid, uuid) from public, anon;
grant execute on function public.audio_room_is_mod(uuid, uuid) to authenticated, service_role;

-- Aktif oda banı var mı? (kind='room' → katılamaz, kind='chat' → yazamaz)
create or replace function public.audio_room_is_banned(
  p_room_id uuid,
  p_user_id uuid,
  p_kind text default 'room'
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.audio_room_bans b
    where b.room_id = p_room_id
      and b.user_id = p_user_id
      and b.kind = p_kind
      and (b.expires_at is null or b.expires_at > now())
  );
$$;

revoke all on function public.audio_room_is_banned(uuid, uuid, text) from public, anon;
grant execute on function public.audio_room_is_banned(uuid, uuid, text) to authenticated, service_role;

-- Dinleyici sayısı: aktif 'listener' + henüz yanıtlamamış konuşmacı davetlileri.
create or replace function public.audio_room_listener_count(p_room_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.audio_room_members m
  where m.room_id = p_room_id
    and (
      (m.status = 'active' and m.seat = 'listener')
      or (m.status = 'invited' and m.invite_seat = 'speaker')
      or (m.status = 'active' and m.invite_seat = 'speaker')
    );
$$;

revoke all on function public.audio_room_listener_count(uuid) from public, anon;
grant execute on function public.audio_room_listener_count(uuid) to authenticated, service_role;

-- Konuşmacı koltuğu boş mu? (owner + cohost'lar sahne yönetimindedir,
-- 20 koltuk yalnızca seat='speaker' içindir.)
create or replace function public.audio_room_speaker_seats(p_room_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select 20 - count(*)::integer
  from public.audio_room_members m
  where m.room_id = p_room_id
    and m.status = 'active'
    and m.seat = 'speaker';
$$;

revoke all on function public.audio_room_speaker_seats(uuid) from public, anon;
grant execute on function public.audio_room_speaker_seats(uuid) to authenticated, service_role;

-- Yardımcı lider sayısı.
create or replace function public.audio_room_cohost_count(p_room_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.audio_room_members m
  where m.room_id = p_room_id
    and m.status = 'active'
    and m.seat = 'cohost';
$$;

revoke all on function public.audio_room_cohost_count(uuid) from public, anon;
grant execute on function public.audio_room_cohost_count(uuid) to authenticated, service_role;

-- Kullanıcının başka odadaki aktif üyeliğini kapat (odalar arası geçiş).
create or replace function public.audio_room_leave_others(p_room_id uuid, p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room_id uuid;
begin
  -- p_room_id null ise kullanıcının TÜM aktif üyelikleri kapatılır.
  for v_room_id in
    select distinct room_id from public.audio_room_members
    where user_id = p_uid
      and status in ('active', 'invited')
      and (p_room_id is null or room_id <> p_room_id)
  loop
    update public.audio_room_members
    set status = 'left', left_at = now(), updated_at = now(),
        hand_raised = false, invite_seat = null
    where room_id = v_room_id and user_id = p_uid
      and status in ('active', 'invited');

    -- Ayrılan üye sahip ise liderlik devri denetlenir.
    perform public.audio_room_failover(v_room_id);
    perform public.audio_room_refresh_counts(v_room_id);
  end loop;
end;
$$;

revoke all on function public.audio_room_leave_others(uuid, uuid) from public, anon;
grant execute on function public.audio_room_leave_others(uuid, uuid) to authenticated, service_role;

-- Dinleyici sayacını odada güncelle.
create or replace function public.audio_room_refresh_counts(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  v_count := public.audio_room_listener_count(p_room_id);
  update public.audio_rooms
  set listener_count = v_count,
      peak_listener_count = greatest(peak_listener_count, v_count),
      updated_at = now()
  where id = p_room_id;
end;
$$;

revoke all on function public.audio_room_refresh_counts(uuid) from public, anon;
grant execute on function public.audio_room_refresh_counts(uuid) to authenticated, service_role;

-- Üyelik değişiminde sayacı tetikle.
create or replace function public.audio_room_members_count_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.audio_room_refresh_counts(coalesce(new.room_id, old.room_id));
  return coalesce(new, old);
end;
$$;

revoke all on function public.audio_room_members_count_sync() from public, anon, authenticated;

drop trigger if exists audio_room_members_count_sync on public.audio_room_members;
create trigger audio_room_members_count_sync
  after insert or update or delete on public.audio_room_members
  for each row execute function public.audio_room_members_count_sync();

-- ---------------------------------------------------------------------------
-- Liderlik devri: sahip 30sn+ görünmezse ilk uygun yardımcı lider devralır.
-- "Uygun" = aktif + son 30sn içinde heartbeat atmış. Tümü çevrimdışıysa ilk
-- yardımcı lider yine de devralır (Platform Admin son kararı admin
-- panelinden verir — events kaydı ile izlenir).
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_failover(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_room   public.audio_rooms;
  v_owner  public.audio_room_members;
  v_heir   public.audio_room_members;
  v_fresh  public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    return;
  end if;

  select * into v_owner
  from public.audio_room_members
  where room_id = p_room_id and user_id = v_room.owner_id and status = 'active';
  if not found then
    return;
  end if;

  -- Taze heartbeat (<30sn) varsa devir yok.
  if v_owner.last_seen_at is not null
     and v_owner.last_seen_at > now() - interval '30 seconds' then
    return;
  end if;

  -- Önce taze yardımcı lider ara; yoksa en eski yardımcı lider.
  select * into v_heir
  from public.audio_room_members m
  where m.room_id = p_room_id
    and m.status = 'active'
    and m.seat = 'cohost'
    and m.user_id <> v_room.owner_id
  order by (m.last_seen_at > now() - interval '30 seconds') desc,
           m.created_at asc
  limit 1;

  if not found then
    -- Yardımcı lider yok: oda sahipsiz kalır; Platform Admin devralır.
    -- owner_id korunur (admin paneli olayı görür), event yazılır.
    insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
    values (p_room_id, null, 'leadership_admin_takeover', v_room.owner_id,
            jsonb_build_object('reason', 'no_online_cohost'));
    return;
  end if;

  -- Eski sahip üye olarak kalır (seat'i speaker/listener'a çekilir).
  update public.audio_room_members
  set seat = case when seat = 'owner' then 'listener' else seat end,
      updated_at = now()
  where id = v_owner.id;

  update public.audio_room_members
  set seat = 'owner', updated_at = now()
  where id = v_heir.id;

  update public.audio_rooms
  set owner_id = v_heir.user_id,
      prior_owner_id = v_room.owner_id,
      updated_at = now()
  where id = p_room_id;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, null, 'leadership_auto_transfer', v_heir.user_id,
          jsonb_build_object('from', v_room.owner_id, 'to', v_heir.user_id));

  -- Yeni lidere ve eski lidere bildirim.
  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values
    (v_heir.user_id, null, 'room_cohost',
     'Ses odasının liderliği sana geçti', v_room.title,
     'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text),
    (v_room.owner_id, null, 'room_cohost',
     'Ses odası liderliği otomatik devredildi', v_room.title,
     'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text);
end;
$$;

revoke all on function public.audio_room_failover(uuid) from public, anon;
grant execute on function public.audio_room_failover(uuid) to authenticated, service_role;

-- Eski liderlik geri talebi: yalnızca prior_owner_id olan aktif üye.
create or replace function public.audio_room_leadership_claim(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_mem  public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if v_room.prior_owner_id is distinct from v_uid then
    raise exception 'not_prior_owner' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid and status = 'active';
  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'leadership_claim', v_room.owner_id);

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    v_room.owner_id, v_uid, 'room_cohost',
    'Eski oda sahibi liderliği geri istiyor', v_room.title,
    'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_leadership_claim(uuid) from public, anon;
grant execute on function public.audio_room_leadership_claim(uuid) to authenticated;

-- Liderlik talebi kararı: mevcut lider kabul ederse sahiplik geri döner.
create or replace function public.audio_room_leadership_respond(p_room_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := public.tz_require_uid();
  v_room    public.audio_rooms;
  v_claim   public.audio_room_events;
  v_claimant public.audio_room_members;
  v_owner   public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if v_room.owner_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  -- En son çözülmemiş claim olayı.
  select * into v_claim from public.audio_room_events
  where room_id = p_room_id
    and action = 'leadership_claim'
    and created_at > now() - interval '10 minutes'
  order by created_at desc
  limit 1;
  if not found then
    raise exception 'no_pending_claim' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid,
          case when p_accept then 'leadership_claim_accepted' else 'leadership_claim_rejected' end,
          v_claim.actor_id, '{}'::jsonb);

  if not p_accept then
    insert into public.notifications
      (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
    values (
      v_claim.actor_id, v_uid, 'room_cohost',
      'Liderlik geri talebin reddedildi', v_room.title,
      'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text
    );
    return jsonb_build_object('ok', true, 'accepted', false);
  end if;

  -- Kabul: claimant tekrar owner, mevcut lider en eski boş cohost
  -- pozisyonuna (yoksa speaker) döner.
  select * into v_claimant from public.audio_room_members
  where room_id = p_room_id and user_id = v_claim.actor_id and status = 'active';
  select * into v_owner from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid and status = 'active';
  if not found or v_claimant.id is null or v_owner.id is null then
    raise exception 'participants_missing' using errcode = 'P0001';
  end if;

  update public.audio_room_members set seat = 'owner', updated_at = now() where id = v_claimant.id;
  update public.audio_room_members
  set seat = case
      when (select count(*) from public.audio_room_members m2
            where m2.room_id = p_room_id and m2.status = 'active' and m2.seat = 'cohost'
              and m2.id <> v_owner.id) < 3 then 'cohost'
      else 'speaker' end,
      updated_at = now()
  where id = v_owner.id;

  update public.audio_rooms
  set owner_id = v_claim.actor_id, prior_owner_id = null, updated_at = now()
  where id = p_room_id;

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values
    (v_claim.actor_id, v_uid, 'room_cohost',
     'Ses odası liderliği sana geri verildi', v_room.title,
     'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text),
    (v_uid, null, 'room_cohost',
     'Liderlik eski sahibine geri verildi', v_room.title,
     'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text);

  return jsonb_build_object('ok', true, 'accepted', true);
end;
$$;

revoke all on function public.audio_room_leadership_respond(uuid, boolean) from public, anon;
grant execute on function public.audio_room_leadership_respond(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Oda oluştur / bitir / listele / katıl / ayrıl
-- ---------------------------------------------------------------------------

create or replace function public.audio_room_create(
  p_title text default '',
  p_room_type text default 'public',
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_title  text := btrim(coalesce(p_title, ''));
  v_desc   text := nullif(btrim(coalesce(p_description, '')), '');
  v_type   text := coalesce(nullif(btrim(coalesce(p_room_type, '')), ''), 'public');
  v_room   public.audio_rooms;
  v_member public.audio_room_members;
begin
  if char_length(v_title) > 120 then
    raise exception 'invalid_title' using errcode = 'P0001';
  end if;
  if v_type not in ('public', 'followers', 'private') then
    raise exception 'invalid_room_type' using errcode = 'P0001';
  end if;
  if v_desc is not null and char_length(v_desc) > 280 then
    raise exception 'invalid_description' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = v_uid and p.account_status <> 'active'
  ) then
    raise exception 'account_restricted' using errcode = 'P0001';
  end if;

  -- Başka odada aktif üyelik varsa kapat (tek oda kuralı).
  perform public.audio_room_leave_others(null, v_uid);

  insert into public.audio_rooms (owner_id, title, description, room_type, room_name)
  values (v_uid, v_title, v_desc, v_type, 'room-' || gen_random_uuid()::text)
  returning * into v_room;

  insert into public.audio_room_members
    (room_id, user_id, seat, status, joined_at, last_seen_at)
  values (v_room.id, v_uid, 'owner', 'active', now(), now())
  returning * into v_member;

  -- Takipçilere "oda açıldı" bildirimi (en fazla 500 takipçi).
  if v_type <> 'private' then
    insert into public.notifications
      (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
    select f.follower_id, v_uid, 'room_started',
           coalesce(nullif(v_title, ''), 'Yeni ses odası'),
           'Takip ettiğin biri ses odası açtı',
           'audio_room', v_room.id::text,
           '/audio-room/' || v_room.id::text
    from public.user_follows f
    where f.following_id = v_uid
      and not public.is_blocked(f.follower_id, v_uid)
    order by f.created_at desc
    limit 500;
  end if;

  return to_jsonb(v_room);
exception
  when unique_violation then
    raise exception 'already_owning' using errcode = 'P0001';
end;
$$;

revoke all on function public.audio_room_create(text, text, text) from public, anon;
grant execute on function public.audio_room_create(text, text, text) to authenticated;

create or replace function public.audio_room_end(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.audio_rooms;
begin
  select * into v_row from public.audio_rooms where id = p_room_id for update;
  if not found or v_row.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if v_row.owner_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_rooms
  set status = 'ended', ended_at = now(), updated_at = now()
  where id = p_room_id
  returning * into v_row;

  -- Üyelikleri kapat; aktif anketler de sona erer.
  update public.audio_room_members
  set status = 'left', left_at = now(), updated_at = now(),
      hand_raised = false, invite_seat = null
  where room_id = p_room_id and status in ('active', 'invited');

  update public.audio_room_polls
  set status = 'closed', closed_at = now()
  where room_id = p_room_id and status = 'active';

  insert into public.audio_room_events (room_id, actor_id, action)
  values (p_room_id, v_uid, 'room_ended');

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.audio_room_end(uuid) from public, anon;
grant execute on function public.audio_room_end(uuid) to authenticated;

-- Keşif listesi: public odalar + takip edilen sahiplerin 'followers' odaları.
-- Özel odalar hiçbir zaman listelenmez.
create or replace function public.audio_room_active()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(item order by (item ->> 'started_at') desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id',                 r.id,
      'owner_id',           r.owner_id,
      'title',              r.title,
      'description',        r.description,
      'room_type',          r.room_type,
      'status',             r.status,
      'started_at',         r.started_at,
      'ended_at',           r.ended_at,
      'listener_count',     r.listener_count,
      'peak_listener_count', r.peak_listener_count,
      'speaker_count',      (
        select count(*) from public.audio_room_members m
        where m.room_id = r.id and m.status = 'active'
          and m.seat in ('owner', 'cohost', 'speaker')
      ),
      'owner_username',     p.username,
      'owner_first_name',   p.first_name,
      'owner_last_name',    p.last_name,
      'owner_avatar_path',  p.avatar_path,
      'owner_is_verified',  p.is_verified
    ) as item
    from public.audio_rooms r
    join public.profiles p on p.id = r.owner_id
    where r.status = 'live'
      and p.account_status = 'active'
      and (
        r.room_type = 'public'
        or (r.room_type = 'followers' and public.is_following(r.owner_id))
      )
    order by r.started_at desc
    limit 100
  ) t;
$$;

revoke all on function public.audio_room_active() from public, anon;
grant execute on function public.audio_room_active() to authenticated;

-- Oda detay önizlemesi (katılmadan önce): üyelik gerektirmez ama özel oda
-- detayını davetli olmayanlara göstermez.
create or replace function public.audio_room_detail(p_room_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_room public.audio_rooms;
  v_mem  public.audio_room_members;
  v_can  boolean := false;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;

  if v_uid is not null then
    select * into v_mem from public.audio_room_members
    where room_id = p_room_id and user_id = v_uid
      and status in ('active', 'invited')
    order by created_at desc limit 1;
  end if;

  if v_mem.id is not null then
    v_can := true;
  elsif v_room.status = 'live' and v_room.room_type = 'public' then
    v_can := true;
  elsif v_room.status = 'live' and v_room.room_type = 'followers'
        and v_uid is not null and public.is_following(v_room.owner_id) then
    v_can := true;
  elsif v_room.status = 'live' and v_room.room_type = 'private' then
    -- Özel oda: davetli değilse varlığı bile sızdırma.
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;

  return jsonb_build_object(
    'id', r.id, 'owner_id', r.owner_id, 'title', r.title,
    'description', r.description, 'room_type', r.room_type,
    'status', r.status, 'started_at', r.started_at,
    'listener_count', r.listener_count,
    'speaker_count', (
      select count(*) from public.audio_room_members m
      where m.room_id = r.id and m.status = 'active'
        and m.seat in ('owner', 'cohost', 'speaker')
    ),
    'can_join', v_can,
    'my_status', case when v_mem.id is null then null else v_mem.status end,
    'my_seat', case when v_mem.id is null then null else v_mem.seat end
  ) from public.audio_rooms r where r.id = p_room_id;
end;
$$;

revoke all on function public.audio_room_detail(uuid) from public, anon;
grant execute on function public.audio_room_detail(uuid) to authenticated;

-- Katıl: public → herkes; followers → takipçi; private → davetli.
create or replace function public.audio_room_join(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_room   public.audio_rooms;
  v_mem    public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id for update;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if public.audio_room_is_banned(p_room_id, v_uid, 'room') then
    raise exception 'room_banned' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid
    and status in ('active', 'invited')
  order by created_at desc limit 1;

  if v_mem.id is not null and v_mem.status = 'active' then
    -- Zaten odada: sadece görünürlüğü tazele.
    update public.audio_room_members
    set last_seen_at = now(), updated_at = now()
    where id = v_mem.id;
    return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', false);
  end if;

  if v_mem.id is not null and v_mem.status = 'invited' then
    -- Davetli katılım: public/followers odada mod daveti, private odada
    -- oda daveti — ikisi de 'invited' satırıyla temsil edilir. Katılım
    -- anında yeni bir joined_at baseline'ı oluşur (oturum sohbeti).
    update public.audio_room_members
    set status = 'active', seat = 'listener', invite_seat = null,
        joined_at = now(), last_seen_at = now(), updated_at = now()
    where id = v_mem.id
    returning * into v_mem;

    perform public.audio_room_leave_others(p_room_id, v_uid);
    perform public.audio_room_refresh_counts(p_room_id);
    perform public.audio_room_failover(p_room_id);
    return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', true);
  end if;

  if v_room.room_type = 'private' then
    raise exception 'invite_required' using errcode = 'P0001';
  end if;

  if v_room.room_type = 'followers'
     and v_uid <> v_room.owner_id
     and not public.is_following(v_room.owner_id) then
    raise exception 'not_follower' using errcode = 'P0001';
  end if;

  -- Tek oda kuralı: başka odadaki aktif üyelik kapatılır.
  perform public.audio_room_leave_others(p_room_id, v_uid);

  insert into public.audio_room_members
    (room_id, user_id, seat, status, joined_at, last_seen_at)
  values (p_room_id, v_uid, 'listener', 'active', now(), now())
  returning * into v_mem;

  perform public.audio_room_refresh_counts(p_room_id);
  perform public.audio_room_failover(p_room_id);

  return jsonb_build_object('member', to_jsonb(v_mem), 'rejoined', true);
end;
$$;

revoke all on function public.audio_room_join(uuid) from public, anon;
grant execute on function public.audio_room_join(uuid) to authenticated;

create or replace function public.audio_room_leave(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.audio_room_members;
begin
  update public.audio_room_members
  set status = 'left', left_at = now(), updated_at = now(),
      hand_raised = false, invite_seat = null
  where room_id = p_room_id
    and user_id = v_uid
    and status in ('active', 'invited')
  returning * into v_row;

  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  -- Sahip ayrıldıysa liderlik devri denetlenir (oda kapanmaz).
  perform public.audio_room_failover(p_room_id);
  perform public.audio_room_refresh_counts(p_room_id);

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.audio_room_leave(uuid) from public, anon;
grant execute on function public.audio_room_leave(uuid) to authenticated;

-- Kalp atışı: last_seen_at tazelenir + failover kontrolü (lazy sweep).
create or replace function public.audio_room_heartbeat(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.audio_room_members;
begin
  update public.audio_room_members
  set last_seen_at = now(), updated_at = now()
  where room_id = p_room_id
    and user_id = v_uid
    and status = 'active'
  returning * into v_row;

  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  perform public.audio_room_failover(p_room_id);
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_heartbeat(uuid) from public, anon;
grant execute on function public.audio_room_heartbeat(uuid) to authenticated;

-- Oda durum özeti: sahne + dinleyiciler + bekleyenler + anket + benim durumum.
create or replace function public.audio_room_state(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_mem  public.audio_room_members;
  v_item jsonb;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid
    and status in ('active', 'invited')
  order by created_at desc limit 1;
  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  -- Failover kontrolü okumadan önce (lazy sweep).
  perform public.audio_room_failover(p_room_id);
  select * into v_room from public.audio_rooms where id = p_room_id;

  select jsonb_build_object(
    'room', jsonb_build_object(
      'id', r.id, 'owner_id', r.owner_id, 'prior_owner_id', r.prior_owner_id,
      'title', r.title, 'description', r.description, 'room_type', r.room_type,
      'status', r.status, 'started_at', r.started_at,
      'listener_count', r.listener_count
    ),
    'owner', (
      select jsonb_build_object(
        'id', p.id, 'user_id', p.id, 'username', p.username,
        'first_name', p.first_name, 'last_name', p.last_name,
        'avatar_path', p.avatar_path, 'is_verified', p.is_verified
      )
      from public.profiles p where p.id = r.owner_id
    ),
    'cohosts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified, 'mic_muted', m.mic_muted
      ) order by m.created_at)
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active' and m.seat = 'cohost'
    ), '[]'::jsonb),
    'speakers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified, 'mic_muted', m.mic_muted
      ) order by m.joined_at)
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active' and m.seat = 'speaker'
    ), '[]'::jsonb),
    'pending_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified
      ) order by m.updated_at desc)
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active'
        and m.seat = 'listener' and m.hand_raised = true
    ), '[]'::jsonb),
    'pending_invites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified
      ))
      from public.audio_room_members m
      join public.profiles p on p.id = m.user_id
      where m.room_id = p_room_id and m.status = 'active'
        and m.invite_seat = 'speaker'
    ), '[]'::jsonb),
    'speaker_seats_left', public.audio_room_speaker_seats(p_room_id),
    'listener_total', public.audio_room_listener_count(p_room_id),
    'active_poll', public.audio_room_poll_state(p_room_id),
    'me', jsonb_build_object(
      'member_id', v_mem.id, 'seat', v_mem.seat, 'status', v_mem.status,
      'hand_raised', v_mem.hand_raised, 'mic_muted', v_mem.mic_muted,
      'invite_seat', v_mem.invite_seat, 'joined_at', v_mem.joined_at,
      'can_moderate', public.audio_room_is_mod(p_room_id, v_uid),
      'is_owner', v_room.owner_id = v_uid,
      'is_prior_owner', v_room.prior_owner_id = v_uid
    ),
    'chat_muted_until', (
      select b.expires_at from public.audio_room_bans b
      where b.room_id = p_room_id and b.user_id = v_uid and b.kind = 'chat'
        and (b.expires_at is null or b.expires_at > now())
      order by b.created_at desc limit 1
    ),
    -- Sahip için: son 10dk içinde yanıtlanmamış liderlik geri talebi var mı?
    'pending_leadership_claim', exists (
      select 1 from public.audio_room_events e
      where e.room_id = p_room_id
        and e.action = 'leadership_claim'
        and e.created_at > now() - interval '10 minutes'
        and not exists (
          select 1 from public.audio_room_events e2
          where e2.room_id = p_room_id
            and e2.action in ('leadership_claim_accepted', 'leadership_claim_rejected')
            and e2.target_id = e.actor_id
            and e2.created_at > e.created_at
        )
    )
  ) into v_item
  from public.audio_rooms r where r.id = p_room_id;

  return v_item;
end;
$$;

revoke all on function public.audio_room_state(uuid) from public, anon;
grant execute on function public.audio_room_state(uuid) to authenticated;

-- Dinleyici listesi (sayfalı): sahne altındaki katılımcı şeridi için.
create or replace function public.audio_room_listeners(
  p_room_id uuid,
  p_offset integer default 0,
  p_limit integer default 50
)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total', public.audio_room_listener_count(p_room_id),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'user_id', m.user_id,
        'username', p.username, 'first_name', p.first_name,
        'last_name', p.last_name, 'avatar_path', p.avatar_path,
        'is_verified', p.is_verified, 'hand_raised', m.hand_raised
      ) order by m.joined_at)
      from (
        select * from public.audio_room_members m2
        where m2.room_id = p_room_id
          and (
            (m2.status = 'active' and m2.seat = 'listener')
            or (m2.status = 'active' and m2.invite_seat = 'speaker')
            or (m2.status = 'invited' and m2.invite_seat = 'speaker')
          )
        order by coalesce(m2.joined_at, m2.created_at)
        offset greatest(coalesce(p_offset, 0), 0)
        limit least(greatest(coalesce(p_limit, 50), 1), 200)
      ) m
      join public.profiles p on p.id = m.user_id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.audio_room_listeners(uuid, integer, integer) from public, anon;
grant execute on function public.audio_room_listeners(uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Konuşmacı akışı: el kaldır / davet / karar / sahneden in / mikrofon
-- ---------------------------------------------------------------------------

create or replace function public.audio_room_hand_raise(p_room_id uuid, p_raise boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_mem public.audio_room_members;
begin
  update public.audio_room_members
  set hand_raised = coalesce(p_raise, false), updated_at = now()
  where room_id = p_room_id and user_id = v_uid
    and status = 'active' and seat = 'listener'
  returning * into v_mem;

  if not found then
    raise exception 'not_listener' using errcode = 'P0001';
  end if;

  if p_raise then
    -- Modlara bildirim.
    insert into public.notifications
      (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
    select distinct m.user_id, v_uid, 'room_request',
           'Söz istiyor', null,
           'audio_room', p_room_id::text,
           '/audio-room/' || p_room_id::text
    from public.audio_room_members m
    join public.audio_rooms r on r.id = m.room_id
    where m.room_id = p_room_id and m.status = 'active'
      and (m.user_id = r.owner_id or m.seat = 'cohost')
      and m.user_id <> v_uid;
  end if;

  return jsonb_build_object('ok', true, 'hand_raised', coalesce(p_raise, false));
end;
$$;

revoke all on function public.audio_room_hand_raise(uuid, boolean) from public, anon;
grant execute on function public.audio_room_hand_raise(uuid, boolean) to authenticated;

-- Mod dinleyiciyi konuşmacı olarak davet eder.
create or replace function public.audio_room_speaker_invite(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_mem  public.audio_room_members;
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if public.audio_room_speaker_seats(p_room_id) <= 0 then
    raise exception 'speakers_full' using errcode = 'P0001';
  end if;
  if public.audio_room_is_banned(p_room_id, p_user_id, 'room') then
    raise exception 'user_banned' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set invite_seat = 'speaker', hand_raised = false,
      invited_by = v_uid, updated_at = now()
  where room_id = p_room_id and user_id = p_user_id
    and status = 'active' and seat = 'listener'
  returning * into v_mem;

  if not found then
    raise exception 'not_listener' using errcode = 'P0001';
  end if;

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    p_user_id, v_uid, 'room_invite',
    'Seni konuşmacı olmaya davet etti', null,
    'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_speaker_invite(uuid, uuid) from public, anon;
grant execute on function public.audio_room_speaker_invite(uuid, uuid) to authenticated;

-- Konuşmacı davet/koltuk talebine kendisi karar verir.
create or replace function public.audio_room_speaker_respond(p_room_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_mem public.audio_room_members;
begin
  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid
    and status = 'active' and seat = 'listener'
    and (invite_seat = 'speaker' or hand_raised = true)
  for update;

  if not found then
    raise exception 'no_pending' using errcode = 'P0001';
  end if;

  if not coalesce(p_accept, false) then
    update public.audio_room_members
    set invite_seat = null, hand_raised = false, updated_at = now()
    where id = v_mem.id;
    return jsonb_build_object('ok', true, 'seat', 'listener');
  end if;

  -- El kaldırma onayı mod tarafından da gelebilir; kendi talebini kendisi
  -- kabul edemez — koltuk mod onayı gerektirir. Burada yalnızca davet
  -- (invite_seat) kabul edilebilir.
  if v_mem.invite_seat is distinct from 'speaker' then
    raise exception 'invite_required' using errcode = 'P0001';
  end if;
  if public.audio_room_speaker_seats(p_room_id) <= 0 then
    raise exception 'speakers_full' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set seat = 'speaker', invite_seat = null, hand_raised = false,
      mic_muted = true, updated_at = now()
  where id = v_mem.id;

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'speaker_joined', v_uid);

  return jsonb_build_object('ok', true, 'seat', 'speaker');
end;
$$;

revoke all on function public.audio_room_speaker_respond(uuid, boolean) from public, anon;
grant execute on function public.audio_room_speaker_respond(uuid, boolean) to authenticated;

-- Mod el kaldırma talebini onaylar/reddeder.
create or replace function public.audio_room_speaker_decide(p_room_id uuid, p_user_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_mem public.audio_room_members;
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = p_user_id
    and status = 'active' and seat = 'listener'
    and hand_raised = true
  for update;
  if not found then
    raise exception 'no_request' using errcode = 'P0001';
  end if;

  if not coalesce(p_accept, false) then
    update public.audio_room_members
    set hand_raised = false, updated_at = now()
    where id = v_mem.id;
    return jsonb_build_object('ok', true);
  end if;

  if public.audio_room_speaker_seats(p_room_id) <= 0 then
    raise exception 'speakers_full' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set seat = 'speaker', hand_raised = false, mic_muted = true,
      decided_by = v_uid, updated_at = now()
  where id = v_mem.id;

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'speaker_approved', p_user_id);

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    p_user_id, v_uid, 'room_accept',
    'Konuşmacı olma talebin kabul edildi', null,
    'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_speaker_decide(uuid, uuid, boolean) from public, anon;
grant execute on function public.audio_room_speaker_decide(uuid, uuid, boolean) to authenticated;

-- Kullanıcı konuşmacı koltuğundan dinleyiciye döner.
create or replace function public.audio_room_step_down(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_mem public.audio_room_members;
begin
  update public.audio_room_members
  set seat = 'listener', hand_raised = false, invite_seat = null,
      mic_muted = false, updated_at = now()
  where room_id = p_room_id and user_id = v_uid
    and status = 'active' and seat in ('speaker', 'cohost')
  returning * into v_mem;

  if not found then
    raise exception 'not_on_stage' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid, 'step_down', v_uid,
          jsonb_build_object('from_seat', v_mem.seat));

  return jsonb_build_object('ok', true, 'seat', 'listener');
end;
$$;

revoke all on function public.audio_room_step_down(uuid) from public, anon;
grant execute on function public.audio_room_step_down(uuid) to authenticated;

-- Mod konuşmacıyı sahneden indirir (dinleyici olur; odadan atılmaz).
create or replace function public.audio_room_remove_speaker(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_tgt public.audio_room_members;
  v_new_seat text;
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  select * into v_tgt from public.audio_rooms r
  join public.audio_room_members m on m.room_id = r.id
  where r.id = p_room_id and m.user_id = p_user_id
    and m.status = 'active' and m.seat in ('speaker', 'cohost');

  if not found then
    raise exception 'not_on_stage' using errcode = 'P0001';
  end if;
  -- Hedef owner ise yalnızca admin indirebilir.
  if v_tgt.seat = 'owner' and not public.is_admin() then
    raise exception 'cannot_target_owner' using errcode = 'P0001';
  end if;
  -- Yardımcı lideri yalnızca owner (veya admin) indirebilir.
  if v_tgt.seat = 'cohost' then
    declare
      v_room public.audio_rooms;
    begin
      select * into v_room from public.audio_rooms where id = p_room_id;
      if v_room.owner_id <> v_uid and not public.is_admin() then
        raise exception 'not_allowed' using errcode = 'P0001';
      end if;
    end;
  end if;

  v_new_seat := 'listener';
  update public.audio_room_members
  set seat = v_new_seat, hand_raised = false, invite_seat = null,
      mic_muted = false, updated_at = now()
  where id = v_tgt.id;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid, 'speaker_removed', p_user_id,
          jsonb_build_object('from_seat', v_tgt.seat));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_remove_speaker(uuid, uuid) from public, anon;
grant execute on function public.audio_room_remove_speaker(uuid, uuid) to authenticated;

-- Yardımcı lider ata (en fazla 3; hedef aktif üye olmalı).
create or replace function public.audio_room_assign_cohost(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_mem public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if v_room.owner_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if p_user_id = v_room.owner_id then
    raise exception 'already_owner' using errcode = 'P0001';
  end if;
  if public.audio_room_cohost_count(p_room_id) >= 3 then
    raise exception 'cohosts_full' using errcode = 'P0001';
  end if;
  if public.audio_room_is_banned(p_room_id, p_user_id, 'room') then
    raise exception 'user_banned' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set seat = 'cohost', hand_raised = false, invite_seat = null,
      mic_muted = false, updated_at = now()
  where room_id = p_room_id and user_id = p_user_id
    and status = 'active' and seat in ('listener', 'speaker')
  returning * into v_mem;

  if not found then
    raise exception 'not_member' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'cohost_assigned', p_user_id);

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    p_user_id, v_uid, 'room_cohost',
    'Ses odasında yardımcı lider oldun', v_room.title,
    'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_assign_cohost(uuid, uuid) from public, anon;
grant execute on function public.audio_room_assign_cohost(uuid, uuid) to authenticated;

-- Yardımcı lider görevden alınır (owner veya admin; cohost kendini
-- audio_room_step_down ile bırakabilir).
create or replace function public.audio_room_remove_cohost(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_mem  public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if v_room.owner_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set seat = 'listener', hand_raised = false, invite_seat = null,
      mic_muted = false, updated_at = now()
  where room_id = p_room_id and user_id = p_user_id
    and status = 'active' and seat = 'cohost'
  returning * into v_mem;

  if not found then
    raise exception 'not_cohost' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'cohost_removed', p_user_id);

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_remove_cohost(uuid, uuid) from public, anon;
grant execute on function public.audio_room_remove_cohost(uuid, uuid) to authenticated;

-- Kullanıcıyı odadan çıkar (kick): yeniden katılabilir.
create or replace function public.audio_room_kick(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_tgt  public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;

  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  select * into v_tgt from public.audio_room_members m
  where m.room_id = p_room_id and m.user_id = p_user_id
    and m.status = 'active';
  if not found then
    raise exception 'not_member' using errcode = 'P0001';
  end if;
  if p_user_id = v_room.owner_id then
    raise exception 'cannot_target_owner' using errcode = 'P0001';
  end if;
  if v_tgt.seat = 'cohost' and v_room.owner_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set status = 'left', left_at = now(), updated_at = now(),
      hand_raised = false, invite_seat = null
  where id = v_tgt.id;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid, 'member_kicked', p_user_id,
          jsonb_build_object('seat', v_tgt.seat));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_kick(uuid, uuid) from public, anon;
grant execute on function public.audio_room_kick(uuid, uuid) to authenticated;

-- Geçici odaya giriş engeli (ban kind='room', expires_at null = süresiz).
create or replace function public.audio_room_ban(p_room_id uuid, p_user_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  -- Aktif üyeyse önce odadan çıkar.
  update public.audio_room_members
  set status = 'left', left_at = now(), updated_at = now(),
      hand_raised = false, invite_seat = null
  where room_id = p_room_id and user_id = p_user_id
    and status in ('active', 'invited');

  -- Aynı türde açık banları kapat, yenisini aç.
  update public.audio_room_bans
  set expires_at = now()
  where room_id = p_room_id and user_id = p_user_id and kind = 'room';

  insert into public.audio_room_bans (room_id, user_id, kind, reason, banned_by)
  values (p_room_id, p_user_id, 'room',
          nullif(btrim(coalesce(p_reason, '')), ''), v_uid);

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid, 'member_banned', p_user_id,
          jsonb_build_object('reason', p_reason));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_ban(uuid, uuid, text) from public, anon;
grant execute on function public.audio_room_ban(uuid, uuid, text) to authenticated;

create or replace function public.audio_room_unban(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_bans
  set expires_at = now()
  where room_id = p_room_id and user_id = p_user_id
    and kind = 'room' and (expires_at is null or expires_at > now());

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'member_unbanned', p_user_id);

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_unban(uuid, uuid) from public, anon;
grant execute on function public.audio_room_unban(uuid, uuid) to authenticated;

-- Mikrofon susturma kaydı (LiveKit tarafı audio-room-mod edge fn'de;
-- burası DB'deki mic_muted bayrağını ve denetim kaydını tutar).
create or replace function public.audio_room_set_mic_muted(
  p_room_id uuid,
  p_user_id uuid,
  p_muted boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_members
  set mic_muted = coalesce(p_muted, false), updated_at = now()
  where room_id = p_room_id and user_id = p_user_id
    and status = 'active' and seat in ('owner', 'cohost', 'speaker');

  if not found then
    raise exception 'not_on_stage' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid,
          case when p_muted then 'mic_muted' else 'mic_unmuted' end,
          p_user_id, '{}'::jsonb);

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_set_mic_muted(uuid, uuid, boolean) from public, anon;
grant execute on function public.audio_room_set_mic_muted(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Sohbet: oturum bazlı görünürlük (joined_at sonrası), silme, sabitleme,
-- süreli yazma kısıtı.
-- ---------------------------------------------------------------------------

create or replace function public.audio_room_chat_add(
  p_room_id uuid,
  p_body text,
  p_reply_to uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_body text := btrim(coalesce(p_body, ''));
  v_mem  public.audio_room_members;
  v_row  public.audio_room_chat_messages;
begin
  if char_length(v_body) = 0 or char_length(v_body) > 300 then
    raise exception 'invalid_message' using errcode = 'P0001';
  end if;

  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid and status = 'active';
  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  if public.audio_room_is_banned(p_room_id, v_uid, 'chat') then
    raise exception 'chat_muted' using errcode = 'P0001';
  end if;

  if (
    select count(*) from public.audio_room_chat_messages c
    where c.author_id = v_uid
      and c.created_at > now() - interval '1 minute'
      and c.deleted_at is null
  ) >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  if p_reply_to is not null and not exists (
    select 1 from public.audio_room_chat_messages c
    where c.id = p_reply_to and c.room_id = p_room_id and c.deleted_at is null
  ) then
    raise exception 'reply_not_found' using errcode = 'P0001';
  end if;

  insert into public.audio_room_chat_messages
    (room_id, author_id, body, reply_to_id)
  values (p_room_id, v_uid, v_body, p_reply_to)
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id, 'room_id', v_row.room_id, 'author_id', v_row.author_id,
    'body', v_row.body, 'reply_to_id', v_row.reply_to_id,
    'pinned', v_row.pinned, 'created_at', v_row.created_at,
    'author_username', (select username from public.profiles where id = v_uid),
    'author_first_name', (select first_name from public.profiles where id = v_uid),
    'author_last_name', (select last_name from public.profiles where id = v_uid),
    'author_avatar_path', (select avatar_path from public.profiles where id = v_uid)
  );
end;
$$;

revoke all on function public.audio_room_chat_add(uuid, text, uuid) from public, anon;
grant execute on function public.audio_room_chat_add(uuid, text, uuid) to authenticated;

-- Oturum bazlı görünürlük: yalnızca çağıranın joined_at sonrasındaki
-- mesajlar döner. Engellenen kullanıcıların mesajları filtrelenir.
create or replace function public.audio_room_chat_list(
  p_room_id uuid,
  p_before timestamptz default null,
  p_limit integer default 50
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_mem public.audio_room_members;
begin
  select * into v_mem from public.audio_room_members
  where room_id = p_room_id and user_id = v_uid and status = 'active';
  if not found then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  return coalesce((
    select jsonb_agg(item order by (item ->> 'created_at'))
    from (
      select jsonb_build_object(
        'id', c.id, 'room_id', c.room_id, 'author_id', c.author_id,
        'body', c.body, 'reply_to_id', c.reply_to_id, 'pinned', c.pinned,
        'created_at', c.created_at,
        'author_username', p.username,
        'author_first_name', p.first_name,
        'author_last_name', p.last_name,
        'author_avatar_path', p.avatar_path
      ) as item
      from public.audio_room_chat_messages c
      join public.profiles p on p.id = c.author_id
      where c.room_id = p_room_id
        and c.deleted_at is null
        and c.created_at >= v_mem.joined_at
        and (p_before is null or c.created_at < p_before)
        and not public.is_blocked(c.author_id, v_uid)
      order by c.created_at desc
      limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.audio_room_chat_list(uuid, timestamptz, integer) from public, anon;
grant execute on function public.audio_room_chat_list(uuid, timestamptz, integer) to authenticated;

create or replace function public.audio_room_chat_delete(p_room_id uuid, p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_msg public.audio_room_chat_messages;
begin
  select * into v_msg from public.audio_room_chat_messages
  where id = p_message_id and room_id = p_room_id;
  if not found or v_msg.deleted_at is not null then
    raise exception 'message_not_found' using errcode = 'P0001';
  end if;
  if v_msg.author_id <> v_uid and not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_chat_messages
  set deleted_at = now()
  where id = p_message_id;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid, 'chat_deleted', v_msg.author_id,
          jsonb_build_object('message_id', p_message_id));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_chat_delete(uuid, uuid) from public, anon;
grant execute on function public.audio_room_chat_delete(uuid, uuid) to authenticated;

create or replace function public.audio_room_chat_pin(
  p_room_id uuid,
  p_message_id uuid,
  p_pinned boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_chat_messages
  set pinned = coalesce(p_pinned, false)
  where id = p_message_id and room_id = p_room_id and deleted_at is null;

  if not found then
    raise exception 'message_not_found' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid,
          case when p_pinned then 'chat_pinned' else 'chat_unpinned' end,
          null, jsonb_build_object('message_id', p_message_id));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_chat_pin(uuid, uuid, boolean) from public, anon;
grant execute on function public.audio_room_chat_pin(uuid, uuid, boolean) to authenticated;

-- Süreli sohbet kısıtı: p_minutes null → süresiz. İzinli: 5/15/60/null.
create or replace function public.audio_room_chat_mute(
  p_room_id uuid,
  p_user_id uuid,
  p_minutes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if p_minutes is not null and p_minutes not in (5, 15, 60) then
    raise exception 'invalid_duration' using errcode = 'P0001';
  end if;

  -- Hedef owner ise yalnızca admin.
  if exists (
    select 1 from public.audio_rooms r
    where r.id = p_room_id and r.owner_id = p_user_id
  ) and not public.is_admin() then
    raise exception 'cannot_target_owner' using errcode = 'P0001';
  end if;

  -- Açık chat banlarını kapat.
  update public.audio_room_bans
  set expires_at = now()
  where room_id = p_room_id and user_id = p_user_id and kind = 'chat';

  insert into public.audio_room_bans (room_id, user_id, kind, reason, banned_by, expires_at)
  values (
    p_room_id, p_user_id, 'chat', 'Sohbet kısıtı', v_uid,
    case when p_minutes is null then null else now() + make_interval(mins => p_minutes) end
  );

  insert into public.audio_room_events (room_id, actor_id, action, target_id, meta)
  values (p_room_id, v_uid, 'chat_muted', p_user_id,
          jsonb_build_object('minutes', p_minutes));

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    p_user_id, v_uid, 'system',
    case when p_minutes is null then 'Sohbetin süresiz kısıtlandı'
         else 'Sohbetin ' || p_minutes::text || ' dakika kısıtlandı' end,
    null, 'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_chat_mute(uuid, uuid, integer) from public, anon;
grant execute on function public.audio_room_chat_mute(uuid, uuid, integer) to authenticated;

create or replace function public.audio_room_chat_unmute(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_bans
  set expires_at = now()
  where room_id = p_room_id and user_id = p_user_id
    and kind = 'chat' and (expires_at is null or expires_at > now());

  insert into public.audio_room_events (room_id, actor_id, action, target_id)
  values (p_room_id, v_uid, 'chat_unmuted', p_user_id);

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_chat_unmute(uuid, uuid) from public, anon;
grant execute on function public.audio_room_chat_unmute(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Anketler: oluştur / oy ver / kapat / durum.
-- ---------------------------------------------------------------------------

-- Aktif anketin durumunu döner (oy verenler anonim; yalnızca sayılar).
create or replace function public.audio_room_poll_state(p_room_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id, 'question', p.question, 'status', p.status,
    'ends_at', p.ends_at, 'created_at', p.created_at,
    'total_votes', (select count(*) from public.audio_room_poll_votes v where v.poll_id = p.id),
    'options', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'label', o.label, 'sort', o.sort,
        'votes', (select count(*) from public.audio_room_poll_votes v where v.option_id = o.id)
      ) order by o.sort)
      from public.audio_room_poll_options o
      where o.poll_id = p.id
    ), '[]'::jsonb)
  )
  from public.audio_room_polls p
  where p.room_id = p_room_id and p.status = 'active'
    and (p.ends_at is null or p.ends_at > now())
  order by p.created_at desc
  limit 1;
$$;

revoke all on function public.audio_room_poll_state(uuid) from public, anon;
grant execute on function public.audio_room_poll_state(uuid) to authenticated, service_role;

create or replace function public.audio_room_poll_create(
  p_room_id uuid,
  p_question text,
  p_options text[],
  p_minutes integer default 10
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_q   text := btrim(coalesce(p_question, ''));
  v_poll public.audio_room_polls;
  v_opt  text;
  v_i    integer := 0;
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if char_length(v_q) = 0 or char_length(v_q) > 200 then
    raise exception 'invalid_question' using errcode = 'P0001';
  end if;
  if p_options is null or array_length(p_options, 1) < 2 then
    raise exception 'invalid_options' using errcode = 'P0001';
  end if;
  if p_minutes is not null and (p_minutes < 1 or p_minutes > 1440) then
    raise exception 'invalid_duration' using errcode = 'P0001';
  end if;

  -- Aynı anda tek aktif anket: eskisini kapat.
  update public.audio_room_polls
  set status = 'closed', closed_at = now()
  where room_id = p_room_id and status = 'active';

  insert into public.audio_room_polls (room_id, question, created_by, ends_at)
  values (
    p_room_id, v_q, v_uid,
    case when p_minutes is null then null else now() + make_interval(mins => p_minutes) end
  )
  returning * into v_poll;

  foreach v_opt in array p_options loop
    v_i := v_i + 1;
    if char_length(btrim(coalesce(v_opt, ''))) > 0 then
      insert into public.audio_room_poll_options (poll_id, label, sort)
      values (v_poll.id, btrim(v_opt), v_i);
    end if;
  end loop;

  if (select count(*) from public.audio_room_poll_options where poll_id = v_poll.id) < 2 then
    raise exception 'invalid_options' using errcode = 'P0001';
  end if;

  insert into public.audio_room_events (room_id, actor_id, action, meta)
  values (p_room_id, v_uid, 'poll_created',
          jsonb_build_object('poll_id', v_poll.id, 'question', v_q));

  return jsonb_build_object('id', v_poll.id);
end;
$$;

revoke all on function public.audio_room_poll_create(uuid, text, text[], integer) from public, anon;
grant execute on function public.audio_room_poll_create(uuid, text, text[], integer) to authenticated;

create or replace function public.audio_room_poll_vote(
  p_room_id uuid,
  p_poll_id uuid,
  p_option_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  -- Aktif üye olmalı.
  if not exists (
    select 1 from public.audio_room_members m
    where m.room_id = p_room_id and m.user_id = v_uid and m.status = 'active'
  ) then
    raise exception 'not_in_room' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.audio_room_polls p
    where p.id = p_poll_id and p.room_id = p_room_id and p.status = 'active'
      and (p.ends_at is null or p.ends_at > now())
  ) then
    raise exception 'poll_not_active' using errcode = 'P0001';
  end if;

  if not exists (
    select 1 from public.audio_room_poll_options o
    where o.id = p_option_id and o.poll_id = p_poll_id
  ) then
    raise exception 'invalid_option' using errcode = 'P0001';
  end if;

  insert into public.audio_room_poll_votes (poll_id, option_id, user_id)
  values (p_poll_id, p_option_id, v_uid)
  on conflict (poll_id, user_id) do nothing;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_poll_vote(uuid, uuid, uuid) from public, anon;
grant execute on function public.audio_room_poll_vote(uuid, uuid, uuid) to authenticated;

create or replace function public.audio_room_poll_close(p_room_id uuid, p_poll_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_room_polls
  set status = 'closed', closed_at = now()
  where id = p_poll_id and room_id = p_room_id and status = 'active';

  if not found then
    raise exception 'poll_not_found' using errcode = 'P0001';
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_poll_close(uuid, uuid) from public, anon;
grant execute on function public.audio_room_poll_close(uuid, uuid) to authenticated;

-- Kapanan son anketin sonucu (modlar ve herkes görebilir; anonim).
create or replace function public.audio_room_poll_result(p_room_id uuid, p_poll_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p.id, 'question', p.question, 'status', p.status,
    'total_votes', (select count(*) from public.audio_room_poll_votes v where v.poll_id = p.id),
    'options', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'label', o.label, 'sort', o.sort,
        'votes', (select count(*) from public.audio_room_poll_votes v where v.option_id = o.id)
      ) order by o.sort)
      from public.audio_room_poll_options o
      where o.poll_id = p.id
    ), '[]'::jsonb)
  )
  from public.audio_room_polls p
  where p.id = p_poll_id and p.room_id = p_room_id;
$$;

revoke all on function public.audio_room_poll_result(uuid, uuid) from public, anon;
grant execute on function public.audio_room_poll_result(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Şikayet
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_report_add(
  p_room_id uuid,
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
  v_row  public.audio_room_reports;
begin
  if not exists (
    select 1 from public.audio_rooms r
    where r.id = p_room_id and r.status = 'live'
  ) then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if p_category not in ('inappropriate','harassment','hate','violence','sexual','spam','other') then
    raise exception 'invalid_category' using errcode = 'P0001';
  end if;
  if (
    select count(*) from public.audio_room_reports rp
    where rp.reporter_id = v_uid
      and rp.created_at > now() - interval '1 hour'
  ) >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  insert into public.audio_room_reports
    (room_id, reporter_id, subject_id, category, description)
  values (p_room_id, v_uid, p_subject_id, p_category, v_desc)
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.audio_room_report_add(uuid, text, text, uuid) from public, anon;
grant execute on function public.audio_room_report_add(uuid, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Özel oda daveti: owner/cohost dinleyiyi odaya davet eder (status='invited').
-- ---------------------------------------------------------------------------
create or replace function public.audio_room_invite(p_room_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_mem  public.audio_room_members;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if public.audio_room_is_banned(p_room_id, p_user_id, 'room') then
    raise exception 'user_banned' using errcode = 'P0001';
  end if;

  -- Halihazırda aktif üyeyse dokunma.
  if exists (
    select 1 from public.audio_room_members m
    where m.room_id = p_room_id and m.user_id = p_user_id
      and m.status in ('active', 'invited')
  ) then
    raise exception 'already_member' using errcode = 'P0001';
  end if;

  insert into public.audio_room_members
    (room_id, user_id, seat, status, invited_by)
  values (p_room_id, p_user_id, 'listener', 'invited', v_uid)
  returning * into v_mem;

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  values (
    p_user_id, v_uid, 'room_invite',
    'Seni özel ses odasına davet etti', v_room.title,
    'audio_room', p_room_id::text, '/audio-room/' || p_room_id::text
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_invite(uuid, uuid) from public, anon;
grant execute on function public.audio_room_invite(uuid, uuid) to authenticated;

-- Davet reddi: 'invited' satırını kapat.
create or replace function public.audio_room_invite_decline(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.audio_room_members
  set status = 'left', left_at = now(), updated_at = now()
  where room_id = p_room_id and user_id = v_uid and status = 'invited';

  if not found then
    raise exception 'no_invite' using errcode = 'P0001';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_invite_decline(uuid) from public, anon;
grant execute on function public.audio_room_invite_decline(uuid) to authenticated;

-- Oda sahibi oda türünü değiştirebilir (public/followers/private).
create or replace function public.audio_room_set_type(p_room_id uuid, p_room_type text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if v_room.owner_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;
  if p_room_type not in ('public', 'followers', 'private') then
    raise exception 'invalid_room_type' using errcode = 'P0001';
  end if;

  -- Public'e dönerken private davetlileri kapat.
  if p_room_type <> 'private' then
    update public.audio_room_members
    set status = 'left', left_at = now(), updated_at = now()
    where room_id = p_room_id and status = 'invited';
  end if;

  update public.audio_rooms
  set room_type = p_room_type, updated_at = now()
  where id = p_room_id
  returning * into v_room;

  insert into public.audio_room_events (room_id, actor_id, action, meta)
  values (p_room_id, v_uid, 'room_type_changed',
          jsonb_build_object('room_type', p_room_type));

  return jsonb_build_object('ok', true, 'room_type', p_room_type);
end;
$$;

revoke all on function public.audio_room_set_type(uuid, text) from public, anon;
grant execute on function public.audio_room_set_type(uuid, text) to authenticated;

-- Oda başlığını/açıklamasını güncelle (yalnızca sahip/admin).
create or replace function public.audio_room_update_info(
  p_room_id uuid,
  p_title text default null,
  p_description text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_room public.audio_rooms;
  v_title text := btrim(coalesce(p_title, ''));
  v_desc  text := nullif(btrim(coalesce(p_description, '')), '');
begin
  select * into v_room from public.audio_rooms where id = p_room_id;
  if not found or v_room.status <> 'live' then
    raise exception 'room_not_found' using errcode = 'P0001';
  end if;
  if v_room.owner_id <> v_uid and not public.is_admin() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  update public.audio_rooms
  set title = case when p_title is null then title else v_title end,
      description = case when p_description is null then description else v_desc end,
      updated_at = now()
  where id = p_room_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.audio_room_update_info(uuid, text, text) from public, anon;
grant execute on function public.audio_room_update_info(uuid, text, text) to authenticated;
