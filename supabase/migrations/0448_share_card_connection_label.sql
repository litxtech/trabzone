-- 0448: Share card'daki "takipçi" sayacını "bağlantı" terminolojisine çevirir.
-- _share_card_legacy gövdesindeki concat metni yerinde yamalanır (fonksiyon
-- büyük olduğu için CREATE OR REPLACE yerine def patch — 0446 yaklaşımı).

do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid)
    into v_def
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = '_share_card_legacy'
     and pg_get_functiondef(p.oid) like '% takipçi · %';

  if v_def is not null then
    v_def := replace(v_def, ' takipçi · ', ' bağlantı · ');
    execute v_def;
  end if;
end $$;
