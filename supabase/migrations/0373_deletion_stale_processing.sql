-- 0373: yarım kalan 'processing' talepleri de işlensin
-- Bir silme denemesi transaction hatasıyla yarıda kalırsa talep 'processing'
-- durumunda takılırdı; 15 dk'dan eski processing satırları artık tekrar denenir.

create or replace function public.account_deletion_process_due(p_limit integer default 5)
returns integer
language plpgsql
security definer
set search_path = public, auth, extensions, pg_temp
as $$
declare
  r      record;
  v_done integer := 0;
begin
  for r in
    select id
      from public.account_deletion_requests
     where (
             status in ('received', 'retry_scheduled')
             and next_attempt_at <= now()
           )
        or (
             status = 'processing'
             and updated_at < now() - interval '15 minutes'
           )
       and attempt_count < max_attempts
     order by next_attempt_at asc nulls last
     limit greatest(p_limit, 1)
     for update skip locked
  loop
    begin
      perform public.admin_deletion_request_execute(
        r.id,
        jsonb_build_object('via', 'cron_worker')
      );
    exception when others then
      update public.account_deletion_requests
         set attempt_count = attempt_count + 1,
             status = case
                        when attempt_count + 1 >= max_attempts then 'failed'
                        else 'retry_scheduled'
                      end,
             next_attempt_at = now() + make_interval(mins => 15 * least(attempt_count + 1, 8)),
             last_error_code = 'worker_error',
             last_error_detail = left(sqlerrm, 500),
             updated_at = now()
       where id = r.id
         and status <> 'completed';
    end;
    v_done := v_done + 1;
  end loop;
  return v_done;
end;
$$;
