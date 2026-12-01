-- ---------------------------------------------------------------------------
-- 0315 — Genel anket sistemi (maçtan bağımsız)
--
-- Yetkili hesaplar (admin.manage) anket oluşturur/yönetir; tüm kullanıcılar
-- feed'deki anket kartından oy verir. Maç anketlerinden (sports_poll_*)
-- tamamen bağımsızdır.
--
-- Durumlar: draft → active ⇄ paused → closed | cancelled
--   - opens_at gelecekteysestate 'scheduled', closes_at geçmişse 'closed'
--   - results_visibility: always | after_vote | after_close
--   - allow_change=true ise oy değiştirilebilir
-- ---------------------------------------------------------------------------

create table if not exists public.polls (
  id                  uuid primary key default gen_random_uuid(),
  question            text not null,
  status              text not null default 'draft'
    check (status in ('draft', 'active', 'paused', 'closed', 'cancelled')),
  opens_at            timestamptz,
  closes_at           timestamptz,
  allow_change        boolean not null default false,
  results_visibility  text not null default 'after_vote'
    check (results_visibility in ('always', 'after_vote', 'after_close')),
  total_votes         integer not null default 0,
  created_by          uuid not null references public.profiles (id) on delete cascade,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  closed_at           timestamptz,
  end_reason          text,
  constraint polls_question_length check (char_length(question) between 3 and 300)
);

create table if not exists public.poll_options (
  id       uuid primary key default gen_random_uuid(),
  poll_id  uuid not null references public.polls (id) on delete cascade,
  label    text not null,
  position integer not null,
  votes    integer not null default 0,
  unique (poll_id, position),
  constraint poll_options_label_length check (char_length(label) between 1 and 120)
);

