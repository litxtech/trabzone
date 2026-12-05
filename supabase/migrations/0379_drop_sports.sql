-- 0379: Trabzonspor Maç Arenası özelliğinin tamamen kaldırılması
--
-- Özellik kullanılmıyor; sports-sync cron'u (15 sn'de bir) ve edge
-- function'ları kaldırıldı, feed.match_center flag'i kapatıldı. Bu migration
-- geriye kalan şema kalıntılarını temizler: 35 sports_* tablosu ve tüm
-- sports_* RPC fonksiyonları. Veriler zaten truncate edilmişti.

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'sports%'
  loop
    execute format('drop function %s cascade', r.sig);
  end loop;

  for r in
    select c.oid::regclass as name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname like 'sports%'
  loop
    execute format('drop table %s cascade', r.name);
  end loop;
end $$;
