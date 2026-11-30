-- ---------------------------------------------------------------------------
-- 0239 — TFF Süper Lig API entegrasyonu (tff.kkerem.com)
--
-- Amaç: mevcut Trabzonspor maç merkezi / Arena / Feed kartı altyapısını
-- bozmadan veri sağlayıcısını `tff_superlig` yapmak.
--
-- İlkeler:
--  * API anahtarı yalnızca Supabase Edge Function secret'ındadır
--    (TFF_SUPERLIG_API_KEY). Bu dosyada, istemcide veya loglarda yer almaz.
--  * Sağlayıcı yalnızca fikstür ve puan cetveli verir. Canlı dakika, olay,
--    kadro, istatistik veya oyuncu verisi varmış gibi gösterilmez; ilgili
--    tablolar bu sağlayıcıdan yazılmaz.
--  * `sports_fixtures` yalnızca Trabzonspor'un maçlarını taşır (mevcut Arena
--    ve Feed sözleşmesi). Haftanın tüm maçları `sports_tff_weeks` anlık
--    görüntüsünde saklanır; böylece fikstür kaydı kaybolmaz.
--  * Sağlayıcı maç kimliği `mac_id` doğrudan kanonik kimlik olarak kullanılır.
--    Farklı sağlayıcıdan aynı maç (takım adı + başlama anı) zaten varsa eski
--    kayıt korunur; yeni kimlik `source_fixture_id` alanına yazılır.
--  * Eski API-Football entegrasyonu silinmez; `provider` değiştirilerek
--    yedek/pasif sağlayıcı olarak korunur.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. Şema genişletmeleri
-- ---------------------------------------------------------------------------
alter table public.sports_settings add column if not exists tff_week integer;
alter table public.sports_settings add column if not exists tff_league_id bigint not null default 203;
alter table public.sports_settings add column if not exists tff_quota_limit integer;
alter table public.sports_settings add column if not exists tff_quota_remaining integer;
alter table public.sports_settings add column if not exists tff_quota_at timestamptz;
alter table public.sports_settings add column if not exists tff_quota_reserve integer not null default 100;
alter table public.sports_settings add column if not exists tff_last_success_at timestamptz;
alter table public.sports_settings add column if not exists tff_last_failure_at timestamptz;
alter table public.sports_settings add column if not exists tff_last_week integer;
alter table public.sports_settings add column if not exists tff_last_fixture_count integer;
alter table public.sports_settings add column if not exists tff_last_standings_count integer;
alter table public.sports_settings add column if not exists tff_total_fetched bigint not null default 0;
alter table public.sports_settings add column if not exists tff_next_week_sync_at timestamptz;
alter table public.sports_settings add column if not exists tff_next_week_interval_hours integer not null default 6;
alter table public.sports_settings add column if not exists tff_auto_week boolean not null default true;

alter table public.sports_fixtures add column if not exists provider text not null default 'api-football';
alter table public.sports_fixtures add column if not exists source_fixture_id bigint;
alter table public.sports_fixtures add column if not exists source_updated_at timestamptz;

alter table public.sports_sync_logs add column if not exists provider text not null default 'api-football';
alter table public.sports_api_usage add column if not exists provider text not null default 'api-football';

create index if not exists sports_fixtures_provider_idx on public.sports_fixtures (provider, kickoff_at desc);

-- Sağlayıcı takım kimlikleri ile kanonik takım kaydı arasındaki köprü.
create table if not exists public.sports_team_provider_ids (
  provider          text not null,
  provider_team_id  bigint not null,
  team_id           bigint not null references public.sports_teams (id) on delete cascade,
  source_name       text,
  updated_at        timestamptz not null default now(),
  primary key (provider, provider_team_id)
);
create index if not exists sports_team_provider_ids_team_idx on public.sports_team_provider_ids (team_id);

-- Haftanın ham fikstür anlık görüntüsü (Trabzonspor dışı maçlar dahil).
create table if not exists public.sports_tff_weeks (
  week        integer not null check (week between 1 and 34),
  season      integer not null,
  match_count integer not null default 0 check (match_count >= 0),
  payload     jsonb not null default '{}'::jsonb,
  fetched_at  timestamptz not null default now(),
  primary key (week, season)
);

alter table public.sports_team_provider_ids enable row level security;
alter table public.sports_tff_weeks enable row level security;
revoke all on public.sports_team_provider_ids from anon, authenticated;
revoke all on public.sports_tff_weeks from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Takım adı normalizasyonu ve sağlayıcı kimliği çözümleme
-- ---------------------------------------------------------------------------

-- Türkçe harf katlama + yaygın kulüp soneklerini atma. Aynı fonksiyon hem
-- fikstür hem puan cetvelinde kullanılır; böylece iki kaynak aynı anahtarı üretir.
create or replace function public.sports_team_key(p_name text)
returns text
language sql
immutable
as $$
  select nullif(
    regexp_replace(
      -- Önce noktalama/boşluk atılır; "A.Ş." → "as" ancak bu şekilde sonek
      -- temizliğine yakalanır ("FENERBAHÇE A.Ş." = "Fenerbahçe").
      regexp_replace(
        lower(translate(coalesce(p_name, ''),
          'ÇçĞğİıÖöŞşÜüÂâÎîÛûI',
          'ccggiioossuuaaiiuui')),
        '[^a-z0-9]', '', 'g'),
      '(as|ask|spor|fk|sk|kulubu|futbolkulubu)$', '', 'g'),
    '')
$$;

comment on function public.sports_team_key(text) is
  'TFF/API-Football takım adlarını karşılaştırılabilir anahtara çevirir (Türkçe katlama + kulüp sonekleri).';

-- Ad tabanlı deterministik takım kimliği. API-Football kimlikleriyle (küçük
-- sayılar) çakışmayacak, ancak JavaScript'in güvenli tam sayı sınırını
-- (2^53-1) aşmayacak şekilde 52 bit kullanılır. Aksi hâlde React Native /
-- JSON katmanı büyük kimliklerde hassasiyet kaybeder.
create or replace function public.sports_team_uid(p_key text)
returns bigint
language sql
immutable
as $$
  select ('x' || substr(md5('tff:' || coalesce(p_key, '')), 1, 13))::bit(52)::bigint
$$;

/**
 * Takım adını mevcut kayıtlarla eşleştirir; yoksa deterministik kimlikle
 * oluşturur ve sağlayıcı kimliği eşlemesini saklar.
 */
