-- ---------------------------------------------------------------------------
-- 0265 — Anında Telegram dispatch + ziyaretçi heartbeat
--
-- * telegram_notify artık satır ekledikten sonra telegram_dispatch_tick'i
--   çağırır → pg_net kuyruk satırı commit'te görünür olur, dispatch edge
--   function ~1 saniyede çalışır. Dakikalık cron yedek olarak kalır.
-- * visit_track'e p_heartbeat eklendi: bildirim üretmeden last_seen_at
--   günceller → tarayıcı çökmesi/kapanmasında bile oturum süresi doğru.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

create or replace function public.telegram_notify(
  p_kind     text,
  p_text     text,
  p_idem_key text default null
)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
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

  if v_id is not null then
    -- Anında dispatch: pg_net isteği bu transaction'la birlikte kuyruğa
    -- girer; commit sonrası ~1sn içinde edge function çalışır.
    begin
      perform public.telegram_dispatch_tick();
    exception
      when others then
        null; -- kick başarısızsa dakikalık cron devralır
    end;
  end if;

  return v_id;
exception
  when others then
    raise warning 'telegram_notify başarısız (%): %', p_kind, sqlerrm;
    return null;
end;
$$;

revoke all on function public.telegram_notify(text, text, text) from public, anon, authenticated;
grant execute on function public.telegram_notify(text, text, text) to service_role;

-- visit_track: heartbeat parametresi ekli yeni imza.
drop function if exists public.visit_track(text, text, text, jsonb, text, text, text, text, text, text, text, boolean);

