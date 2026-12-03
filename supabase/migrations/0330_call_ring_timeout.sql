set search_path = public;

create or replace function public.tz_sweep_stale_calls()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.call_sessions c
     set status = 'missed', ended_at = coalesce(c.ended_at, now())
   where c.status = 'ringing'
     and c.created_at < now() - interval '30 seconds';

  update public.call_sessions c
     set status = 'ended', ended_at = coalesce(c.ended_at, now())
   where c.status = 'accepted'
     and (
       c.caller_heartbeat_at is null
       or c.caller_heartbeat_at < now() - interval '30 seconds'
       or c.callee_heartbeat_at is null
       or c.callee_heartbeat_at < now() - interval '30 seconds'
     );
end;
$$;

revoke all on function public.tz_sweep_stale_calls() from public, anon, authenticated;