create or replace function public.sports_team_resolve(
  p_name text,
  p_provider text default 'tff_superlig',
  p_provider_team_id bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := public.sports_team_key(p_name);
  v_id bigint;
  v_primary bigint;
begin
  if v_key is null then
    return null;
  end if;

  if p_provider_team_id is not null then
    select m.team_id into v_id
      from public.sports_team_provider_ids m
     where m.provider = p_provider and m.provider_team_id = p_provider_team_id;
  end if;

  if v_id is null then
    select s.team_id into v_primary from public.sports_settings s where s.id = 1;
    select t.id into v_id
      from public.sports_teams t
     where public.sports_team_key(t.name) = v_key
     order by (t.id = v_primary) desc, t.id
     limit 1;
  end if;

  if v_id is null then
    v_id := public.sports_team_uid(v_key);
    while exists (select 1 from public.sports_teams t where t.id = v_id) loop
      v_id := v_id + 1;
    end loop;
    insert into public.sports_teams (id, name, country, updated_at)
    values (v_id, left(trim(p_name), 120), 'Turkey', now());
  end if;

  if p_provider_team_id is not null then
    insert into public.sports_team_provider_ids (provider, provider_team_id, team_id, source_name)
    values (p_provider, p_provider_team_id, v_id, left(p_name, 120))
    on conflict (provider, provider_team_id) do update
      set team_id = excluded.team_id, source_name = excluded.source_name, updated_at = now();
  end if;

  return v_id;
end;
$$;

revoke all on function public.sports_team_resolve(text, text, bigint) from public, anon, authenticated;
grant execute on function public.sports_team_resolve(text, text, bigint) to service_role;

create or replace function public.sports_provider_label(p_provider text)
returns text
language sql
immutable
as $$
  select case coalesce(p_provider, '')
    when 'tff_superlig' then 'TFF Süper Lig'
    when 'api-football' then 'API-Football'
    else coalesce(nullif(p_provider, ''), 'Bilinmiyor')
  end
$$;

-- TFF `durum` metnini mevcut faz modeline çevirir. Sağlayıcı canlı dakika
-- vermediği için 'live' yalnızca açıkça canlı/devam ediyor denildiğinde kullanılır.
create or replace function public.sports_tff_phase(p_durum text)
returns text
language sql
immutable
as $$
  select case
    when public.sports_team_key(p_durum) like 'tamam%'
      or public.sports_team_key(p_durum) like 'bitti%'
      or public.sports_team_key(p_durum) like 'sonuc%' then 'finished'
    when public.sports_team_key(p_durum) like 'ertel%'
      or public.sports_team_key(p_durum) like 'tehir%' then 'postponed'
    when public.sports_team_key(p_durum) like 'iptal%' then 'cancelled'
    when public.sports_team_key(p_durum) like 'hukmen%' then 'awarded'
    when public.sports_team_key(p_durum) like 'canli%'
      or public.sports_team_key(p_durum) like 'devam%'
      or (public.sports_team_key(p_durum) like 'oynan%'
          and public.sports_team_key(p_durum) not like 'oynanacak%') then 'live'
    else 'scheduled'
  end
$$;

create or replace function public.sports_tff_status_short(p_phase text)
returns text
language sql
immutable
as $$
  select case p_phase
    when 'finished' then 'FT'
    when 'postponed' then 'PST'
    when 'cancelled' then 'CANC'
    when 'awarded' then 'AWD'
    when 'live' then 'LIVE'
    else 'NS'
  end
$$;

-- ---------------------------------------------------------------------------
-- 3. Fikstür içe aktarma
-- ---------------------------------------------------------------------------
create or replace function public.sports_tff_ingest_week(p_week integer, p_season integer, p_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := greatest(coalesce(public.sports_int(p_payload ->> 'mac_sayisi'),
                                       jsonb_array_length(coalesce(p_payload -> 'maclar', '[]'::jsonb))), 0);
begin
  if p_week is null or p_season is null then
    return 0;
  end if;
  insert into public.sports_tff_weeks as w (week, season, match_count, payload, fetched_at)
  values (p_week, p_season, v_count, coalesce(p_payload, '{}'::jsonb), now())
  on conflict (week, season) do update
    set match_count = excluded.match_count, payload = excluded.payload, fetched_at = now();
  return v_count;
end;
$$;

revoke all on function public.sports_tff_ingest_week(integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.sports_tff_ingest_week(integer, integer, jsonb) to service_role;

/**
 * TFF fikstür yanıtını işler. Yalnızca Trabzonspor'un maçları kanonik
 * `sports_fixtures` tablosuna yazılır; haftanın tamamı `sports_tff_weeks`'e
 * kaydedilir. Olay/istatistik/kadro tablolarına dokunulmaz.
 */
create or replace function public.sports_tff_ingest_fixtures(p_payload jsonb, p_run jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  s public.sports_settings;
  v_mac jsonb;
  v_week integer := public.sports_int(p_payload ->> 'hafta');
  v_kind text := coalesce(p_run ->> 'kind', 'schedule');
  v_results jsonb := '[]'::jsonb;
  v_errors integer := 0;
  v_written integer := 0;
  v_skipped integer := 0;
  v_mac_id bigint;
  v_target bigint;
  v_home_id bigint;
  v_away_id bigint;
  v_home_name text;
  v_away_name text;
  v_home_key text;
  v_away_key text;
  v_kickoff timestamptz;
  v_side text;
  v_durum text;
  v_phase text;
  v_short text;
  v_finished boolean;
  v_ev integer;
  v_dep integer;
  v_prev public.sports_fixtures%rowtype;
  v_exists boolean;
  v_created boolean;
  v_sig text;
  v_notifications integer := 0;
  v_route text;
  v_prev_goals text;
  v_goals text;
begin
  select * into s from public.sports_settings where id = 1;
  if s.team_id is null then
    raise exception 'sports_team_not_configured' using errcode = '22023';
  end if;
  if p_payload is null or jsonb_typeof(p_payload -> 'maclar') <> 'array' then
    raise exception 'sports_invalid_payload' using errcode = '22023';
  end if;
  -- Boş yanıt son başarılı fikstürü silmez/bozmaz.
  if jsonb_array_length(p_payload -> 'maclar') = 0 then
    raise exception 'sports_empty_payload' using errcode = '22023';
  end if;

  if v_week is not null then
    perform public.sports_tff_ingest_week(v_week, coalesce(s.season, extract(year from now())::int), p_payload);
  end if;

  for v_mac in select * from jsonb_array_elements(p_payload -> 'maclar') loop
    begin
      v_mac_id := public.sports_bigint(v_mac ->> 'mac_id');
      v_home_name := left(trim(coalesce(v_mac ->> 'ev_sahibi', '')), 120);
      v_away_name := left(trim(coalesce(v_mac ->> 'deplasman', '')), 120);
      if v_mac_id is null or v_mac_id <= 0 or v_home_name = '' or v_away_name = '' then
        v_errors := v_errors + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object('mac_id', v_mac ->> 'mac_id', 'error', 'invalid_row'));
        continue;
      end if;

      begin
        v_kickoff := (to_timestamp(v_mac ->> 'tarih' || ' ' || (v_mac ->> 'saat'), 'DD.MM.YYYY HH24:MI')::timestamp
                      at time zone 'Europe/Istanbul');
      exception when others then
        v_kickoff := null;
      end;
      if v_kickoff is null then
        v_errors := v_errors + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object('mac_id', v_mac_id, 'error', 'invalid_kickoff'));
        continue;
      end if;

      v_home_id := public.sports_team_resolve(v_home_name, 'tff_superlig');
      v_away_id := public.sports_team_resolve(v_away_name, 'tff_superlig');
      if v_home_id is null or v_away_id is null then
        v_errors := v_errors + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object('mac_id', v_mac_id, 'error', 'team_unresolved'));
        continue;
      end if;

      v_side := case when v_home_id = s.team_id then 'home' when v_away_id = s.team_id then 'away' end;
      if v_side is null then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      v_route := '/trabzonspor/mac/' || v_mac_id::text;

      v_durum := coalesce(nullif(trim(v_mac ->> 'durum'), ''), 'oynanacak');
      v_phase := public.sports_tff_phase(v_durum);
      v_short := public.sports_tff_status_short(v_phase);
      v_finished := v_phase in ('finished', 'awarded', 'walkover');

      v_ev := public.sports_int(v_mac ->> 'ev_gol');
      v_dep := public.sports_int(v_mac ->> 'dep_gol');
      if (v_ev is null or v_dep is null)
         and coalesce(v_mac ->> 'skor', '') ~ '^\s*\d+\s*-\s*\d+\s*$' then
        v_ev := split_part(trim(v_mac ->> 'skor'), '-', 1)::integer;
        v_dep := split_part(trim(v_mac ->> 'skor'), '-', 2)::integer;
      end if;

      -- Aynı sağlayıcı kimliği başka sağlayıcıya aitse karıştırma.
      if exists (select 1 from public.sports_fixtures f where f.id = v_mac_id and f.provider <> 'tff_superlig') then
        v_errors := v_errors + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object('mac_id', v_mac_id, 'error', 'provider_id_conflict'));
        continue;
      end if;

      -- Farklı sağlayıcıdan aynı maç (takım adları + başlama anı) varsa onu koru.
      v_target := v_mac_id;
      if not exists (select 1 from public.sports_fixtures f where f.id = v_mac_id) then
        select f.id into v_target
          from public.sports_fixtures f
         where f.kickoff_at = v_kickoff
           and public.sports_team_key(f.home_name) = public.sports_team_key(v_home_name)
           and public.sports_team_key(f.away_name) = public.sports_team_key(v_away_name)
         order by (f.provider = 'tff_superlig') desc, f.id
         limit 1;
        v_target := coalesce(v_target, v_mac_id);
      end if;

      select * into v_prev from public.sports_fixtures f where f.id = v_target for update;
      v_exists := found;
      v_created := not v_exists;
      v_prev_goals := case when v_exists then coalesce(v_prev.goals_home::text, '-') || '-' || coalesce(v_prev.goals_away::text, '-') else null end;
      v_goals := coalesce(v_ev::text, '-') || '-' || coalesce(v_dep::text, '-');

      insert into public.sports_fixtures as t (
        id, provider, source_fixture_id, is_test, league_id, season, league_name, league_type, league_country, round,
        kickoff_at, source_timezone, status_short, status_long, elapsed, status_extra, phase, primary_side,
        home_team_id, home_name, away_team_id, away_name, goals_home, goals_away,
        ft_home, ft_away, finished_seen_at, final_verified_at, fixture_synced_at, source_updated_at, updated_at
      ) values (
        v_target, 'tff_superlig', v_mac_id, false,
        s.tff_league_id, coalesce(s.season, extract(year from v_kickoff)::int),
        'Trendyol Süper Lig', 'League', 'Turkey',
        case when v_week is not null then 'Hafta ' || v_week::text end,
        v_kickoff, 'Europe/Istanbul', v_short, left(v_durum, 80), null, null, v_phase, v_side,
        v_home_id, v_home_name, v_away_id, v_away_name,
        v_ev, v_dep,
        case when v_finished then v_ev end, case when v_finished then v_dep end,
        case when v_finished then now() end,
        case when v_finished then now() end,
        now(), now(), now()
      )
      on conflict (id) do update set
        provider = excluded.provider,
        source_fixture_id = excluded.source_fixture_id,
        league_id = excluded.league_id, season = excluded.season, league_name = excluded.league_name,
        league_type = excluded.league_type, league_country = excluded.league_country, round = excluded.round,
        kickoff_at = excluded.kickoff_at, source_timezone = excluded.source_timezone,
        status_short = excluded.status_short, status_long = excluded.status_long,
        elapsed = null, status_extra = null, phase = excluded.phase, primary_side = excluded.primary_side,
        home_team_id = excluded.home_team_id, home_name = excluded.home_name,
        away_team_id = excluded.away_team_id, away_name = excluded.away_name,
        -- Sağlayıcı skoru geçici olarak vermezse son bilinen gerçek skor korunur.
        goals_home = coalesce(excluded.goals_home, t.goals_home),
        goals_away = coalesce(excluded.goals_away, t.goals_away),
        ft_home = case when v_finished then coalesce(excluded.ft_home, t.ft_home) else t.ft_home end,
        ft_away = case when v_finished then coalesce(excluded.ft_away, t.ft_away) else t.ft_away end,
        finished_seen_at = case when v_finished then coalesce(t.finished_seen_at, now()) else null end,
        final_verified_at = case when v_finished then coalesce(t.final_verified_at, now()) else t.final_verified_at end,
        fixture_synced_at = now(), source_updated_at = now(),
        sync_failures = 0, last_sync_error = null, updated_at = now();

      select * into v_prev from public.sports_fixtures f where f.id = v_target;
      v_written := v_written + 1;

      if v_created or v_prev.status_short is distinct from v_short then
        insert into public.sports_fixture_status_log (fixture_id, status_short, elapsed)
        values (v_target, v_short, null)
        on conflict (fixture_id, status_short) do nothing;
      end if;

      -- Bildirimler: yalnızca sağlayıcının gerçekten verdiği geçişler.
      -- Canlı dakika/olay olmadığı için gol veya başlama bildirimi üretilmez.
      if v_exists and v_kind not in ('backfill', 'next_week')
         and s.notifications_enabled and v_kickoff > now() - interval '12 hours' then
        if v_finished and not public.sports_phase_is_finished(v_prev.phase) then
          if public.sports_queue_notification(
               v_target, 'full_time', 'ft', 'Maç bitti',
               v_home_name || ' ' || v_goals || ' ' || v_away_name
                 || coalesce(' · ' || v_durum, ''),
               jsonb_build_object('route', v_route), null) is not null then
            v_notifications := v_notifications + 1;
          end if;
        elsif v_finished and public.sports_phase_is_finished(v_prev.phase)
              and v_prev_goals is distinct from v_goals then
          if public.sports_queue_notification(
               v_target, 'correction', 'corr:ft:' || v_goals, 'Düzeltme: maç sonucu',
               v_home_name || ' ' || v_goals || ' ' || v_away_name || ' · Kaynak skoru güncelledi.',
               jsonb_build_object('route', v_route), null) is not null then
            v_notifications := v_notifications + 1;
          end if;
        elsif v_phase in ('postponed', 'cancelled') and v_prev.phase is distinct from v_phase then
          if public.sports_queue_notification(
               v_target, 'postponed', 'status:' || v_short,
               case v_phase when 'postponed' then 'Maç ertelendi' else 'Maç iptal edildi' end,
               v_home_name || ' - ' || v_away_name || coalesce(' · ' || v_durum, ''),
               jsonb_build_object('route', v_route), null) is not null then
            v_notifications := v_notifications + 1;
          end if;
        end if;
      end if;

      v_sig := md5(concat_ws('|', 'tff_superlig', v_short, v_goals, v_kickoff, v_home_name, v_away_name,
                             coalesce(v_phase, ''), coalesce(v_week::text, '')));
      if v_sig is distinct from (select f.sync_signature from public.sports_fixtures f where f.id = v_target) then
        update public.sports_fixtures set sync_signature = v_sig where id = v_target;
        perform public.sports_broadcast(v_target, 'fixture');
      end if;

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'fixture_id', v_target, 'mac_id', v_mac_id, 'created', v_created,
        'phase', v_phase, 'notifications', v_notifications));
    exception when others then
      v_errors := v_errors + 1;
      v_results := v_results || jsonb_build_array(jsonb_build_object('mac_id', v_mac ->> 'mac_id', 'error', sqlerrm));
    end;
  end loop;

  update public.sports_settings
     -- Aktif hafta yalnızca güncel hafta senkronundan gelir. Geçmiş/gelecek hafta
     -- taraması veya önümüzdeki hafta ön-yüklemesi aktif haftayı değiştirmez.
     set tff_week = case when not s.tff_auto_week or v_kind in ('backfill', 'next_week') then tff_week
                         else coalesce(v_week, tff_week) end,
         tff_last_week = case when not s.tff_auto_week or v_kind in ('backfill', 'next_week') then tff_last_week
                              else coalesce(v_week, tff_last_week) end,
         tff_last_fixture_count = greatest(coalesce(public.sports_int(p_payload ->> 'mac_sayisi'), 0), 0),
         tff_total_fetched = tff_total_fetched + greatest(coalesce(public.sports_int(p_payload ->> 'mac_sayisi'), 0), 0),
         last_schedule_sync_at = case when v_kind not in ('backfill', 'next_week') then now() else last_schedule_sync_at end,
         updated_at = now()
   where id = 1;

  return jsonb_build_object('week', v_week, 'written', v_written, 'skipped', v_skipped,
                            'errors', v_errors, 'results', v_results);