create or replace function public.visit_track(
  p_session_id text,
  p_path       text,
  p_referrer   text default null,
  p_utm        jsonb default '{}'::jsonb,
  p_device     text default null,
  p_os         text default null,
  p_browser    text default null,
  p_country    text default null,
  p_city       text default null,
  p_ip_hash    text default null,
  p_visitor_id text default null,
  p_ended      boolean default false,
  p_heartbeat  boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session text := left(public.tz_tr(p_session_id), 80);
  v_path    text := left(public.tz_tr(p_path), 300);
  v_visitor text := left(public.tz_tr(p_visitor_id), 80);
  v_existing public.site_visits%rowtype;
  v_paths   jsonb;
  v_new_page boolean := false;
  v_utm_src text;
  v_duration integer;
  v_visit_no integer;
  v_returning boolean := false;
  v_label text;
begin
  if v_session = '' or char_length(v_session) < 16 or v_path = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad_input');
  end if;

  select * into v_existing from public.site_visits where session_id = v_session;

  -- Oturum kapanışı: süre hesapla + ayrılış bildirimi.
  if p_ended and found then
    v_duration := greatest(0, extract(epoch from (now() - v_existing.first_seen_at))::integer);
    update public.site_visits
       set ended = true, duration_seconds = v_duration, last_seen_at = now()
     where id = v_existing.id;

    perform public.telegram_notify(
      'visitor',
      '👋 ZİYARETÇİ AYRILDI' || E'\n\n'
        || '⏱ Süre: ' || v_duration || ' saniye' || E'\n'
        || '📄 Gezilen sayfa: ' || jsonb_array_length(coalesce(v_existing.paths, '[]'::jsonb)) || E'\n'
        || '📍 Konum: ' || coalesce(v_existing.city, '-') || ' / ' || coalesce(v_existing.country, '-') || E'\n'
        || '📱 Cihaz: ' || coalesce(v_existing.device, '-') || ' · ' || coalesce(v_existing.browser, '-') || E'\n'
        || '🆔 Oturum: ' || v_existing.session_id,
      'visit-end:' || v_existing.session_id
    );

    return jsonb_build_object('ok', true, 'ended', true, 'duration', v_duration);
  end if;

  if found then
    -- Sessiz canlılık sinyali: yalnızca last_seen güncelle.
    if p_heartbeat then
      update public.site_visits set last_seen_at = now() where id = v_existing.id;
      return jsonb_build_object('ok', true, 'heartbeat', true);
    end if;

    v_paths := coalesce(v_existing.paths, '[]'::jsonb);
    v_new_page := not (v_paths ? v_path);
    if jsonb_array_length(v_paths) < 50 then
      v_paths := v_paths || jsonb_build_array(v_path);
    end if;

    update public.site_visits
       set last_path = v_path,
           paths = v_paths,
           page_count = page_count + 1,
           last_seen_at = now(),
           visitor_id = coalesce(visitor_id, nullif(v_visitor, ''))
     where id = v_existing.id;

    if v_new_page and public.telegram_notify_enabled('page_visit') then
      perform public.telegram_notify(
        'page_visit',
        '📄 SAYFA GEÇİŞİ' || E'\n\n'
          || 'Sayfa: ' || v_path || E'\n'
          || 'Şehir: ' || coalesce(v_existing.city, '-') || ' / ' || coalesce(v_existing.country, '-') || E'\n'
          || 'Oturum: ' || v_existing.session_id || E'\n'
          || 'Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI'),
        'pv:' || v_existing.session_id || ':' || md5(v_path)
      );
    end if;

    return jsonb_build_object('ok', true, 'new', false);
  end if;

  -- Heartbeat bilinmeyen oturum için kayıt açmaz.
  if p_heartbeat then
    return jsonb_build_object('ok', true, 'heartbeat', 'missed');
  end if;

  -- Aynı cihaz daha önce gelmiş mi?
  if v_visitor <> '' then
    select count(*) into v_visit_no
      from public.site_visits
     where visitor_id = v_visitor;
    v_returning := v_visit_no > 0;
  else
    v_visit_no := 0;
  end if;

  insert into public.site_visits (
    session_id, visitor_id, first_path, last_path, paths, referrer, utm,
    device, os, browser, country, city, ip_hash
  )
  values (
    v_session, nullif(v_visitor, ''), v_path, v_path, jsonb_build_array(v_path),
    nullif(public.tz_tr(p_referrer), ''),
    coalesce(p_utm, '{}'::jsonb),
    nullif(public.tz_tr(p_device), ''),
    nullif(public.tz_tr(p_os), ''),
    nullif(public.tz_tr(p_browser), ''),
    nullif(public.tz_tr(p_country), ''),
    nullif(public.tz_tr(p_city), ''),
    nullif(public.tz_tr(p_ip_hash), '')
  );

  v_label := case when v_returning then '🔄 TEKRAR GELEN ZİYARETÇİ' else '🌐 YENİ ZİYARETÇİ' end;
  v_utm_src := nullif(btrim(coalesce(p_utm ->> 'utm_campaign', '')), '');

  perform public.telegram_notify(
    'visitor',
    v_label || E'\n\n'
      || '📅 Tarih: ' || to_char(now() at time zone 'Europe/Istanbul', 'DD.MM.YYYY') || E'\n'
      || '🕒 Saat: ' || to_char(now() at time zone 'Europe/Istanbul', 'HH24:MI') || E'\n'
      || '🌍 Ülke: ' || coalesce(nullif(public.tz_tr(p_country), ''), '-') || E'\n'
      || '📍 Şehir: ' || coalesce(nullif(public.tz_tr(p_city), ''), '-') || E'\n'
      || '📱 Cihaz: ' || coalesce(nullif(public.tz_tr(p_device), ''), '-') || E'\n'
      || '💻 İşletim sistemi: ' || coalesce(nullif(public.tz_tr(p_os), ''), '-') || E'\n'
      || '🌐 Tarayıcı: ' || coalesce(nullif(public.tz_tr(p_browser), ''), '-') || E'\n'
      || '📄 İlk sayfa: ' || v_path || E'\n'
      || '🔗 Kaynak: ' || coalesce(nullif(public.tz_tr(p_referrer), ''), 'doğrudan') || E'\n'
      || '📊 UTM: ' || coalesce(v_utm_src, '-') || E'\n'
      || '🔁 Ziyaret sayısı: ' || (v_visit_no + 1) || E'\n'
      || '🆔 Oturum: ' || v_session,
    'visit:' || v_session
  );

  return jsonb_build_object('ok', true, 'new', true, 'returning', v_returning);
exception
  when unique_violation then
    return jsonb_build_object('ok', true, 'new', false);
  when others then
    raise warning 'visit_track başarısız: %', sqlerrm;
    return jsonb_build_object('ok', false, 'reason', 'internal');
end;
$$;

revoke all on function public.visit_track(text, text, text, jsonb, text, text, text, text, text, text, text, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.visit_track(text, text, text, jsonb, text, text, text, text, text, text, text, boolean, boolean)
  to service_role;
