-- ---------------------------------------------------------------------------
-- 0267 — Otel/konaklama yönetim sistemi tamamen kaldırılıyor
--
-- * acc_* tabloları (34), acc_* fonksiyonları (~149), ilgili tetikleyiciler
-- * accommodation-documents storage bucket + policy'leri
-- * telegram fonksiyonlarındaki acc_complaints referansları
-- NOT: account_deletion_* / account_freezes konaklama DEĞİLDİR — dokunulmaz.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- acc_complaints trigger fonksiyonu (0263)
drop function if exists public.tg_acc_complaint_notify() cascade;

-- telegram_stats_today: acc_complaints terimi çıkarıldı
create or replace function public.telegram_stats_today()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Europe/Istanbul')::date;
  v_visits int;
  v_views int;
  v_signups int;
  v_support int;
  v_complaints int;
  v_contacts int;
  v_errors int;
  v_pending int;
begin
  select count(*), coalesce(sum(page_count), 0) into v_visits, v_views
    from public.site_visits v
   where (v.first_seen_at at time zone 'Europe/Istanbul')::date = v_day;
  select count(*) into v_signups from public.profiles p
   where p.is_demo = false and p.account_status <> 'deleted'
     and (p.created_at at time zone 'Europe/Istanbul')::date = v_day;
  select count(*) into v_support from public.support_tickets t
   where (t.created_at at time zone 'Europe/Istanbul')::date = v_day;
  select (select count(*) from public.user_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
       + (select count(*) from public.content_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
    into v_complaints;
  select count(*) into v_contacts from public.contact_submissions c
   where (c.created_at at time zone 'Europe/Istanbul')::date = v_day;
  select coalesce(sum(count), 0) into v_errors from public.client_errors e
   where (e.last_at at time zone 'Europe/Istanbul')::date = v_day;
  select count(*) into v_pending from public.telegram_outbox o where o.status = 'pending';

  return jsonb_build_object(
    'date', v_day, 'visits', v_visits, 'page_views', v_views, 'signups', v_signups,
    'support', v_support, 'complaints', v_complaints, 'contacts', v_contacts,
    'errors', v_errors, 'pending_outbox', v_pending
  );
end;
$$;

-- telegram_daily_report: acc_complaints terimi çıkarıldı
create or replace function public.telegram_daily_report(p_date date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now_local timestamp := now() at time zone 'Europe/Istanbul';
  v_day date := coalesce(p_date, v_now_local::date);
  v_visits int;
  v_views int;
  v_signups int;
  v_support int;
  v_complaints int;
  v_errors int;
  v_pages text;
  v_countries text;
  v_refs text;
  v_body text;
  v_sent bigint;
begin
  select count(*), coalesce(sum(page_count), 0) into v_visits, v_views
    from public.site_visits
   where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day;

  select count(*) into v_signups from public.profiles p
   where p.is_demo = false and p.account_status <> 'deleted'
     and (p.created_at at time zone 'Europe/Istanbul')::date = v_day;

  select count(*) into v_support from public.support_tickets t
   where (t.created_at at time zone 'Europe/Istanbul')::date = v_day;

  select (select count(*) from public.user_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
       + (select count(*) from public.content_reports r
            where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
    into v_complaints;

  select coalesce(sum(count), 0) into v_errors from public.client_errors e
   where (e.last_at at time zone 'Europe/Istanbul')::date = v_day;

  select string_agg(x.path, ' · ') into v_pages from (
    select first_path as path, count(*) c
      from public.site_visits
     where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day
     group by first_path order by c desc limit 5
  ) x;

  select string_agg(x.country, ' · ') into v_countries from (
    select coalesce(country, '-') as country, count(*) c
      from public.site_visits
     where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day
     group by country order by c desc limit 5
  ) x;

  select string_agg(x.ref, ' · ') into v_refs from (
    select coalesce(nullif(split_part(referrer, '/', 3), ''), 'doğrudan') as ref, count(*) c
      from public.site_visits
     where (first_seen_at at time zone 'Europe/Istanbul')::date = v_day
     group by 1 order by c desc limit 5
  ) x;

  v_body := '📊 TRABZONE GÜNLÜK RAPOR — ' || to_char(v_day, 'DD.MM.YYYY') || E'\n\n'
    || 'Toplam ziyaret: ' || v_views || ' sayfa görüntüleme' || E'\n'
    || 'Tekil ziyaretçi: ' || v_visits || ' oturum' || E'\n'
    || 'Yeni üyeler: ' || v_signups || E'\n'
    || 'En çok ziyaret edilen sayfalar: ' || coalesce(v_pages, '-') || E'\n'
    || 'Ülkeler: ' || coalesce(v_countries, '-') || E'\n'
    || 'Trafik kaynakları: ' || coalesce(v_refs, '-') || E'\n'
    || 'Destek talepleri: ' || v_support || E'\n'
    || 'Şikayetler: ' || v_complaints || E'\n'
    || 'Sistem hataları: ' || v_errors;

  v_sent := public.telegram_notify('daily_report', v_body, 'daily:' || v_day::text);
  return jsonb_build_object('ok', v_sent is not null, 'date', v_day);
end;
$$;

-- telegram_complaints_summary: acc_complaints terimi çıkarıldı
create or replace function public.telegram_complaints_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Europe/Istanbul')::date;
  v_open int;
  v_today int;
  v_recent jsonb;
begin
  select count(*) into v_open from public.user_reports
   where coalesce(status_code, status) not in ('resolved', 'closed', 'rejected');
  select (
    (select count(*) from public.user_reports r
      where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
  + (select count(*) from public.content_reports r
      where (r.created_at at time zone 'Europe/Istanbul')::date = v_day)
  ) into v_today;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_recent from (
    select report_no, reason_category, coalesce(status_code, status) as st,
           to_char(created_at at time zone 'Europe/Istanbul', 'DD.MM HH24:MI') as at
      from public.user_reports order by created_at desc limit 5
  ) x;
  return jsonb_build_object('open', v_open, 'today', v_today, 'recent', v_recent);
end;
$$;

-- acc_* fonksiyonları (tamamı)
do $$
declare
  r record;
begin
  for r in
    select p.proname as name, pg_catalog.oidvectortypes(p.proargtypes) as args
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname ~ '^acc_'
  loop
    execute format('drop function if exists public.%I(%s) cascade', r.name, r.args);
  end loop;
end $$;

-- acc_* tabloları (CASCADE: tetikleyici, FK, index hepsi düşer)
drop table if exists
  public.acc_activity,
  public.acc_campaigns,
  public.acc_cash_accounts,
  public.acc_cash_transactions,
  public.acc_commission_ledger,
  public.acc_complaint_events,
  public.acc_complaint_messages,
  public.acc_complaints,
  public.acc_documents,
  public.acc_folio_items,
  public.acc_guests,
  public.acc_housekeeping_tasks,
  public.acc_liteapi_bookings,
  public.acc_liteapi_rate_cache,
  public.acc_liteapi_sync_errors,
  public.acc_liteapi_sync_runs,
  public.acc_messages,
  public.acc_payment_events,
  public.acc_payments,
  public.acc_policy_acceptances,
  public.acc_properties,
  public.acc_property_claims,
  public.acc_property_documents,
  public.acc_property_media,
  public.acc_property_staff,
  public.acc_provider_settings,
  public.acc_rate_calendar,
  public.acc_rate_plans,
  public.acc_reservation_status_history,
  public.acc_reservations,
  public.acc_reviews,
  public.acc_room_blocks,
  public.acc_room_types,
  public.acc_rooms
cascade;

-- accommodation-documents storage bucket + policy + nesne kayıtları
drop policy if exists acc_documents_select on storage.objects;
drop policy if exists acc_documents_update on storage.objects;
drop policy if exists acc_documents_delete on storage.objects;
drop policy if exists acc_documents_insert on storage.objects;

-- Bucket + nesneler Storage API ile silinir (doğrudan tablo delete'i yasak).