end;
$$;

revoke all on function public.sports_tff_ingest_fixtures(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sports_tff_ingest_fixtures(jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Puan cetveli içe aktarma
-- ---------------------------------------------------------------------------
create or replace function public.sports_tff_ingest_standings(p_payload jsonb, p_run jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  s public.sports_settings;
  r jsonb;
  v_week integer := public.sports_int(p_payload ->> 'hafta');
  v_rows integer := 0;
  v_ts_id bigint;
  v_team_id bigint;
  v_name text;
  v_source_at timestamptz;
  v_key text;
begin
  select * into s from public.sports_settings where id = 1;
  if p_payload is null or jsonb_typeof(p_payload -> 'puan_cetveli') <> 'array' then
    raise exception 'sports_invalid_payload' using errcode = '22023';
  end if;
  -- Boş yanıt mevcut puan cetvelini silmez.
  if jsonb_array_length(p_payload -> 'puan_cetveli') = 0 then
    raise exception 'sports_empty_payload' using errcode = '22023';
  end if;

  begin
    v_source_at := (p_payload ->> 'guncellendi')::timestamp at time zone 'Europe/Istanbul';
  exception when others then
    v_source_at := null;
  end;

  -- Turnuva kaydı: puan durumu ve merkez sorgularının çalışması için.
  insert into public.sports_competitions as c (
    league_id, season, name, type, country, is_current, is_enabled, coverage, priority, last_synced_at
  ) values (
    s.tff_league_id, coalesce(s.season, extract(year from now())::int),
    'Trendyol Süper Lig', 'League', 'Turkey', true, true,
    jsonb_build_object(
      'standings', true,
      'fixtures', jsonb_build_object(
        'events', false, 'lineups', false, 'statistics_fixtures', false,
        'statistics_players', false, 'players', false)),
    10, now()
  )
  on conflict (league_id, season) do update set
    name = excluded.name, type = excluded.type, country = excluded.country,
    is_current = true, coverage = excluded.coverage, last_synced_at = now();

  delete from public.sports_standings x
   where x.league_id = s.tff_league_id and x.season = coalesce(s.season, extract(year from now())::int);

  for r in select * from jsonb_array_elements(p_payload -> 'puan_cetveli') loop
    v_name := left(trim(coalesce(r ->> 'takim', '')), 120);
    continue when v_name = '';
    v_team_id := public.sports_team_resolve(v_name, 'tff_superlig', public.sports_bigint(r ->> 'kulup_id'));
    continue when v_team_id is null;

    v_key := public.sports_team_key(v_name);
    if v_key is not null and (v_key like 'trabzon%' or v_key like '%trabzonspor%') then
      v_ts_id := coalesce(v_ts_id, v_team_id);
    end if;

    insert into public.sports_standings (
      league_id, season, group_name, team_id, rank, team_name, team_logo, points, goals_diff, form, status,
      description, all_stats, home_stats, away_stats, source_updated_at, synced_at
    ) values (
      s.tff_league_id, coalesce(s.season, extract(year from now())::int), '',
      v_team_id, public.sports_int(r ->> 'sira'), v_name, null,
      public.sports_int(r ->> 'puan'), public.sports_int(r ->> 'averaj'), null, null, null,
      jsonb_build_object(
        'played', public.sports_int(r ->> 'oynan'),
        'win', public.sports_int(r ->> 'galibiyet'),
        'draw', public.sports_int(r ->> 'beraberlik'),
        'lose', public.sports_int(r ->> 'maglubiyet'),
        'goals', jsonb_build_object(
          'for', public.sports_int(r ->> 'atilan'),
          'against', public.sports_int(r ->> 'yenilen'))),
      '{}'::jsonb, '{}'::jsonb, v_source_at, now()
    )
    on conflict (league_id, season, group_name, team_id) do update set
      rank = excluded.rank, team_name = excluded.team_name, points = excluded.points,
      goals_diff = excluded.goals_diff, all_stats = excluded.all_stats,
      source_updated_at = excluded.source_updated_at, synced_at = now();
    v_rows := v_rows + 1;
  end loop;

  update public.sports_settings
     set tff_week = case when s.tff_auto_week then coalesce(v_week, tff_week) else tff_week end,
         tff_last_week = case when s.tff_auto_week then coalesce(v_week, tff_last_week) else tff_last_week end,
         tff_last_standings_count = v_rows,
         last_standings_sync_at = now(),
         tff_last_success_at = now(),
         consecutive_failures = 0,
         health = 'ok',
         team_id = coalesce(v_ts_id, team_id),
         team_verified_at = case when v_ts_id is not null and team_id is distinct from v_ts_id then now() else team_verified_at end,
         updated_at = now()
   where id = 1;

  perform public.sports_broadcast(null, 'standings', jsonb_build_object('league_id', s.tff_league_id));
  return jsonb_build_object('week', v_week, 'rows', v_rows, 'primary_team_id', v_ts_id);
end;
$$;

revoke all on function public.sports_tff_ingest_standings(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sports_tff_ingest_standings(jsonb, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Worker planı ve raporu
-- ---------------------------------------------------------------------------
create or replace function public.sports_tff_worker_plan(p_commit boolean default false, p_force text[] default '{}')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.sports_settings;
  v_backoff integer;
  v_quota_blocked boolean;
  v_fixtures boolean := false;
  v_next_week boolean := false;
  v_standings boolean := false;
  v_dispatch boolean;
begin
  select * into s from public.sports_settings where id = 1 for update;
  v_backoff := least(power(2, least(s.consecutive_failures, 3))::integer, 8);
  v_quota_blocked := coalesce(s.tff_quota_remaining, 999999) <= coalesce(s.tff_quota_reserve, 100);

  if s.sync_enabled and not v_quota_blocked then
    v_fixtures := s.last_schedule_sync_at is null
      or s.last_schedule_sync_at <= now() - make_interval(mins => s.schedule_interval_minutes * v_backoff)
      or 'fixtures' = any (p_force) or 'schedule' = any (p_force);

    v_next_week := s.tff_next_week_sync_at is null
      or s.tff_next_week_sync_at <= now() - make_interval(hours => greatest(s.tff_next_week_interval_hours, 1))
      or 'next' = any (p_force);

    v_standings := s.last_standings_sync_at is null
      or s.last_standings_sync_at <= now() - make_interval(mins => s.standings_interval_minutes * v_backoff)
      or 'standings' = any (p_force)
      or exists (select 1 from public.sports_fixtures f
                  where f.provider = 'tff_superlig' and not f.is_test
                    and f.finished_seen_at > coalesce(s.last_standings_sync_at, 'epoch'::timestamptz));
  end if;

  v_dispatch := exists (select 1 from public.sports_notification_events where processing_status in ('pending', 'fanning_out'))
             or exists (select 1 from public.sports_notification_deliveries
                         where channel = 'push' and delivery_status = 'pending' and next_attempt_at <= now())
             or exists (select 1 from public.sports_notification_deliveries
                         where delivery_status = 'sent' and receipt_checked_at is null and provider_ticket_id is not null
                           and sent_at < now() - interval '15 minutes');

  if p_commit then
    update public.sports_settings set
      last_schedule_sync_at = case when v_fixtures then now() else last_schedule_sync_at end,
      last_standings_sync_at = case when v_standings then now() else last_standings_sync_at end,
      tff_next_week_sync_at = case when v_next_week then now() else tff_next_week_sync_at end,
      health = case when v_quota_blocked then 'quota' else health end
    where id = 1;
  end if;

  return jsonb_build_object(
    'provider', 'tff_superlig',
    'base_url', s.api_base_url,
    'week', s.tff_week,
    'season', s.season,
    'league_id', s.tff_league_id,
    'fixtures', v_fixtures,
    'next_week', v_next_week,
    'standings', v_standings,
    'quota_blocked', v_quota_blocked,
    'quota_remaining', s.tff_quota_remaining,
    'quota_limit', s.tff_quota_limit,
    'quota_reserve', s.tff_quota_reserve,
    'dispatch', v_dispatch,
    'sync_enabled', s.sync_enabled
  );
end;
$$;

revoke all on function public.sports_tff_worker_plan(boolean, text[]) from public, anon, authenticated;
grant execute on function public.sports_tff_worker_plan(boolean, text[]) to service_role;

create or replace function public.sports_tff_worker_force_plan(p_jobs text[], p_week integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan jsonb;
begin
  v_plan := public.sports_tff_worker_plan(true, coalesce(p_jobs, '{}'));
  if p_week is not null then
    -- Hafta taraması yalnızca anlık görüntüyü tazeler; aktif haftayı değiştirmez.
    v_plan := v_plan || jsonb_build_object('week', p_week, 'fixtures', true, 'standings', false, 'next_week', false);
  end if;
  return v_plan;
end;
$$;

revoke all on function public.sports_tff_worker_force_plan(text[], integer) from public, anon, authenticated;
grant execute on function public.sports_tff_worker_force_plan(text[], integer) to service_role;

create or replace function public.sports_tff_report(p_report jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_log jsonb;
  v_errors integer := 0;
  v_quota_hit boolean := false;
  v_run uuid := nullif(p_report ->> 'run_id', '')::uuid;
  v_key_missing boolean := coalesce((p_report ->> 'key_missing')::boolean, false);
  v_quota jsonb := coalesce(p_report -> 'quota', '{}'::jsonb);
  v_week integer := public.sports_int(p_report ->> 'week');
begin
  for v_log in select * from jsonb_array_elements(coalesce(p_report -> 'logs', '[]'::jsonb)) limit 80 loop
    insert into public.sports_sync_logs (run_id, trigger, provider, job, endpoint, params, status, http_status, results,
                                         duration_ms, remaining, error, api_errors)
    values (v_run, left(coalesce(p_report ->> 'trigger', 'tff'), 30), 'tff_superlig',
            left(coalesce(v_log ->> 'job', 'unknown'), 40), left(v_log ->> 'endpoint', 60),
            coalesce(v_log -> 'params', '{}'::jsonb),
            case when v_log ->> 'status' in ('ok', 'error', 'skipped', 'quota') then v_log ->> 'status' else 'error' end,
            public.sports_int(v_log ->> 'http_status'), public.sports_int(v_log ->> 'results'),
            public.sports_int(v_log ->> 'duration_ms'), public.sports_int(v_log ->> 'remaining'),
            left(v_log ->> 'error', 500), v_log -> 'api_errors');
    if coalesce((v_log ->> 'counted')::boolean, false) and v_log ->> 'endpoint' is not null then
      insert into public.sports_api_usage as u (day, provider, endpoint, requests, failures, last_at)
      values ((now() at time zone 'UTC')::date, 'tff_superlig', left(v_log ->> 'endpoint', 60), 1,
              case when v_log ->> 'status' = 'ok' then 0 else 1 end, now())
      on conflict (day, endpoint) do update
        set requests = u.requests + 1, failures = u.failures + excluded.failures,
            provider = excluded.provider, last_at = now();
    end if;
    if v_log ->> 'status' = 'error' then
      v_errors := v_errors + 1;
    elsif v_log ->> 'status' = 'quota' then
      v_quota_hit := true;
    end if;
  end loop;

  update public.sports_settings set
    api_key_present = not v_key_missing,
    tff_week = case when tff_auto_week then coalesce(v_week, tff_week) else tff_week end,
    tff_last_week = case when tff_auto_week then coalesce(v_week, tff_last_week) else tff_last_week end,
    tff_quota_limit = coalesce(public.sports_int(v_quota ->> 'limit'), tff_quota_limit),
    tff_quota_remaining = coalesce(public.sports_int(v_quota ->> 'remaining'), tff_quota_remaining),
    tff_quota_at = case when v_quota ? 'remaining' then now() else tff_quota_at end,
    tff_last_success_at = case when not v_key_missing and v_errors = 0 and jsonb_array_length(coalesce(p_report -> 'logs', '[]'::jsonb)) > 0
                               then now() else tff_last_success_at end,
    tff_last_failure_at = case when v_key_missing or v_errors > 0 or v_quota_hit then now() else tff_last_failure_at end,
    consecutive_failures = case when v_errors > 0 or v_quota_hit then consecutive_failures + 1 else 0 end,
    health = case
      when v_key_missing then 'unconfigured'
      when v_quota_hit then 'quota'
      when v_errors > 0 and consecutive_failures + 1 >= 3 then 'down'
      when v_errors > 0 then 'degraded'
      when jsonb_array_length(coalesce(p_report -> 'logs', '[]'::jsonb)) > 0 then 'ok'
      else health end,
    last_error = case when v_errors > 0 or v_quota_hit or v_key_missing
                      then left(coalesce(p_report ->> 'error',
                        (select l ->> 'error' from jsonb_array_elements(p_report -> 'logs') l
                          where l ->> 'status' in ('error', 'quota') limit 1)), 500)
                      else last_error end,
    last_error_at = case when v_errors > 0 or v_quota_hit or v_key_missing then now() else last_error_at end,
    last_tick_at = now(),
    worker_lock_until = null
  where id = 1;

  delete from public.sports_sync_logs where created_at < now() - interval '30 days';
  return jsonb_build_object('ok', true, 'errors', v_errors);
end;
$$;

revoke all on function public.sports_tff_report(jsonb) from public, anon, authenticated;
grant execute on function public.sports_tff_report(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Zamanlayıcı: sağlayıcıya göre doğru worker'ı çağır
-- ---------------------------------------------------------------------------
create or replace function public.sports_tick()
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  s public.sports_settings;
  v_token text;
  v_plan jsonb;
  v_request bigint;
  v_dispatch_request bigint;
  v_has_work boolean;
begin
  select * into s from public.sports_settings where id = 1 for update;
  if s.worker_url is null then
    return jsonb_build_object('queued', false, 'reason', 'worker_url_missing');
  end if;
  if s.worker_lock_until is not null and s.worker_lock_until > now() then
    return jsonb_build_object('queued', false, 'reason', 'locked');
  end if;

  perform public.sports_queue_due_reminders();

  -- Aktif sağlayıcı: TFF Süper Lig.
  if s.provider = 'tff_superlig' then
    v_plan := public.sports_tff_worker_plan(true, '{}');
    v_has_work := coalesce((v_plan ->> 'fixtures')::boolean, false)
               or coalesce((v_plan ->> 'next_week')::boolean, false)
               or coalesce((v_plan ->> 'standings')::boolean, false)
               or coalesce((v_plan ->> 'dispatch')::boolean, false);
    if not v_has_work then
      return jsonb_build_object('queued', false, 'reason', 'not_due', 'provider', 'tff_superlig');
    end if;

    select decrypted_secret into v_token from vault.decrypted_secrets where name = 'sports_worker_secret';
    if v_token is null then
      return jsonb_build_object('queued', false, 'reason', 'secret_missing', 'provider', 'tff_superlig');
    end if;

    update public.sports_settings set worker_lock_until = now() + interval '55 seconds' where id = 1;

    select net.http_post(
      url := rtrim(s.worker_url, '/') || '/functions/v1/sports-tff-sync',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-sports-token', v_token),
      body := jsonb_build_object('action', 'tick', 'trigger', 'cron', 'plan', v_plan),
      timeout_milliseconds := 55000
    ) into v_request;

    -- Bildirim dağıtımı mevcut (test edilmiş) sports-sync fonksiyonunda kalır.
    if coalesce((v_plan ->> 'dispatch')::boolean, false) then
      select net.http_post(
        url := rtrim(s.worker_url, '/') || '/functions/v1/sports-sync',
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-sports-token', v_token),
        body := jsonb_build_object('action', 'dispatch', 'trigger', 'cron'),
        timeout_milliseconds := 55000
      ) into v_dispatch_request;
    end if;

    return jsonb_build_object('queued', true, 'provider', 'tff_superlig', 'request_id', v_request,
                              'dispatch_request_id', v_dispatch_request, 'plan', v_plan);
  end if;

  -- Yedek sağlayıcı: API-Football (mevcut akış korunur).
  v_plan := public.sports_worker_plan(true, '{}');
  v_has_work := jsonb_array_length(v_plan -> 'fixtures') > 0
             or coalesce((v_plan ->> 'schedule')::boolean, false)
             or jsonb_array_length(v_plan -> 'standings') > 0
             or coalesce((v_plan ->> 'leagues')::boolean, false)
             or coalesce((v_plan ->> 'squad')::boolean, false)
             or jsonb_array_length(v_plan -> 'teamstats') > 0
             or coalesce((v_plan ->> 'discover')::boolean, false)
             or coalesce((v_plan ->> 'status')::boolean, false)
             or coalesce((v_plan ->> 'dispatch')::boolean, false);
  if not v_has_work then
    return jsonb_build_object('queued', false, 'reason', 'not_due', 'provider', s.provider);
  end if;

  select decrypted_secret into v_token from vault.decrypted_secrets where name = 'sports_worker_secret';
  if v_token is null then
    return jsonb_build_object('queued', false, 'reason', 'secret_missing', 'provider', s.provider);
  end if;

  update public.sports_settings set worker_lock_until = now() + interval '55 seconds' where id = 1;

  select net.http_post(
    url := rtrim(s.worker_url, '/') || '/functions/v1/sports-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sports-token', v_token),
    body := jsonb_build_object('action', 'tick', 'trigger', 'cron', 'plan', v_plan),
    timeout_milliseconds := 55000
  ) into v_request;

  return jsonb_build_object('queued', true, 'provider', s.provider, 'request_id', v_request, 'plan', v_plan);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Admin yetkilendirme ve panel RPC'leri
-- ---------------------------------------------------------------------------
create or replace function public.sports_admin_worker_authorize(
  p_permission text, p_action text, p_reason text default null, p_detail jsonb default '{}'::jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_reason text;
begin
  if p_permission not in ('sports.view', 'sports.manage', 'sports.data', 'sports.notify')
     or p_action not in ('test', 'run', 'resync', 'dispatch', 'week', 'status') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  v_uid := public.tz_admin_require(p_permission, p_permission = 'sports.manage');
  if p_action in ('test', 'status') then
    v_reason := coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'API bağlantı testi');
  else
    v_reason := public.sports_require_reason(p_reason);
  end if;
  -- Elle tetiklenen işler için sıkı hız sınırı (tekrar tıklama koruması).
  perform public.safety_check_rate('sports_worker_' || p_action,
    case when p_action in ('test', 'status') then 30 else 8 end, interval '10 minutes');
  perform public.sports_audit(v_uid, 'worker_' || p_action, 'worker', p_action, v_reason, null,
                              coalesce(p_detail, '{}'::jsonb));
  return true;
end;
$$;

revoke all on function public.sports_admin_worker_authorize(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.sports_admin_worker_authorize(text, text, text, jsonb) to authenticated;

create or replace function public.sports_admin_provider_set(p_provider text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('sports.manage', true);
  v_reason text := public.sports_require_reason(p_reason);
  v_before text;
begin
  if p_provider not in ('tff_superlig', 'api-football') then
    raise exception 'invalid_provider' using errcode = '22023';
  end if;
  select provider into v_before from public.sports_settings where id = 1;
  update public.sports_settings set
    provider = p_provider,
    api_base_url = case p_provider when 'tff_superlig' then 'https://tff.kkerem.com/'
                                  else 'https://v3.football.api-sports.io' end,
    last_schedule_sync_at = null, last_standings_sync_at = null, last_live_sync_at = null,
    last_prematch_sync_at = null, last_discover_at = null, last_leagues_sync_at = null,
    last_squad_sync_at = null, last_teamstats_sync_at = null, last_status_check_at = null,
    health = case when api_key_present then 'ok' else 'unconfigured' end,
    consecutive_failures = 0, last_error = null, last_error_at = null,
    updated_at = now(), updated_by = v_uid
  where id = 1;
  perform public.sports_audit(v_uid, 'provider_set', 'settings', '1', v_reason,
                              jsonb_build_object('provider', v_before), jsonb_build_object('provider', p_provider));
  perform public.sports_broadcast(null, 'settings');
  return public.sports_admin_settings_get();
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Panel özeti (TFF görünümü)
-- ---------------------------------------------------------------------------
create or replace function public.sports_admin_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.sports_settings;
  v_live bigint;
  v_next bigint;
  v_used integer;
  v_week_used integer;
  v_ts_matches integer;
  v_standings_rows integer;
begin
  perform public.tz_admin_require('sports.view');
  select * into s from public.sports_settings where id = 1;
  select id into v_live from public.sports_fixtures
   where public.sports_phase_is_live(phase) and not is_test order by kickoff_at desc limit 1;
  select id into v_next from public.sports_fixtures
   where phase = 'scheduled' and kickoff_at > now() - interval '3 hours' and not is_test order by kickoff_at limit 1;
  select coalesce(sum(requests), 0) into v_used from public.sports_api_usage
   where day = (now() at time zone 'UTC')::date;
  select coalesce(sum(requests), 0) into v_week_used from public.sports_api_usage
   where provider = 'tff_superlig' and day > (now() at time zone 'UTC')::date - 7;
  select count(*) into v_ts_matches from public.sports_fixtures
   where not is_test and provider = 'tff_superlig';
  select count(*) into v_standings_rows from public.sports_standings
   where league_id = s.tff_league_id and season = s.season;

  return jsonb_build_object(
    'configured', jsonb_build_object('api_key', s.api_key_present, 'team_id', s.team_id, 'season', s.season,
                                     'team_verified_at', s.team_verified_at, 'worker_url', s.worker_url is not null,
                                     'sync_enabled', s.sync_enabled),
    'provider', jsonb_build_object(
      'key', s.provider,
      'label', public.sports_provider_label(s.provider),
      'base_url', s.api_base_url,
      'api_key', s.api_key_present,
      'health', s.health,
      'last_success_at', s.tff_last_success_at,
      'last_failure_at', s.tff_last_failure_at,
      'current_week', coalesce(s.tff_week, s.tff_last_week),
      'last_week', s.tff_last_week,
      'last_fixture_count', s.tff_last_fixture_count,
      'last_standings_count', s.tff_last_standings_count,
      'total_fetched', s.tff_total_fetched,
      'trabzonspor_matches', v_ts_matches,
      'standings_rows', v_standings_rows,
      'weekly_usage', v_week_used,
      'weekly_limit', s.tff_quota_limit,
      'remaining', s.tff_quota_remaining,
      'reserve', s.tff_quota_reserve,
      'checked_at', s.tff_quota_at,
      'last_error', s.last_error,
      'last_error_at', s.last_error_at,
      'next_week_sync_at', s.tff_next_week_sync_at
    ),
    'health', s.health,
    'last_error', s.last_error,
    'last_error_at', s.last_error_at,
    'consecutive_failures', s.consecutive_failures,
    'live', case when v_live is not null then public.sports_fixture_json(v_live) end,
    'next', case when v_next is not null then public.sports_fixture_json(v_next) end,
    'last_sync', jsonb_build_object(
      'tick', s.last_tick_at, 'live', s.last_live_sync_at, 'prematch', s.last_prematch_sync_at,
      'schedule', s.last_schedule_sync_at, 'standings', s.last_standings_sync_at,
      'leagues', s.last_leagues_sync_at, 'squad', s.last_squad_sync_at, 'status', s.last_status_check_at,
      'tff_fixtures', s.last_schedule_sync_at, 'tff_standings', s.last_standings_sync_at,
      'tff_next_week', s.tff_next_week_sync_at),
    'quota', jsonb_build_object('plan', s.api_plan, 'limit_day', s.api_limit_day, 'remaining_day', s.api_remaining_day,
                                'checked_at', s.api_quota_at, 'used_today', v_used, 'budget', s.daily_request_budget,
                                'reserve', s.request_reserve),
    'chat', jsonb_build_object(
      'messages_10m', (select count(*) from public.sports_chat_messages where created_at > now() - interval '10 minutes' and kind = 'user'),
      'active_users', (select count(distinct user_id) from public.sports_chat_presence where last_seen_at > now() - interval '2 minutes'),
      'open_reports', (select count(*) from public.sports_chat_reports where status = 'open')),
    'notifications', jsonb_build_object(
      'queued', (select count(*) from public.sports_notification_events where processing_status in ('pending', 'fanning_out')),
      'push_pending', (select count(*) from public.sports_notification_deliveries where channel = 'push' and delivery_status in ('pending', 'sending')),
      'push_sent_24h', (select count(*) from public.sports_notification_deliveries where channel = 'push'
                          and delivery_status in ('sent', 'delivered') and sent_at > now() - interval '24 hours'),
      'push_failed_24h', (select count(*) from public.sports_notification_deliveries where channel = 'push'
                            and delivery_status in ('failed', 'invalid_token', 'expired') and created_at > now() - interval '24 hours'),
      'subscribers', (select count(*) from public.sports_notification_preferences where enabled)),
    'recent_errors', coalesce((select jsonb_agg(jsonb_build_object('at', l.created_at, 'job', l.job, 'endpoint', l.endpoint,
                                                                    'error', l.error, 'http_status', l.http_status,
                                                                    'provider', l.provider) order by l.created_at desc)
                                 from (select * from public.sports_sync_logs where status in ('error', 'quota')
                                        order by created_at desc limit 8) l), '[]'::jsonb),
    'counts', jsonb_build_object(
      'fixtures', (select count(*) from public.sports_fixtures where not is_test),
      'trabzonspor_fixtures', v_ts_matches,
      'competitions', (select count(*) from public.sports_competitions where is_current),
      'pending_media', (select count(*) from public.sports_fixture_media where created_at > now() - interval '24 hours'),
      'test_fixtures', (select count(*) from public.sports_fixtures where is_test))
  );
end;
$$;

create or replace function public.sports_admin_settings_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.sports_settings;
begin
  perform public.tz_admin_require('sports.view');
  select * into s from public.sports_settings where id = 1;
  return (to_jsonb(s) - 'worker_lock_until')
    || jsonb_build_object(
      'provider_label', public.sports_provider_label(s.provider),
      'competitions', coalesce((select jsonb_agg(jsonb_build_object(
                         'league_id', c.league_id, 'season', c.season, 'name', c.name, 'type', c.type, 'country', c.country,
                         'is_current', c.is_current, 'is_enabled', c.is_enabled, 'priority', c.priority,
                         'coverage', c.coverage, 'start_date', c.start_date, 'end_date', c.end_date,
                         'last_synced_at', c.last_synced_at) order by c.is_current desc, c.priority, c.name)
                         from public.sports_competitions c), '[]'::jsonb),
      'team', (select to_jsonb(t) from public.sports_teams t where t.id = s.team_id),
      'secret_name', case when s.provider = 'tff_superlig' then 'TFF_SUPERLIG_API_KEY' else 'API_FOOTBALL_KEY' end
    );
end;
$$;

create or replace function public.sports_admin_settings_update(p_patch jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('sports.manage', true);
  v_reason text := public.sports_require_reason(p_reason);
  v_before jsonb;
  v_allowed text[] := array[
    'team_search', 'season', 'season_auto', 'sync_enabled', 'live_interval_seconds', 'stats_interval_seconds',
    'prematch_interval_seconds', 'schedule_interval_minutes', 'matchday_schedule_interval_minutes',
    'standings_interval_minutes', 'leagues_interval_hours', 'squad_interval_hours', 'daily_request_budget',
    'request_reserve', 'feed_card_enabled', 'feed_prematch_minutes', 'feed_postmatch_minutes', 'feed_default_view',
    'feed_show_chat_count', 'feed_show_stats', 'feed_allow_hide', 'feed_show_archive', 'logos_enabled',
    'player_photos_enabled', 'rights_note', 'chat_enabled', 'chat_max_length', 'chat_rate_per_minute',
    'chat_duplicate_window_seconds', 'chat_links_allowed', 'chat_blocked_terms', 'chat_open_before_minutes',
    'chat_close_after_minutes', 'chat_retention_days', 'comments_enabled', 'auto_polls_enabled',
    'notifications_enabled', 'reminder_minutes', 'tff_quota_reserve', 'tff_next_week_interval_hours', 'tff_auto_week'];
  k text;
  s public.sports_settings;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'invalid_payload' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any (v_allowed)) then
      raise exception 'sports_setting_not_allowed' using errcode = '22023', detail = k;
    end if;
  end loop;

  select to_jsonb(x) into v_before from public.sports_settings x where id = 1;
  select * into s from jsonb_populate_record(
           (select x from public.sports_settings x where x.id = 1),
           p_patch);

  update public.sports_settings set
    team_search = s.team_search, season = s.season, season_auto = s.season_auto, sync_enabled = s.sync_enabled,
    live_interval_seconds = s.live_interval_seconds, stats_interval_seconds = s.stats_interval_seconds,
    prematch_interval_seconds = s.prematch_interval_seconds, schedule_interval_minutes = s.schedule_interval_minutes,
    matchday_schedule_interval_minutes = s.matchday_schedule_interval_minutes,
    standings_interval_minutes = s.standings_interval_minutes, leagues_interval_hours = s.leagues_interval_hours,
    squad_interval_hours = s.squad_interval_hours, daily_request_budget = s.daily_request_budget,
    request_reserve = s.request_reserve, feed_card_enabled = s.feed_card_enabled,
    feed_prematch_minutes = s.feed_prematch_minutes, feed_postmatch_minutes = s.feed_postmatch_minutes,
    feed_default_view = s.feed_default_view, feed_show_chat_count = s.feed_show_chat_count,
    feed_show_stats = s.feed_show_stats, feed_allow_hide = s.feed_allow_hide, feed_show_archive = s.feed_show_archive,
    logos_enabled = s.logos_enabled, player_photos_enabled = s.player_photos_enabled, rights_note = s.rights_note,
    chat_enabled = s.chat_enabled, chat_max_length = s.chat_max_length, chat_rate_per_minute = s.chat_rate_per_minute,
    chat_duplicate_window_seconds = s.chat_duplicate_window_seconds, chat_links_allowed = s.chat_links_allowed,
    chat_blocked_terms = s.chat_blocked_terms, chat_open_before_minutes = s.chat_open_before_minutes,
    chat_close_after_minutes = s.chat_close_after_minutes, chat_retention_days = s.chat_retention_days,
    comments_enabled = s.comments_enabled, auto_polls_enabled = s.auto_polls_enabled,
    notifications_enabled = s.notifications_enabled, reminder_minutes = s.reminder_minutes,
    tff_quota_reserve = s.tff_quota_reserve,
    tff_next_week_interval_hours = s.tff_next_week_interval_hours,
    tff_auto_week = s.tff_auto_week,
    updated_at = now(), updated_by = v_uid
  where id = 1;

  perform public.sports_audit(v_uid, 'settings_updated', 'settings', '1', v_reason,
                              (select jsonb_object_agg(key, v_before -> key) from jsonb_object_keys(p_patch) key), p_patch);
  perform public.sports_broadcast(null, 'settings');
  return public.sports_admin_settings_get();
end;
$$;

-- ---------------------------------------------------------------------------
-- 9. Görünümlerde sağlayıcı bilgisi ve atıf
-- ---------------------------------------------------------------------------
create or replace function public.sports_fixture_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', f.id,
    'uid', f.uid,
    'is_test', f.is_test,
    'provider', f.provider,
    'source_fixture_id', f.source_fixture_id,
    'league', jsonb_build_object('id', f.league_id, 'name', f.league_name, 'type', f.league_type,
                                 'country', f.league_country, 'season', f.season, 'round', f.round,
                                 'logo', case when s.logos_enabled then f.league_logo end),
    'kickoff_at', f.kickoff_at,
    'venue', jsonb_build_object('name', f.venue_name, 'city', f.venue_city),
    'referee', f.referee,
    'status', jsonb_build_object('short', f.status_short, 'long', f.status_long, 'elapsed', f.elapsed,
                                 'extra', f.status_extra, 'phase', f.phase,
                                 'is_live', public.sports_phase_is_live(f.phase),
                                 'is_finished', public.sports_phase_is_finished(f.phase)),
    'primary_side', f.primary_side,
    'home', jsonb_build_object('id', f.home_team_id, 'name', f.home_name,
                               'logo', case when s.logos_enabled then f.home_logo end),
    'away', jsonb_build_object('id', f.away_team_id, 'name', f.away_name,
                               'logo', case when s.logos_enabled then f.away_logo end),
    'goals', jsonb_build_object('home', f.goals_home, 'away', f.goals_away),
    'score', jsonb_build_object(
      'halftime', jsonb_build_object('home', f.ht_home, 'away', f.ht_away),
      'fulltime', jsonb_build_object('home', f.ft_home, 'away', f.ft_away),
      'extratime', jsonb_build_object('home', f.et_home, 'away', f.et_away),
      'penalty', jsonb_build_object('home', f.pen_home, 'away', f.pen_away)),
    'lineups_available', f.lineups_available_at is not null,
    'synced', jsonb_build_object('fixture', f.fixture_synced_at, 'events', f.events_synced_at,
                                 'stats', f.stats_synced_at, 'lineups', f.lineups_synced_at,
                                 'players', f.players_synced_at),
    'data_age_seconds', case when f.fixture_synced_at is null then null
                             else extract(epoch from now() - f.fixture_synced_at)::integer end,
    'live_started_at', f.live_started_at,
    'finished_at', f.finished_seen_at,
    'final_verified', f.final_verified_at is not null,
    'chat_state', f.chat_state,
    'comments_locked', f.comments_locked
  )
  from public.sports_fixtures f
  cross join public.sports_settings s
  where f.id = p_id and s.id = 1
$$;

create or replace function public.sports_fixture_detail(p_fixture bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.sports_settings;
  v_f public.sports_fixtures;
  v_cov jsonb;
begin
  if not public.sports_fixture_visible(p_fixture) then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  select * into s from public.sports_settings where id = 1;
  select * into v_f from public.sports_fixtures where id = p_fixture;
  select coverage into v_cov from public.sports_competitions where league_id = v_f.league_id and season = v_f.season;

  return jsonb_build_object(
    'fixture', public.sports_fixture_json(p_fixture),
    'last_event', public.sports_last_key_event(p_fixture),
    'coverage', coalesce(v_cov, '{}'::jsonb),
    'available', jsonb_build_object(
      'events', exists (select 1 from public.sports_fixture_events where fixture_id = p_fixture and status = 'active'),
      'stats', exists (select 1 from public.sports_fixture_statistics where fixture_id = p_fixture),
      'lineups', exists (select 1 from public.sports_fixture_lineups where fixture_id = p_fixture),
      'players', exists (select 1 from public.sports_fixture_players where fixture_id = p_fixture),
      'snapshots', exists (select 1 from public.sports_fixture_stat_snapshots where fixture_id = p_fixture)),
    'chat', public.sports_chat_summary(p_fixture),
    'pinned', v_f.chat_pinned,
    'rights', jsonb_build_object('logos', s.logos_enabled, 'player_photos', s.player_photos_enabled),
    'attribution', 'Veri: ' || public.sports_provider_label(coalesce(v_f.provider, s.provider))
  );
end;
$$;

create or replace function public.sports_center()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.sports_settings;
  v_next bigint;
  v_last bigint;
  v_live bigint;
  v_row jsonb;
begin
  select * into s from public.sports_settings where id = 1;
  select id into v_live from public.sports_fixtures
   where not hidden and not is_test and public.sports_phase_is_live(phase) order by kickoff_at desc limit 1;
  select id into v_next from public.sports_fixtures
   where not hidden and not is_test and phase = 'scheduled' and kickoff_at > now() - interval '3 hours'
   order by kickoff_at limit 1;
  select id into v_last from public.sports_fixtures
   where not hidden and not is_test and public.sports_phase_is_finished(phase) order by kickoff_at desc limit 1;

  select jsonb_build_object('league_id', x.league_id, 'season', x.season, 'league_name', c.name, 'rank', x.rank,
                            'points', x.points, 'played', public.sports_int(x.all_stats ->> 'played'),
                            'goals_diff', x.goals_diff, 'form', x.form)
    into v_row
    from public.sports_standings x
    join public.sports_competitions c on c.league_id = x.league_id and c.season = x.season
   where x.team_id = s.team_id and c.is_current and c.type = 'League'
   order by c.priority limit 1;

  return jsonb_build_object(
    'configured', s.team_id is not null,
    'team', (select jsonb_build_object('id', t.id, 'name', t.name, 'logo', case when s.logos_enabled then t.logo_url end,
                                       'venue', t.venue ->> 'name')
               from public.sports_teams t where t.id = s.team_id),
    'season', s.season,
    'live', case when v_live is not null then public.sports_fixture_json(v_live) end,
    'next', case when v_next is not null then public.sports_fixture_json(v_next) end,
    'last', case when v_last is not null then public.sports_fixture_json(v_last) end,
    'upcoming', public.sports_fixtures_list('upcoming', 6, 0, null),
    'results', public.sports_fixtures_list('results', 6, 0, null),
    'standing', v_row,
    'competitions', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.league_id, 'season', c.season, 'name', c.name, 'type', c.type,
                                          'has_standings', coalesce((c.coverage ->> 'standings')::boolean, false))
                       order by c.priority, c.name)
        from public.sports_competitions c where c.is_current and c.is_enabled), '[]'::jsonb),
    'attribution', 'Veri: ' || public.sports_provider_label(s.provider)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. İlk yapılandırma: TFF Süper Lig aktif
-- ---------------------------------------------------------------------------
do $$
declare
  v_team bigint;
begin
  v_team := public.sports_team_resolve('Trabzonspor', 'tff_superlig', 3596);

  update public.sports_settings set
    provider = 'tff_superlig',
    api_base_url = 'https://tff.kkerem.com/',
    schedule_interval_minutes = greatest(schedule_interval_minutes, 30),
    standings_interval_minutes = greatest(standings_interval_minutes, 60),
    team_id = coalesce(team_id, v_team),
    team_verified_at = coalesce(team_verified_at, now()),
    health = case when api_key_present then health else 'unconfigured' end,
    /* İlk TFF çalışmasında fikstür ve puan cetveli hemen çekilsin; sonraki
       uygulamalarda mevcut senkron durumu korunur. */
    last_schedule_sync_at = case when tff_week is null then null else last_schedule_sync_at end,
    last_standings_sync_at = case when tff_week is null then null else last_standings_sync_at end,
    tff_next_week_sync_at = case when tff_week is null then null else tff_next_week_sync_at end,
    updated_at = now()
  where id = 1;
end $$;

-- Yeni kurulumlarda varsayılan sağlayıcı TFF.
alter table public.sports_settings alter column provider set default 'tff_superlig';
alter table public.sports_settings alter column api_base_url set default 'https://tff.kkerem.com/';
alter table public.sports_settings alter column schedule_interval_minutes set default 30;
alter table public.sports_settings alter column standings_interval_minutes set default 60;

-- Fonksiyon yetkileri: yeni public RPC'ler yalnızca service_role.
do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (
       'sports_team_key', 'sports_team_uid', 'sports_tff_phase', 'sports_tff_status_short',
       'sports_provider_label')
  loop
    execute format('grant execute on function %s to service_role', fn.sig);
  end loop;
end $$;

grant execute on function public.sports_admin_provider_set(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Güvenli kimlik aralığına geçiş
-- 0239'un ilk sürümü 60 bit takım kimliği üretmişti. JavaScript 2^53 üzerinde
-- hassasiyet kaybettiği için bu kimlikler 52 bit deterministik kimliklere
-- taşınır; referans veren tüm spor tabloları birlikte güncellenir.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_new bigint;
begin
  for r in select * from public.sports_teams where id > 9007199254740991 order by id loop
    v_new := public.sports_team_uid(public.sports_team_key(r.name));
    while exists (select 1 from public.sports_teams t where t.id = v_new) loop
      v_new := v_new + 1;
    end loop;

    insert into public.sports_teams (id, name, code, country, logo_url, founded, national, venue, updated_at)
    values (v_new, r.name, r.code, r.country, r.logo_url, r.founded, r.national, r.venue, coalesce(r.updated_at, now()));

    update public.sports_fixtures set home_team_id = v_new where home_team_id = r.id;
    update public.sports_fixtures set away_team_id = v_new where away_team_id = r.id;
    update public.sports_standings set team_id = v_new where team_id = r.id;
    update public.sports_team_provider_ids set team_id = v_new where team_id = r.id;
    update public.sports_fixture_events set team_id = v_new where team_id = r.id;
    update public.sports_fixture_lineups set team_id = v_new where team_id = r.id;
    update public.sports_fixture_players set team_id = v_new where team_id = r.id;
    update public.sports_fixture_statistics set team_id = v_new where team_id = r.id;
    update public.sports_squads set team_id = v_new where team_id = r.id;
    update public.sports_team_statistics set team_id = v_new where team_id = r.id;
    update public.sports_settings set team_id = v_new where team_id = r.id;

    delete from public.sports_teams where id = r.id;
  end loop;
end $$;
