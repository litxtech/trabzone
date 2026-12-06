-- ---------------------------------------------------------------------------
-- 0409 — Kullanıcı anketleri: herkes kendi anketini oluşturur/yönetir
--
-- 0315'teki sistem yalnızca admin.manage yetkililerine açıktı. Bu migration:
--   - poll_create: tüm girişli kullanıcılara açılır (spam sınırlarıyla)
--   - poll_update: sahip/admin soru, seçenek ve ayarları düzenler
--   - poll_admin_action: anket sahibi de pause/resume/close/cancel/delete yapar
--   - polls_mine_list: "Anketlerim" listesi
--   - poll_get: tekil anket (detay/paylaşım ekranı)
--   - poll_voters: sahip/admin için oy verenlerin listesi (istatistik)
--   - poll_json: created_by + is_mine döner; sahip sonuçları her zaman görür
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- poll_json v3: created_by + is_mine; sahibi de admin gibi sonuçları görür.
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
    public.has_permission('admin.manage')
    or p.created_by = p_me
    or p.results_visibility = 'always'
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
    'created_by', p.created_by,
    'created_by_name', (
      select coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username)
        from public.profiles pr where pr.id = p.created_by
    ),
    'created_by_username', (
      select pr.username::text from public.profiles pr where pr.id = p.created_by
    ),
    'created_at', p.created_at,
    'closed_at', p.closed_at,
    'end_reason', p.end_reason,
    'my_vote', v_my_vote,
    'is_mine', p.created_by = p_me,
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
-- poll_create: artık tüm girişli kullanıcılar anket oluşturabilir.
-- Spam sınırları (adminler hariç):
--   - Aynı anda en çok 5 açık anket (draft/active/paused)
--   - Günde en çok 10 yeni anket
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
  v_uid uuid := public.tz_require_uid();
  v_admin boolean := public.has_permission('admin.manage');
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

  if not v_admin then
    if (select count(*) from public.polls
         where created_by = v_uid
           and status in ('draft', 'active', 'paused')) >= 5 then
      raise exception 'poll_limit_reached' using errcode = 'P0001';
    end if;
    if (select count(*) from public.polls
         where created_by = v_uid
           and created_at > now() - interval '1 day') >= 10 then
      raise exception 'poll_rate_limited' using errcode = 'P0001';
    end if;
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

  if v_admin then
    perform public.tz_admin_audit(
      'poll.created', 'Anket oluşturuldu', 'poll', v_poll_id::text,
      jsonb_build_object('question', left(v_question, 200))
    );
  end if;

  return public.poll_json(v_poll_id, v_uid);
end;
$$;

revoke all on function public.poll_create(text, text[], timestamptz, timestamptz, boolean, text, text)
  from public, anon;
