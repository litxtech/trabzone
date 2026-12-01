-- ---------------------------------------------------------------------------
-- 0316 — poll_json: admin.manage yetkisi olanlar sonuçları her zaman görür.
-- Yönetim ekranında oy dağılımı görünür olsun diye results_visible hesabına
-- admin bypass eklenir.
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
