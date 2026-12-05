-- 0378: log tabloları için 3 günlük retention
--
-- cron.job_run_details her cron çalışmasına satır ekliyor (dakikalık işlerle
-- ~36 bin/gün); 7 günlük retention bile 251 bin satır / 38 MB biriktiriyordu.
-- earthquake_sync_logs ise hiç budanmıyordu. Mevcut günlük `cron-log-prune`
-- işi (03:20) her iki tabloyu da 3 güne indirir; yalnızca geçmiş çalışma
-- kayıtları silinir, işlerin kendisi ve son durumları etkilenmez.

create or replace function public.cron_log_prune()
returns void
language plpgsql
security definer
set search_path = public, cron, pg_temp
as $$
begin
  delete from cron.job_run_details
   where start_time < now() - interval '3 days';

  delete from public.earthquake_sync_logs
   where started_at < now() - interval '3 days';

  delete from public.sports_sync_logs
   where created_at < now() - interval '3 days';
end;
$$;
