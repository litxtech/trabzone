-- ---------------------------------------------------------------------------
-- 0266 — Hızlı Telegram dispatch
--
-- 0265'teki anında-kick her bildirim satırında vault decrypt + pg_net insert
-- yapıyordu (~0.4–1sn/çağrı) → kullanıcı transaction'ları yavaşladı.
--
-- Düzeltme:
--  * dispatch token'ı bir kez definer-only tabloya kopyala (çağrı başına
--    KMS decrypt yok)
--  * kick telegram_notify'den çıkar → telegram_outbox üzerinde statement-
--    level AFTER INSERT trigger: transaction başına tek http_post.
--  * Cron (dakika) yedek olarak devam eder.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- Definer-only çalışma zamanı deposu (REST'e kapalı, yalnızca security definer
-- fonksiyonlar okur).
create table if not exists public.telegram_runtime (
  key   text primary key,
  value text not null
);
alter table public.telegram_runtime enable row level security;
revoke all on public.telegram_runtime from public, anon, authenticated;

insert into public.telegram_runtime (key, value)
select 'dispatch_secret', decrypted_secret
  from vault.decrypted_secrets
 where name = 'telegram_worker_secret'
on conflict (key) do update set value = excluded.value;

-- telegram_dispatch_tick: vault yerine runtime tablosu (decrypt yok).
create or replace function public.telegram_dispatch_tick()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_base text;
  v_token text;
  v_request bigint;
begin
  if not exists (select 1 from public.telegram_outbox where status = 'pending') then
    return jsonb_build_object('queued', false, 'reason', 'empty');
  end if;

  select value into v_token from public.telegram_runtime where key = 'dispatch_secret';
  if v_token is null then
    return jsonb_build_object('queued', false, 'reason', 'secret_missing');
  end if;

  v_base := coalesce(
    (select worker_url from public.push_settings where id = 1),
    'https://nzvoufcywppavaioirac.supabase.co'
  );

  select net.http_post(
    url := rtrim(v_base, '/') || '/functions/v1/telegram-dispatch',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-tg-token', v_token),
    body := jsonb_build_object('action', 'tick', 'trigger', 'cron'),
    timeout_milliseconds := 45000
  ) into v_request;

  return jsonb_build_object('queued', true, 'request_id', v_request);
end;
$$;

revoke all on function public.telegram_dispatch_tick() from public, anon, authenticated;
grant execute on function public.telegram_dispatch_tick() to service_role;

-- telegram_notify: kick geri alındı (statement trigger devralıyor).
create or replace function public.telegram_notify(
  p_kind     text,
  p_text     text,
  p_idem_key text default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  if not public.telegram_notify_enabled(p_kind) then
    return null;
  end if;

  insert into public.telegram_outbox (kind, text, idem_key)
  values (p_kind, left(p_text, 3900), p_idem_key)
  on conflict (idem_key) do nothing
  returning id into v_id;

  return v_id;
exception
  when others then
    raise warning 'telegram_notify başarısız (%): %', p_kind, sqlerrm;
    return null;
end;
$$;

revoke all on function public.telegram_notify(text, text, text) from public, anon, authenticated;
grant execute on function public.telegram_notify(text, text, text) to service_role;

-- Statement-level kick: insert başına değil statement başına bir http_post.
-- pg_net isteği transaction'la kuyruğa girer, commit sonrası ~1sn içinde
-- dispatch çalışır → bildirim yine anında gelir ama tx maliyeti minimal.
create or replace function public.tg_telegram_outbox_kick()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  perform public.telegram_dispatch_tick();
  return null;
exception
  when others then
    raise warning 'tg_telegram_outbox_kick: %', sqlerrm;
    return null;
end;
$$;

drop trigger if exists tg_telegram_outbox_kick on public.telegram_outbox;
create trigger tg_telegram_outbox_kick
  after insert on public.telegram_outbox
  for each statement execute function public.tg_telegram_outbox_kick();
