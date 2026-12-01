-- 0310 — Anket yaşam döngüsü: erken bitirme, duraklatma, gizleme, iptal ve
-- onaylı soft-delete akışı.
--
-- Durum makinesi (sports_polls.status):
--   draft → active|deleted
--   active → paused|completed|hidden|cancelled|deletion_requested
--   paused → active|completed|hidden|cancelled|deletion_requested
--   completed → hidden|deletion_requested
--   hidden → active|deletion_requested
--   cancelled → deletion_requested
--   deletion_requested → deleted|<prev_status> (yalnızca sports.manage onayı/red)
--   deleted → terminal
--
-- 'scheduled', 'closed', 'disabled' türetilmiş/eski değerlerdir; kayıtlı durum
-- her zaman yukarıdaki listededir. Geçersiz geçişler sports_poll_transition_allowed
-- ile engellenir. Tüm yazma işlemleri sports_admin_audit_logs'a eski/yeni durum,
-- kullanıcı, tarih ve gerekçeyle yazılır.

-- ---------------------------------------------------------------------------
-- 1. Yetkiler ve sayfa yöneticisi rolü
-- ---------------------------------------------------------------------------
insert into public.admin_permissions (code, description_tr) values
  ('sports.polls.view',   'Atandığı maç sayfalarının anketlerini görüntüleme'),
  ('sports.polls.manage', 'Atandığı maç sayfalarının anketlerini yönetme (bitirme, duraklatma, gizleme, iptal, silme talebi)')
on conflict (code) do update set description_tr = excluded.description_tr;

insert into public.roles (key, name, description, rank) values
  ('page_manager', 'Sayfa Yöneticisi', 'Yalnızca kendisine atanan spor sayfalarının anketlerini yönetir', 27)
on conflict (key) do update
  set name = excluded.name,
      description = excluded.description,
      rank = excluded.rank;

insert into public.admin_role_permissions (role_key, permission_code)
select v.role_key, v.permission_code
from (values
  ('page_manager', 'sports.view'),
  ('page_manager', 'sports.polls.view'),
  ('page_manager', 'sports.polls.manage'),
  ('admin',        'sports.polls.view'),
  ('admin',        'sports.polls.manage'),
  ('moderator',    'sports.polls.view'),
  ('moderator',    'sports.polls.manage')
) as v(role_key, permission_code)
where exists (select 1 from public.roles r where r.key = v.role_key)
on conflict do nothing;

