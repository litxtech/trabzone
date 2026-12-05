-- Sorun: pg_cron her çalıştırmada cron.job_run_details'e satır yazar ve tablo
-- hiç temizlenmiyordu. 1,2M satır / 205 MB'a ulaşınca her cron yazımı ~666 ms
-- (maks 111 sn) sürmeye başladı; saniyede birkaç cron çalışan sistemde bu
-- birikim veritabanını sürekli meşgul edip tüm sorguları (admin paneli dahil)
-- yavaşlatıyordu.
--
-- Çözüm: 7 günden eski çalışma kayıtlarını silen günlük bir bakım işi.
-- `job_run_details` yalnızca çalışma günlüğüdür; silinmesi işlerin kendisini
-- etkilemez.

-- NOT: cron.job_run_details'in sahibi sistem rolüdür; üzerine index
-- ekleyemeyiz. Günlük temizlik ~250k satırlık seq-scan ile çalışır (günde bir
-- kez, kabul edilebilir).

create or replace function public.cron_log_prune()
returns void
language plpgsql
security definer
set search_path = 'cron', 'pg_temp'
as $$
begin
  delete from cron.job_run_details
  where start_time < now() - interval '7 days';
end;
$$;

revoke all on function public.cron_log_prune() from public, anon, authenticated;

select cron.unschedule('cron-log-prune')
where exists (select 1 from cron.job where jobname = 'cron-log-prune');

select cron.schedule('cron-log-prune', '20 3 * * *', $$select public.cron_log_prune();$$);
