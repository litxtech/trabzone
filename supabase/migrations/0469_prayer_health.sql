-- 0469 — Ezan Vakitleri sağlık modülü
--
-- ADMIN_NAV'a eklenen "Ezan Sesleri" bölümünün health_modules kataloğu
-- karşılığı (0455/0456 hizalama kuralı). Üç kontrol:
--   • prayer-api      → AlAdhan çağrılarının son 24 saatteki hata oranı
--   • prayer-cache    → içinde bulunulan ayın önbellek kaydı var mı
--   • prayer-default  → admin varsayılan sesi aktif ve mevcut mu

insert into public.health_modules (key, label_tr, description_tr, icon, criticality, sort_order) values
  ('prayer', 'Ezan Vakitleri', 'Namaz vakti API önbelleği, ses kütüphanesi ve varsayılan ses', 'alarm-outline', 'medium', 145)
on conflict (key) do nothing;

insert into public.health_checks (module_key, key, label_tr, description_tr, severity, check_sql, interval_minutes) values

('prayer','prayer-api-errors','AlAdhan API sağlıklı',
 'Son 24 saatte prayer-times çağrılarının yarısından fazlası hatalı mı? (prayer_api_log)',
 'warning',
 $sql$select
   coalesce((
     select count(*) filter (where not ok) * 2 > count(*)
       from public.prayer_api_log
      where created_at > now() - interval '24 hours'
        and fn = 'aladhan.calendar'
   ), false) as ok,
   'son24s=' || coalesce((
     select count(*) || ' istek, ' || count(*) filter (where not ok) || ' hata'
       from public.prayer_api_log
      where created_at > now() - interval '24 hours'
        and fn = 'aladhan.calendar'
   ), 'istek yok') as detail$sql$,
 60),

('prayer','prayer-cache-current','Ay takvimi önbellekte',
 'İçinde bulunulan ay için prayer_time_cache kaydı var mı? Yoksa ilk istek AlAdhan''a gider.',
 'info',
 $sql$select exists(
   select 1 from public.prayer_time_cache
    where year = extract(year from now())::smallint
      and month = extract(month from now())::smallint
 ) as ok,
 'kayıt=' || coalesce((
   select count(*)::text from public.prayer_time_cache
    where year = extract(year from now())::smallint
      and month = extract(month from now())::smallint
 ), '0') as detail$sql$,
 120),

('prayer','prayer-default-sound','Varsayılan ezan sesi geçerli',
 'prayer_settings.default_sound_id aktif bir prayer_audio kaydına işaret ediyor mu?',
 'warning',
 $sql$select coalesce((
   select case
            when s.default_sound_id is null then true
            else exists(
              select 1 from public.prayer_audio a
               where a.id = s.default_sound_id and a.is_active
            )
          end
     from public.prayer_settings s
    where s.id = 1
 ), true) as ok,
   'varsayılan=' || coalesce((
     select a.title from public.prayer_settings st
       join public.prayer_audio a on a.id = st.default_sound_id
      where st.id = 1
   ), 'yok') as detail$sql$,
 120)
on conflict (module_key, key) do nothing;