-- Merkez ekibi dışındaki sayfa yöneticilerinin kapsamı: hangi maç sayfasının
-- anketlerini yönetebileceği. Erişim yalnızca security definer RPC'ler üzerinden.
create table if not exists public.sports_poll_scopes (
  user_id     uuid not null references auth.users (id) on delete cascade,
  fixture_id  bigint not null references public.sports_fixtures (id) on delete cascade,
  granted_by  uuid references public.profiles (id) on delete set null,
  granted_at  timestamptz not null default now(),
  reason      text,
  primary key (user_id, fixture_id)
);
alter table public.sports_poll_scopes enable row level security;
revoke all on public.sports_poll_scopes from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Yardımcılar
-- ---------------------------------------------------------------------------
-- has_permission'ın kullanıcı parametreli sürümü (security definer içinde
-- başka bir kullanıcı adına yetki kontrolü için).
create or replace function public.tz_user_has_permission(p_uid uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case
    when p_uid is null then false
    when exists (
      select 1 from public.user_role_assignments a
      where a.user_id = p_uid and a.role_key = 'super_admin'
        and (a.expires_at is null or a.expires_at > now())
    ) then true
    else exists (
      select 1
      from public.user_role_assignments a
      join public.admin_role_permissions rp on rp.role_key = a.role_key
      where a.user_id = p_uid
        and (a.expires_at is null or a.expires_at > now())
        and rp.permission_code = p_permission
    )
  end
$$;

-- Merkez anket ekibi: spor moderatörü veya spor yöneticisi.
create or replace function public.sports_poll_is_staff(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.tz_user_has_permission(p_uid, 'sports.moderate')
      or public.tz_user_has_permission(p_uid, 'sports.manage')
$$;

-- Kullanıcının bu maçın anketlerini yönetip yönetemeyeceği:
-- merkez ekibi ya da sports.polls.manage izni + fixture kapsamı.
create or replace function public.sports_poll_can_manage(p_fixture bigint, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.sports_poll_is_staff(p_uid)
      or (
        public.tz_user_has_permission(p_uid, 'sports.polls.manage')
        and exists (
          select 1 from public.sports_poll_scopes s
          where s.user_id = p_uid and s.fixture_id = p_fixture
        )
      )
$$;

-- İzin verilen durum geçişleri. 'scheduled'/'closed'/'disabled' kayıtlı durum
-- değildir; çağıran taraf önce normalize eder.
create or replace function public.sports_poll_transition_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
as $$
  select case p_from
    when 'draft'      then p_to in ('active', 'deletion_requested')
    when 'active'     then p_to in ('paused', 'completed', 'hidden', 'cancelled', 'deletion_requested')
    when 'paused'     then p_to in ('active', 'completed', 'hidden', 'cancelled', 'deletion_requested')
    when 'completed'  then p_to in ('hidden', 'deletion_requested')
    when 'hidden'     then p_to in ('active', 'deletion_requested')
    when 'cancelled'  then p_to in ('deletion_requested')
    when 'deletion_requested' then p_to in ('deleted')  -- red→prev_status review fonksiyonunda
    else false
  end
$$;

create or replace function public.sports_poll_normalize_status(p_status text)
returns text
language sql
immutable
as $$
  select case p_status
    when 'closed' then 'completed'
    when 'disabled' then 'hidden'
    when 'scheduled' then 'active'
    else p_status
  end
$$;

-- Süresi geçen aktif anketleri completed'a çeker. Admin görünümlerinde ve
-- yazma işlemlerinde çağrılır; doğal bitiş 'expired', elle bitirme 'manual_end'.
create or replace function public.sports_polls_sweep()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  update public.sports_polls
     set status = 'completed',
         end_reason = 'expired',
         closed_at = coalesce(closed_at, closes_at, now()),
         updated_at = now()
   where status = 'active'
     and closes_at is not null
     and closes_at <= now();
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Şema: yeni kolonlar, durum kısıtı ve mevcut veri göçü
-- ---------------------------------------------------------------------------
alter table public.sports_polls
  add column if not exists end_reason text,
  add column if not exists closed_at timestamptz,
  add column if not exists paused_at timestamptz,
  add column if not exists hidden_reason text,
  add column if not exists cancelled_reason text,
  add column if not exists deletion_reason text,
  add column if not exists deletion_requested_by uuid references public.profiles (id) on delete set null,
  add column if not exists deletion_requested_at timestamptz,
  add column if not exists prev_status text,
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles (id) on delete set null;

update public.sports_polls
   set status = 'completed',
       closed_at = coalesce(closed_at, updated_at),
       end_reason = coalesce(end_reason, 'expired')
 where status = 'closed';

update public.sports_polls
   set status = 'hidden',
       hidden_reason = coalesce(hidden_reason, 'Devre dışı bırakıldı')
 where status = 'disabled';

alter table public.sports_polls drop constraint if exists sports_polls_status_check;
alter table public.sports_polls add constraint sports_polls_status_check
  check (status in ('draft', 'scheduled', 'active', 'paused', 'completed',
                    'hidden', 'cancelled', 'deletion_requested', 'deleted'));

create index if not exists sports_polls_status_idx on public.sports_polls (status) where status in ('paused', 'hidden', 'cancelled', 'deletion_requested');

-- ---------------------------------------------------------------------------
-- 4. Kullanıcıya dönük anket JSON'u: yeni durumlar
-- ---------------------------------------------------------------------------
create or replace function public.sports_poll_json(p_poll uuid, p_me uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p public.sports_polls;
  v_state text;
  v_base text;
  v_my uuid;
  v_visible boolean;
begin
  select * into p from public.sports_polls where id = p_poll;
  if p.id is null then
    return null;
  end if;
  -- Silme talebi bekleyen ankette kullanıcılar önceki durumunu görmeye devam eder;
  -- oylama vote fonksiyonunda zaten kapalıdır (status <> 'active').
  v_base := public.sports_poll_normalize_status(
    case when p.status = 'deletion_requested' then coalesce(p.prev_status, 'active') else p.status end);
  v_state := case
    when v_base in ('draft', 'paused', 'hidden', 'cancelled', 'deleted') then v_base
    when v_base = 'completed' then 'completed'
    when p.closes_at is not null and p.closes_at <= now() then 'completed'
    when p.opens_at > now() then 'scheduled'
    else 'active' end;
  if p_me is not null then
    select option_id into v_my from public.sports_poll_votes where poll_id = p_poll and user_id = p_me;
  end if;
  v_visible := case p.results_visibility
    when 'always' then true
    when 'after_close' then v_state in ('completed', 'cancelled')
    else v_state in ('completed', 'cancelled') or v_my is not null end;
  if v_state = 'cancelled' then
    v_visible := false;  -- iptal edilen ankette kazanan/sonuç açıklanmaz
  end if;
  return jsonb_build_object(
    'id', p.id, 'fixture_id', p.fixture_id, 'question', p.question, 'kind', p.kind, 'state', v_state,
    'opens_at', p.opens_at, 'closes_at', p.closes_at, 'allow_change', p.allow_change,
    'results_visibility', p.results_visibility, 'results_visible', v_visible,
    'end_reason', p.end_reason,
    'total_votes', case when v_visible then p.total_votes end,
    'my_vote', v_my,
    'options', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', o.id, 'label', o.label, 'player_id', o.player_id,
                 'votes', case when v_visible then o.votes end,
                 'pct', case when v_visible and p.total_votes > 0 then round(o.votes * 100.0 / p.total_votes, 1) end)
                 order by o.sort_order)
               from public.sports_poll_options o where o.poll_id = p.id), '[]'::jsonb)
  );