grant execute on function public.poll_create(text, text[], timestamptz, timestamptz, boolean, text, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- poll_update: sahip (veya admin) anketi düzenler.
--   - Soru ve ayarlar: draft/active/paused iken değiştirilebilir.
--   - Seçenekler: yalnızca hiç oy yokken değiştirilebilir (oy bütünlüğü).
--   - p_options null ise seçenekler aynen kalır.
-- ---------------------------------------------------------------------------
create or replace function public.poll_update(
  p_poll                uuid,
  p_question            text,
  p_options             text[] default null,
  p_opens_at            timestamptz default null,
  p_closes_at           timestamptz default null,
  p_allow_change        boolean default false,
  p_results_visibility  text default 'after_vote'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_admin boolean := public.has_permission('admin.manage');
  p public.polls;
  v_question text;
  v_opt text;
  v_count integer := 0;
  v_pos integer := 0;
begin
  select * into p from public.polls where id = p_poll for update;
  if p.id is null then
    raise exception 'poll_not_found' using errcode = 'P0002';
  end if;

  if p.created_by <> v_uid and not v_admin then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p.status not in ('draft', 'active', 'paused') then
    raise exception 'poll_not_editable' using errcode = 'P0001';
  end if;

  v_question := btrim(coalesce(p_question, ''));
  if char_length(v_question) < 3 or char_length(v_question) > 300 then
    raise exception 'invalid_question' using errcode = '22023';
  end if;

  if p_results_visibility not in ('always', 'after_vote', 'after_close') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if p_opens_at is not null and p_closes_at is not null and p_closes_at <= p_opens_at then
    raise exception 'invalid_window' using errcode = '22023';
  end if;

  -- Oy verildikten sonra seçenek kümesi değişmez; etiket güncellemeleri de
  -- sonuçları çarpıtacağı için yalnızca sıfır oylu anketlerde izin verilir.
  if p_options is not null then
    if p.total_votes > 0 then
      raise exception 'options_locked' using errcode = 'P0001';
    end if;
    if coalesce(array_length(p_options, 1), 0) < 2 then
      raise exception 'invalid_options' using errcode = '22023';
    end if;
    delete from public.poll_options where poll_id = p.id;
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
      values (p.id, v_opt, v_pos);
    end loop;
  end if;

  update public.polls
     set question = v_question,
         opens_at = p_opens_at,
         closes_at = p_closes_at,
         allow_change = coalesce(p_allow_change, false),
         results_visibility = p_results_visibility,
         updated_at = now()
   where id = p.id;

  if v_admin then
    perform public.tz_admin_audit(
      'poll.updated', 'Anket düzenlendi', 'poll', p.id::text,
      jsonb_build_object('question', left(v_question, 200))
    );
  end if;

  return public.poll_json(p.id, v_uid);
end;
$$;

revoke all on function public.poll_update(uuid, text, text[], timestamptz, timestamptz, boolean, text)
  from public, anon;
grant execute on function public.poll_update(uuid, text, text[], timestamptz, timestamptz, boolean, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- poll_get: tekil anket (detay + paylaşım bağlantısı hedefi).
-- ---------------------------------------------------------------------------
create or replace function public.poll_get(p_poll uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return null;
  end if;
  return public.poll_json(p_poll, v_uid);
end;
$$;

revoke all on function public.poll_get(uuid) from public, anon;
grant execute on function public.poll_get(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- polls_mine_list: çağıranın kendi anketleri (tüm durumlar).
-- ---------------------------------------------------------------------------
create or replace function public.polls_mine_list(p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
begin
  return coalesce((
    select jsonb_agg(public.poll_json(p.id, v_uid) order by p.created_at desc)
    from (
      select * from public.polls
      where created_by = v_uid
      order by created_at desc
      limit v_limit
    ) p
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.polls_mine_list(integer) from public, anon;
grant execute on function public.polls_mine_list(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- poll_voters: sahip/admin için oy verenlerin listesi.
-- Kimlerin, hangi seçeneğe, ne zaman oy verdiğini döner (istatistik ekranı).
-- ---------------------------------------------------------------------------
create or replace function public.poll_voters(p_poll uuid, p_limit integer default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  p public.polls;
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
begin
  select * into p from public.polls where id = p_poll;
  if p.id is null then
    raise exception 'poll_not_found' using errcode = 'P0002';
  end if;
  if p.created_by <> v_uid and not public.has_permission('admin.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'poll_id', p.id,
    'total_votes', p.total_votes,
    'voters', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', t.user_id,
        'username', t.username,
        'display_name', t.display_name,
        'avatar_path', t.avatar_path,
        'is_verified', t.is_verified,
        'option_id', t.option_id,
        'option_label', t.option_label,
        'voted_at', t.created_at
      ) order by t.created_at desc)
      from (
        select v.user_id, v.option_id, v.created_at,
               o.label as option_label,
               pr.username::text as username,
               coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username::text) as display_name,
               pr.avatar_path,
               pr.is_verified
          from public.poll_votes v
          join public.poll_options o on o.id = v.option_id
          join public.profiles pr on pr.id = v.user_id
         where v.poll_id = p.id
         order by v.created_at desc
         limit v_limit
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.poll_voters(uuid, integer) from public, anon;
grant execute on function public.poll_voters(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- poll_admin_action: sahip de kendi anketini yönetebilir.
--   - Sahip her durumda silebilir; diğer geçişler aynı kurallarla çalışır.
--   - Audit yalnızca adminler için yazılır.
-- ---------------------------------------------------------------------------
create or replace function public.poll_admin_action(p_poll uuid, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_admin boolean := public.has_permission('admin.manage');
  p public.polls;
  v_allowed text[];
begin
  select * into p from public.polls where id = p_poll for update;
  if p.id is null then
    raise exception 'poll_not_found' using errcode = 'P0002';
  end if;

  if p.created_by <> v_uid and not v_admin then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  v_allowed := case p_action
    when 'activate' then array['draft', 'paused']::text[]
    when 'pause'   then array['active']::text[]
    when 'resume'  then array['paused']::text[]
    when 'close'   then array['active', 'paused', 'draft']::text[]
    when 'cancel'  then array['active', 'paused', 'draft']::text[]
    -- Sahip kendi anketini her durumda silebilir; admin yalnızca kapanmışı.
    when 'delete'  then case when p.created_by = v_uid
                        then array['draft', 'active', 'paused', 'closed', 'cancelled']::text[]
                        else array['draft', 'closed', 'cancelled']::text[]
                      end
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
    if v_admin then
      perform public.tz_admin_audit(
        'poll.deleted', 'Anket silindi', 'poll', p.id::text,
        jsonb_build_object('question', left(p.question, 200), 'status', p.status)
      );
    end if;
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

  if v_admin then
    perform public.tz_admin_audit(
      'poll.' || p_action, 'Anket ' || p_action || ' yapıldı', 'poll', p.id::text,
      jsonb_build_object('question', left(p.question, 200), 'from', p.status)
    );
  end if;

  return public.poll_json(p.id, v_uid);
end;
$$;

revoke all on function public.poll_admin_action(uuid, text) from public, anon;
grant execute on function public.poll_admin_action(uuid, text) to authenticated;
