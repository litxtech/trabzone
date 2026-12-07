-- ---------------------------------------------------------------------------
-- 0457 — Health trend/risk kontrolleri
--
-- Eşik kontrolleri "şu an bozuk mu"yu yakalar; bunlar "bozulmak üzere mi"
-- sinyalini verir. Hepsi health_check_runs / system_errors / client_errors
-- geçmiş verisinden beslenir — yeni tablo yok, maliyet sıfır.
--
--   consecutive-failures : aynı check son 3 çalıştırmada üst üste fail
--   error-rate-trend      : sistem hatası hızı son 6s vs önceki 6s
--   client-error-trend    : yeni istemci hata imzası patlaması
--   db-size-trend         : DB büyüme hızı (0455'teki db-size check'inin
--                           'ham=NNN B' detayı parse edilir)
--   check-duration-trend  : kontrollerin ortalama çalışma süresi uzuyor mu
-- ---------------------------------------------------------------------------

-- db-size check'ine ham byte detayı ekle (trend parse'ı için)
update public.health_checks
   set check_sql = $sql$select
  pg_database_size(current_database()) < 10::bigint * 1024 * 1024 * 1024 as ok,
  'boyut=' || pg_size_pretty(pg_database_size(current_database()))
    || ' ham=' || pg_database_size(current_database()) || ' B' as detail$sql$,
       description_tr = 'pg_database_size 10 GB altında mı? (ham byte detayı trend kontrolü için)'
 where module_key = 'system' and key = 'db-size';

insert into public.health_checks (module_key, key, label_tr, description_tr, severity, check_sql, interval_minutes) values

('system','consecutive-failures','Kalıcı kontrol hatası yok',
 'Aynı kontrol son 3 çalıştırmada üst üste başarısız mı? Tek seferlik hatayla kalıcı sorunu ayırır. Yalnızca warning/critical kontroller sayılır.',
 'warning',
 $sql$with ranked as (
  select r.check_id, r.ok, c.key as check_key,
         row_number() over (partition by r.check_id order by r.ran_at desc) as rn
    from public.health_check_runs r
    join public.health_checks c on c.id = r.check_id
   where r.ran_at > now() - interval '24 hours'
     and c.severity in ('warning','critical')
     and c.key <> 'consecutive-failures'
),
streaks as (
  select check_id, max(check_key) as check_key
    from ranked
   where rn <= 3
   group by check_id
  having count(*) = 3 and bool_and(not ok)
)
select
  not exists (select 1 from streaks) as ok,
  'ust_uste_fail=' || (select count(*) from streaks)
    || coalesce(' [' || (select string_agg(check_key, ', ' order by check_key) from streaks) || ']', '') as detail$sql$,
 30),

('system','error-rate-trend','Sistem hata hızı artmıyor',
 'Son 6 saatteki sistem hatası sayısı, önceki 6 saatin 2 katını ve 5 hatayı aşıyor mu?',
 'warning',
 $sql$with w as (
  select
    count(*) filter (where occurred_at > now() - interval '6 hours') as last6,
    count(*) filter (where occurred_at
      between now() - interval '12 hours' and now() - interval '6 hours') as prev6
    from public.system_errors
)
select
  last6 <= greatest(5, prev6 * 2) as ok,
  'son6s=' || last6 || ', onceki6s=' || prev6
    || case when last6 > greatest(5, prev6 * 2) then ' - ARTAN TREND' else '' end as detail
from w$sql$,
 30),

('system','client-error-trend','Yeni istemci hatası patlaması yok',
 'Son 24 saatte ilk kez görülen hata imzası sayısı, önceki 24 saatin 2 katını ve 10 imzayı aşıyor mu?',
 'warning',
 $sql$with w as (
  select
    count(*) filter (where first_at > now() - interval '24 hours') as last24,
    count(*) filter (where first_at
      between now() - interval '48 hours' and now() - interval '24 hours') as prev24
    from public.client_errors
)
select
  last24 <= greatest(10, prev24 * 2) as ok,
  'yeni_imza_24s=' || last24 || ', onceki24s=' || prev24
    || case when last24 > greatest(10, prev24 * 2) then ' - ARTAN TREND' else '' end as detail
from w$sql$,
 60),

('system','db-size-trend','Veritabanı büyüme hızı normal',
 'Son ~7 gündeki DB büyümesi %20 altında mı? En az 3 günlük örnek geçmişi yoksa "yetersiz veri" sayılır, hata vermez.',
 'warning',
 $sql$with samples as (
  select r.ran_at,
         substring(r.detail from 'ham=([0-9]+)')::bigint as bytes
    from public.health_check_runs r
    join public.health_checks c on c.id = r.check_id
   where c.key = 'db-size' and r.ok and r.detail like '%ham=%'
     and r.ran_at > now() - interval '8 days'
),
agg as (
  select count(*) as n,
         min(ran_at) as first_at,
         max(ran_at) as last_at,
         (array_agg(bytes order by ran_at asc))[1]  as oldest,
         (array_agg(bytes order by ran_at desc))[1] as latest
    from samples
)
select
  case
    when n < 48 or last_at - first_at < interval '72 hours' then true
    else (latest - oldest)::numeric / nullif(oldest, 0) < 0.20
  end as ok,
  case
    when n < 2 then 'ornek_yok'
    else 'ornek=' || n
      || ', ilk=' || pg_size_pretty(oldest) || ' (' || to_char(first_at at time zone 'Europe/Istanbul', 'DD.MM') || ')'
      || ', son=' || pg_size_pretty(latest)
      || ', artis=' || round(((latest - oldest)::numeric / nullif(oldest, 0)) * 100, 1) || '%'
      || case when n < 48 or last_at - first_at < interval '72 hours'
              then ' (yetersiz gecmis - degerlendirilmedi)' else '' end
  end as detail
from agg$sql$,
 360),

('system','check-duration-trend','Kontrol süreleri stabil',
 'Son 6 saatin ortalama kontrol süresi 300ms üstünde ve önceki 6 saatin 2 katını aşıyor mu? Yavaşlayan sorgular erken sinyal verir.',
 'info',
 $sql$with w as (
  select
    avg(duration_ms) filter (where ran_at > now() - interval '6 hours') as last6,
    avg(duration_ms) filter (where ran_at
      between now() - interval '12 hours' and now() - interval '6 hours') as prev6
    from public.health_check_runs
   where ran_at > now() - interval '12 hours' and duration_ms is not null
)
select
  coalesce(last6, 0) <= greatest(300, coalesce(prev6, 0) * 2) as ok,
  'ort6s=' || round(coalesce(last6, 0)) || 'ms'
    || ', onceki6s=' || round(coalesce(prev6, 0)) || 'ms'
    || case when coalesce(last6,0) > greatest(300, coalesce(prev6,0) * 2)
            then ' - SURELER UZUYOR' else '' end as detail
from w$sql$,
 60)
on conflict (module_key, key) do nothing;