end;
$$;

-- Gizlenen, silinen ve taslak anketler kullanıcı listesine girmez; duraklatılmış,
-- tamamlanmış ve iptal edilmiş anketler arşiv davranışı için listede kalır.
create or replace function public.sports_polls_list(p_fixture bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.sports_fixture_visible(p_fixture) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(public.sports_poll_json(p.id, v_uid) order by p.created_at desc)
      from public.sports_polls p
     where p.fixture_id = p_fixture
       and p.status not in ('draft', 'disabled', 'hidden', 'deleted')
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Admin: anket listesi ve oluşturma (merkez ekibi + kapsamlı sayfa yöneticisi)
-- ---------------------------------------------------------------------------
create or replace function public.sports_admin_polls(p_fixture bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('sports.polls.view');
  if not public.sports_poll_can_manage(p_fixture, auth.uid()) then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;
  perform public.sports_polls_sweep();
  return coalesce((
    select jsonb_agg(public.sports_poll_json(p.id, null) || jsonb_build_object(
             'status', p.status, 'auto_key', p.auto_key, 'created_at', p.created_at,
             'end_reason', p.end_reason, 'closed_at', p.closed_at, 'paused_at', p.paused_at,
             'hidden_reason', p.hidden_reason, 'cancelled_reason', p.cancelled_reason,
             'deletion_reason', p.deletion_reason, 'deletion_requested_at', p.deletion_requested_at,
             'prev_status', p.prev_status, 'deleted_at', p.deleted_at,
             'real_total', p.total_votes,
             'real_options', (select jsonb_agg(jsonb_build_object('id', o.id, 'label', o.label, 'votes', o.votes) order by o.sort_order)
                                from public.sports_poll_options o where o.poll_id = p.id),
             'new_account_votes', (select count(*) from public.sports_poll_votes v join public.profiles pr on pr.id = v.user_id
                                    where v.poll_id = p.id and pr.created_at > v.created_at - interval '24 hours'),
             'changed_votes', (select count(*) from public.sports_poll_votes v where v.poll_id = p.id and v.change_count > 0))
           order by p.created_at desc)
      from public.sports_polls p where p.fixture_id = p_fixture
  ), '[]'::jsonb);
end;
$$;

create or replace function public.sports_admin_poll_create(
  p_fixture bigint, p_question text, p_options text[], p_closes_at timestamptz, p_allow_change boolean,
  p_visibility text, p_reason text, p_opens_at timestamptz default null, p_draft boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('sports.polls.manage');
  v_reason text := public.sports_require_reason(p_reason);
  v_id uuid;
begin
  if not exists (select 1 from public.sports_fixtures where id = p_fixture) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not public.sports_poll_can_manage(p_fixture, v_uid) then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;
  if char_length(trim(coalesce(p_question, ''))) < 5 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_visibility not in ('after_vote', 'always', 'after_close') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if p_closes_at is not null and p_closes_at <= coalesce(p_opens_at, now()) then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  v_id := public.sports_poll_create_internal(p_fixture, p_question, 'custom',
            array(select trim(x) from unnest(p_options) x where char_length(trim(x)) > 0),
            null, p_closes_at, p_allow_change, p_visibility, v_uid, null, p_opens_at,
            case when p_draft then 'draft' else 'active' end);
  perform public.sports_audit(v_uid, 'poll_created', 'poll', v_id::text, v_reason, null,
                              jsonb_build_object('fixture_id', p_fixture, 'question', p_question, 'options', p_options));
  perform public.sports_broadcast(p_fixture, 'polls');
  return public.sports_admin_polls(p_fixture);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Admin: durum geçişleri (erken bitir, duraklat, gizle, iptal, silme talebi)
-- ---------------------------------------------------------------------------
create or replace function public.sports_admin_poll_action(p_poll uuid, p_action text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('sports.polls.manage');
  v_reason text := public.sports_require_reason(p_reason);
  p public.sports_polls;
  v_from text;
  v_to text;
  v_shift interval;
begin
  perform public.sports_polls_sweep();
  select * into p from public.sports_polls where id = p_poll;
  if p.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not public.sports_poll_can_manage(p.fixture_id, v_uid) then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;
  v_from := public.sports_poll_normalize_status(p.status);
  v_shift := null;

  -- 'activate' eski çağrılar için korunur: duruma göre doğru geçişe yönlendirilir.
  if p_action = 'activate' then
    if v_from = 'paused' then
      p_action := 'resume';
    elsif v_from = 'hidden' then
      p_action := 'unhide';
    elsif v_from = 'draft' then
      p_action := 'publish';
    else
      raise exception 'invalid_action' using errcode = '22023';
    end if;
  end if;

  case p_action
    when 'end', 'close' then v_to := 'completed';
    when 'pause' then v_to := 'paused';
    when 'resume', 'publish' then v_to := 'active';
    when 'unhide' then v_to := 'active';
    when 'hide', 'disable' then v_to := 'hidden';
    when 'cancel' then v_to := 'cancelled';
    when 'delete_request' then v_to := 'deletion_requested';
    else raise exception 'invalid_action' using errcode = '22023';
  end case;

  -- 'resume' yalnızca paused'dan; diğerleri transition tablosuna göre.
  if p_action = 'resume' and v_from <> 'paused' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if p_action = 'unhide' and v_from <> 'hidden' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if p_action = 'pause' and v_from <> 'active' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if not public.sports_poll_transition_allowed(v_from, v_to) then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  if p_action = 'resume' then
    v_shift := now() - coalesce(p.paused_at, now());
  end if;

  update public.sports_polls set
    status = v_to,
    updated_at = now(),
    end_reason = case when v_to = 'completed' then 'manual_end' else end_reason end,
    closed_at = case when v_to = 'completed' then coalesce(closed_at, now()) else closed_at end,
    closes_at = case
                  when v_to = 'completed' then least(coalesce(closes_at, now()), now())
                  when v_shift is not null and closes_at is not null then closes_at + v_shift
                  else closes_at end,
    opens_at = case when v_shift is not null and opens_at > now() then opens_at + v_shift else opens_at end,
    paused_at = case when v_to = 'paused' then now()
                     when v_from = 'paused' and v_to = 'active' then null
                     else paused_at end,
    hidden_reason = case when v_to = 'hidden' then v_reason else hidden_reason end,
    cancelled_reason = case when v_to = 'cancelled' then v_reason else cancelled_reason end,
    prev_status = case when v_to = 'deletion_requested' then v_from else prev_status end,
    deletion_reason = case when v_to = 'deletion_requested' then v_reason else deletion_reason end,
    deletion_requested_by = case when v_to = 'deletion_requested' then v_uid else deletion_requested_by end,
    deletion_requested_at = case when v_to = 'deletion_requested' then now() else deletion_requested_at end
  where id = p_poll;

  perform public.sports_audit(v_uid, 'poll_' || p_action, 'poll', p_poll::text, v_reason,
                              jsonb_build_object('status', p.status, 'closes_at', p.closes_at),
                              jsonb_build_object('status', v_to, 'end_reason',
                                case when v_to = 'completed' then 'manual_end' end));
  perform public.sports_broadcast(p.fixture_id, 'polls');
  return public.sports_admin_polls(p.fixture_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Silme talebi (sayfa yöneticisi + merkez ekibi) ve merkezi onay/red
-- ---------------------------------------------------------------------------
-- Sayfa yöneticisi kendi sayfasının anketi için silme talebinde bulunur;
-- kalıcı silme yalnızca sports.manage izniyle ve ikinci onayla yapılır.
create or replace function public.sports_admin_poll_delete_request(p_poll uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('sports.polls.manage');
  v_reason text := public.sports_require_reason(p_reason);
  p public.sports_polls;
  v_from text;
begin
  select * into p from public.sports_polls where id = p_poll;
  if p.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if not public.sports_poll_can_manage(p.fixture_id, v_uid) then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;
  v_from := public.sports_poll_normalize_status(p.status);
  if not public.sports_poll_transition_allowed(v_from, 'deletion_requested') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  update public.sports_polls set
    status = 'deletion_requested',
    prev_status = v_from,
    deletion_reason = v_reason,
    deletion_requested_by = v_uid,
    deletion_requested_at = now(),
    updated_at = now()
  where id = p_poll;
  perform public.sports_audit(v_uid, 'poll_delete_requested', 'poll', p_poll::text, v_reason,
                              jsonb_build_object('status', p.status),
                              jsonb_build_object('status', 'deletion_requested'));
  perform public.sports_broadcast(p.fixture_id, 'polls');
  return public.sports_admin_polls(p.fixture_id);
end;
$$;

-- Merkezi onay: p_confirm=true ikinci onay adımıdır (UI'da ayrıca onay istenir).
-- 'reject' talebi geri alır ve anketi prev_status'e döndürür.
create or replace function public.sports_admin_poll_delete_review(
  p_poll uuid, p_decision text, p_reason text, p_confirm boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('sports.manage', true);
  v_reason text := public.sports_require_reason(p_reason);
  p public.sports_polls;
begin
  select * into p from public.sports_polls where id = p_poll;
  if p.id is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p.status <> 'deletion_requested' then
    raise exception 'invalid_state' using errcode = '22023';
  end if;
  if p_decision = 'approve' then
    if not coalesce(p_confirm, false) then
      raise exception 'confirmation_required' using errcode = '22023';
    end if;
    update public.sports_polls set
      status = 'deleted',
      deleted_at = now(),
      deleted_by = v_uid,
      updated_at = now()
    where id = p_poll;
    perform public.sports_audit(v_uid, 'poll_deleted', 'poll', p_poll::text, v_reason,
                                jsonb_build_object('status', 'deletion_requested'),
                                jsonb_build_object('status', 'deleted', 'prev_status', p.prev_status));
  elsif p_decision = 'reject' then
    update public.sports_polls set
      status = public.sports_poll_normalize_status(coalesce(p.prev_status, 'active')),
      prev_status = null,
      deletion_reason = null,
      deletion_requested_by = null,
      deletion_requested_at = null,
      updated_at = now()
    where id = p_poll;
    perform public.sports_audit(v_uid, 'poll_delete_rejected', 'poll', p_poll::text, v_reason,
                                jsonb_build_object('status', 'deletion_requested'),
                                jsonb_build_object('status', p.prev_status));
  else
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  perform public.sports_broadcast(p.fixture_id, 'polls');
  return public.sports_admin_polls(p.fixture_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Sayfa yöneticisi kapsamı (merkez yönetimi atar/kaldırır)
-- ---------------------------------------------------------------------------
create or replace function public.sports_admin_poll_scopes(p_fixture bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('sports.manage');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'user', public.sports_author_json(s.user_id),
             'granted_by', public.sports_author_json(s.granted_by),
             'granted_at', s.granted_at, 'reason', s.reason)
           order by s.granted_at desc)
      from public.sports_poll_scopes s where s.fixture_id = p_fixture
  ), '[]'::jsonb);
end;
$$;

create or replace function public.sports_admin_poll_scope_set(
  p_username text, p_fixture bigint, p_add boolean, p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('sports.manage', true);
  v_reason text := public.sports_require_reason(p_reason);
  v_user uuid;
begin
  if not exists (select 1 from public.sports_fixtures where id = p_fixture) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select id into v_user from public.profiles
   where lower(username) = lower(trim(both '@' from coalesce(p_username, ''))) and account_status = 'active';
  if v_user is null then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  if p_add then
    insert into public.sports_poll_scopes (user_id, fixture_id, granted_by, reason)
    values (v_user, p_fixture, v_uid, v_reason)
    on conflict (user_id, fixture_id) do update set granted_by = excluded.granted_by,
                                                    granted_at = now(), reason = excluded.reason;
  else
    delete from public.sports_poll_scopes where user_id = v_user and fixture_id = p_fixture;
  end if;
  perform public.sports_audit(v_uid, case when p_add then 'poll_scope_granted' else 'poll_scope_revoked' end,
                              'user', v_user::text, v_reason,
                              null, jsonb_build_object('fixture_id', p_fixture));
  return public.sports_admin_poll_scopes(p_fixture);
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Fonksiyon yetkileri
-- ---------------------------------------------------------------------------
revoke all on function public.tz_user_has_permission(uuid, text) from public, anon, authenticated;
revoke all on function public.sports_poll_is_staff(uuid) from public, anon, authenticated;
revoke all on function public.sports_poll_can_manage(bigint, uuid) from public, anon, authenticated;
revoke all on function public.sports_poll_transition_allowed(text, text) from public, anon, authenticated;
revoke all on function public.sports_poll_normalize_status(text) from public, anon, authenticated;
revoke all on function public.sports_polls_sweep() from public, anon, authenticated;

grant execute on function public.sports_polls_sweep() to service_role;
grant execute on function public.sports_admin_poll_delete_request(uuid, text) to authenticated;
grant execute on function public.sports_admin_poll_delete_review(uuid, text, text, boolean) to authenticated;
grant execute on function public.sports_admin_poll_scopes(bigint) to authenticated;
grant execute on function public.sports_admin_poll_scope_set(text, bigint, boolean, text) to authenticated;