create table if not exists public.poll_votes (
  poll_id    uuid not null references public.polls (id) on delete cascade,
  option_id  uuid not null references public.poll_options (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

create index if not exists polls_status_idx on public.polls (status, created_at desc);
create index if not exists poll_options_poll_idx on public.poll_options (poll_id, position);
create index if not exists poll_votes_option_idx on public.poll_votes (option_id);

alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;

-- Doğrudan tablo erişimi yok: tüm okuma/yazma security definer RPC'lerden.
revoke all on public.polls, public.poll_options, public.poll_votes
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Ortak JSON üretimi: anket + seçenekler + çağıranın oyu + görünür sonuçlar
-- ---------------------------------------------------------------------------
create or replace function public.poll_json(p_poll_id uuid, p_me uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p public.polls;
  v_state text;
  v_my_vote uuid;
  v_results_visible boolean;
begin
  select * into p from public.polls where id = p_poll_id;
  if p.id is null then
    return null;
  end if;

  v_state := case
    when p.status = 'cancelled' then 'cancelled'
    when p.status = 'closed' then 'closed'
    when p.status = 'paused' then 'paused'
    when p.status = 'draft' then 'draft'
    when p.opens_at is not null and p.opens_at > now() then 'scheduled'
    when p.closes_at is not null and p.closes_at <= now() then 'closed'
    else 'active'
  end;

  select v.option_id into v_my_vote
    from public.poll_votes v
   where v.poll_id = p.id and v.user_id = p_me;

  v_results_visible :=
    p.results_visibility = 'always'
    or (p.results_visibility = 'after_vote' and v_my_vote is not null)
    or (p.results_visibility = 'after_close' and v_state in ('closed', 'cancelled'));

  return jsonb_build_object(
    'id', p.id,
    'question', p.question,
    'status', p.status,
    'state', v_state,
    'opens_at', p.opens_at,
    'closes_at', p.closes_at,
    'allow_change', p.allow_change,
    'results_visibility', p.results_visibility,
    'total_votes', p.total_votes,
    'created_by_name', (
      select coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username)
        from public.profiles pr where pr.id = p.created_by
    ),
    'created_at', p.created_at,
    'closed_at', p.closed_at,
    'end_reason', p.end_reason,
    'my_vote', v_my_vote,
    'results_visible', v_results_visible,
    'options', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id,
        'label', o.label,
        'position', o.position,
        'votes', case when v_results_visible then o.votes else null end,
        'pct', case
          when v_results_visible and p.total_votes > 0
          then round(o.votes::numeric / p.total_votes * 100)
          else null
        end,
        'mine', o.id = v_my_vote
      ) order by o.position)
      from public.poll_options o
      where o.poll_id = p.id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.poll_json(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Kullanıcı tarafı: aktif anketler (feed kartı)
-- ---------------------------------------------------------------------------
create or replace function public.polls_list_active(p_limit integer default 10)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 50);
begin
  if v_uid is null then
    return '[]'::jsonb;
  end if;

  return coalesce((
    select jsonb_agg(public.poll_json(p.id, v_uid) order by p.created_at desc)
    from (
      select * from public.polls
      where status = 'active'
        and (opens_at is null or opens_at <= now())
        and (closes_at is null or closes_at > now())
      order by created_at desc
      limit v_limit
    ) p
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.polls_list_active(integer) from public, anon;
grant execute on function public.polls_list_active(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Oy verme: tek oy/kullanıcı; allow_change=true ise değiştirilebilir.
-- Oy sayıları poll_options.votes + polls.total_votes ile tutarlı tutulur.
-- ---------------------------------------------------------------------------
create or replace function public.poll_vote(p_poll uuid, p_option uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  p public.polls;
  v_existing uuid;
  v_option_poll uuid;
begin
  select * into p from public.polls where id = p_poll for update;
  if p.id is null then
    raise exception 'poll_not_found' using errcode = 'P0002';
  end if;

  -- Yalnızca şu an aktif penceredeki anketlere oy verilir.
  if p.status <> 'active'
     or (p.opens_at is not null and p.opens_at > now())
     or (p.closes_at is not null and p.closes_at <= now()) then
    raise exception 'poll_not_active' using errcode = 'P0001';
  end if;

  select poll_id into v_option_poll from public.poll_options where id = p_option;
  if v_option_poll is null or v_option_poll <> p.id then
    raise exception 'invalid_option' using errcode = '22023';
  end if;

  select option_id into v_existing
    from public.poll_votes
   where poll_id = p.id and user_id = v_uid;

  if v_existing is not null then
    if v_existing = p_option then
      return public.poll_json(p.id, v_uid); -- aynı oy: idempotent
    end if;
    if not p.allow_change then
      raise exception 'vote_locked' using errcode = 'P0001';
    end if;
    update public.poll_options set votes = greatest(votes - 1, 0) where id = v_existing;
    update public.poll_options set votes = votes + 1 where id = p_option;
    update public.poll_votes set option_id = p_option, created_at = now()
     where poll_id = p.id and user_id = v_uid;
    return public.poll_json(p.id, v_uid);
  end if;

  insert into public.poll_votes (poll_id, option_id, user_id)
  values (p.id, p_option, v_uid);
  update public.poll_options set votes = votes + 1 where id = p_option;
  update public.polls set total_votes = total_votes + 1, updated_at = now() where id = p.id;

  return public.poll_json(p.id, v_uid);
end;
$$;

revoke all on function public.poll_vote(uuid, uuid) from public, anon;
grant execute on function public.poll_vote(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Yetki kontrolü (istemci tarafı menü görünürlüğü için)
-- ---------------------------------------------------------------------------
create or replace function public.polls_can_manage()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.has_permission('admin.manage');
$$;

revoke all on function public.polls_can_manage() from public, anon;
grant execute on function public.polls_can_manage() to authenticated;

-- ---------------------------------------------------------------------------
-- Yönetim tarafı
-- ---------------------------------------------------------------------------
create or replace function public.poll_create(
  p_question        text,
  p_options         text[],
  p_opens_at        timestamptz default null,
  p_closes_at       timestamptz default null,
  p_allow_change    boolean default false,
  p_results_visibility text default 'after_vote',
  p_status          text default 'active'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('admin.manage');
  v_question text := btrim(coalesce(p_question, ''));
  v_poll_id uuid;
  v_opt text;
  v_count integer := 0;
  v_pos integer := 0;
begin
  if char_length(v_question) < 3 or char_length(v_question) > 300 then
    raise exception 'invalid_question' using errcode = '22023';
  end if;

  if p_options is null or coalesce(array_length(p_options, 1), 0) < 2 then
    raise exception 'invalid_options' using errcode = '22023';
  end if;

  if p_status not in ('draft', 'active') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  if p_results_visibility not in ('always', 'after_vote', 'after_close') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if p_opens_at is not null and p_closes_at is not null and p_closes_at <= p_opens_at then
    raise exception 'invalid_window' using errcode = '22023';
  end if;

  insert into public.polls (
    question, status, opens_at, closes_at, allow_change,
    results_visibility, created_by
  )
  values (
    v_question, p_status, p_opens_at, p_closes_at,
    coalesce(p_allow_change, false), p_results_visibility, v_uid
  )
  returning id into v_poll_id;

  foreach v_opt in array p_options loop
    v_opt := btrim(coalesce(v_opt, ''));
    if char_length(v_opt) < 1 or char_length(v_opt) > 120 then
      raise exception 'invalid_option_label' using errcode = '22023';
    end if;
    v_pos := v_pos + 1;
    v_count := v_count + 1;
    if v_count > 6 then
      raise exception 'too_many_options' using errcode = '22023';
    end if;
    insert into public.poll_options (poll_id, label, position)
    values (v_poll_id, v_opt, v_pos);
  end loop;

  perform public.tz_admin_audit(
    'poll.created', 'Anket oluşturuldu', 'poll', v_poll_id::text,
    jsonb_build_object('question', left(v_question, 200))
  );

  return public.poll_json(v_poll_id, v_uid);
end;
$$;

revoke all on function public.poll_create(text, text[], timestamptz, timestamptz, boolean, text, text)
  from public, anon;
grant execute on function public.poll_create(text, text[], timestamptz, timestamptz, boolean, text, text)
  to authenticated;

-- Tüm anketler (yönetim listesi): durum + seçenekler + oy sayıları.
create or replace function public.polls_admin_list(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('admin.manage');
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  return coalesce((
    select jsonb_agg(public.poll_json(p.id, v_uid) order by p.created_at desc)
    from (
      select * from public.polls
      order by created_at desc
      limit v_limit
    ) p
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.polls_admin_list(integer) from public, anon;
grant execute on function public.polls_admin_list(integer) to authenticated;

-- Yönetim aksiyonları: activate | pause | resume | close | cancel | delete
create or replace function public.poll_admin_action(p_poll uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('admin.manage');
  p public.polls;
  v_allowed text[];
begin
  select * into p from public.polls where id = p_poll for update;
  if p.id is null then
    raise exception 'poll_not_found' using errcode = 'P0002';
  end if;

  v_allowed := case p_action
    when 'activate' then array['draft', 'paused']::text[]
    when 'pause'   then array['active']::text[]
    when 'resume'  then array['paused']::text[]
    when 'close'   then array['active', 'paused', 'draft']::text[]
    when 'cancel'  then array['active', 'paused', 'draft']::text[]
    when 'delete'  then array['draft', 'closed', 'cancelled']::text[]
    else null
  end;

  if v_allowed is null then
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  if not (p.status = any (v_allowed)) then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;

  if p_action = 'delete' then
    delete from public.polls where id = p.id;
    perform public.tz_admin_audit(
      'poll.deleted', 'Anket silindi', 'poll', p.id::text,
      jsonb_build_object('question', left(p.question, 200), 'status', p.status)
    );
    return jsonb_build_object('id', p.id, 'deleted', true);
  end if;

  update public.polls
     set status = case p_action
           when 'activate' then 'active'
           when 'pause' then 'paused'
           when 'resume' then 'active'
           when 'close' then 'closed'
           when 'cancel' then 'cancelled'
         end,
         closed_at = case when p_action in ('close', 'cancel') then now() else closed_at end,
         end_reason = case when p_action in ('close', 'cancel') then p_action else end_reason end,
         updated_at = now()
   where id = p.id;

  perform public.tz_admin_audit(
    'poll.' || p_action, 'Anket ' || p_action || ' yapıldı', 'poll', p.id::text,
    jsonb_build_object('question', left(p.question, 200), 'from', p.status)
  );

  return public.poll_json(p.id, v_uid);
end;
$$;

revoke all on function public.poll_admin_action(uuid, text) from public, anon;
grant execute on function public.poll_admin_action(uuid, text) to authenticated;
