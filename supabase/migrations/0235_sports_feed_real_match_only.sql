-- ---------------------------------------------------------------------------
-- 0235 — Feed maç kartı: yalnızca gerçek maç, maçtan 15 dk önce açılır.
--
-- 1) TEST maçları artık Feed kartına hiçbir koşulda girmez. Yönetici
--    simülatörü veri hattını denemeye devam eder (Arena'da görünür), ama
--    feed'e test kartı basılmaz.
-- 2) Pencere 30 dk yerine 15 dk: Trabzonspor'un gerçek maçı olduğunda kart
--    başlama saatinden 15 dakika önce Feed'de görünür ve geri sayım işler.
-- 3) Kart henüz açılmamışken istemci `next_open_at` ile tam açılış anına
--    tazeleme kurar; kart dakika kaybetmeden görünür.
-- ---------------------------------------------------------------------------

alter table public.sports_settings
  alter column feed_prematch_minutes set default 15;

update public.sports_settings
   set feed_prematch_minutes = 15,
       updated_at = now()
 where id = 1;

-- `p_include_test` geriye dönük uyumluluk için duruyor ama yok sayılır:
-- eski istemci sürümleri `true` gönderse bile feed'de test kartı çıkmaz.
create or replace function public.sports_featured_fixture_id(p_include_test boolean default false)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  with s as (select * from public.sports_settings where id = 1),
  c as (
    select f.*,
           case
             when f.feature_state = 'pinned' then 0
             -- Takılı kalan "canlı" kayıt (sağlayıcı senkronu durduğunda maç
             -- günlerce 2H kalabiliyor) Feed kartını rehin almasın.
             when public.sports_phase_is_live(f.phase)
                  and f.kickoff_at > now() - interval '4 hours' then 1
             when f.phase = 'scheduled'
                  and f.kickoff_at <= now() + make_interval(mins => (select feed_prematch_minutes from s))
                  and f.kickoff_at > now() - interval '3 hours' then 2
             when f.phase in ('postponed', 'cancelled', 'abandoned')
                  and f.kickoff_at <= now() + make_interval(mins => (select feed_prematch_minutes from s))
                  and f.kickoff_at > now() - make_interval(mins => (select feed_postmatch_minutes from s) + 180) then 3
             when public.sports_phase_is_finished(f.phase)
                  and f.finished_seen_at > now() - make_interval(mins => (select feed_postmatch_minutes from s))
                  and f.kickoff_at > now() - make_interval(mins => (select feed_postmatch_minutes from s) + 300) then 4
           end as rank
      from public.sports_fixtures f
     where not f.hidden
       and f.feature_state <> 'suppressed'
       -- Feed yalnızca gerçek maçları yayınlar.
       and not f.is_test
  )
  select c.id from c
   where c.rank is not null
   order by c.rank, abs(extract(epoch from c.kickoff_at - now()))
   limit 1
$$;

create or replace function public.sports_feed_card(p_include_test boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  s public.sports_settings;
  v_id bigint;
  v_f public.sports_fixtures;
  v_mode text;
  v_stats jsonb;
  v_next_open timestamptz;
begin
  select * into s from public.sports_settings where id = 1;
  if not s.feed_card_enabled then
    return jsonb_build_object('enabled', false, 'fixture', null);
  end if;

  -- Sıradaki maçın kart penceresi: istemci bu ana zamanlayıcı kurar.
  select min(f.kickoff_at - make_interval(mins => s.feed_prematch_minutes))
    into v_next_open
    from public.sports_fixtures f
   where not f.hidden
     and not f.is_test
     and f.feature_state <> 'suppressed'
     and f.phase = 'scheduled'
     and f.kickoff_at > now();

  v_id := public.sports_featured_fixture_id(p_include_test);
  if v_id is null then
    return jsonb_build_object('enabled', true, 'fixture', null, 'next_open_at', v_next_open);
  end if;
  select * into v_f from public.sports_fixtures where id = v_id;
  v_mode := case
    when public.sports_phase_is_live(v_f.phase) then 'live'
    when public.sports_phase_is_finished(v_f.phase) then 'result'
    when v_f.phase in ('postponed', 'cancelled', 'abandoned') then 'status'
    else 'preview' end;

  if s.feed_show_stats and v_mode in ('live', 'result') then
    select jsonb_build_object(
             'home', (select stats from public.sports_fixture_statistics where fixture_id = v_id and team_id = v_f.home_team_id),
             'away', (select stats from public.sports_fixture_statistics where fixture_id = v_id and team_id = v_f.away_team_id),
             'updated_at', v_f.stats_synced_at)
      into v_stats;
  end if;

  return jsonb_build_object(
    'enabled', true,
    'mode', v_mode,
    'settings', jsonb_build_object('default_view', s.feed_default_view, 'show_chat_count', s.feed_show_chat_count,
                                   'show_stats', s.feed_show_stats, 'allow_hide', s.feed_allow_hide),
    'fixture', public.sports_fixture_json(v_id),
    'next_open_at', v_next_open,
    'last_event', public.sports_last_key_event(v_id),
    'stats', v_stats,
    'chat', case when s.feed_show_chat_count then public.sports_chat_summary(v_id) end
  );
end;
$$;

revoke all on function public.sports_feed_card(boolean) from public, anon;
grant execute on function public.sports_feed_card(boolean) to anon, authenticated;
revoke all on function public.sports_featured_fixture_id(boolean) from public, anon;
