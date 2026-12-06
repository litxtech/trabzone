-- 0422: Destek modülü bayrağı + menü öğelerinin modül bağlantıları.
--
-- module.support → Yardım ve Destek merkezi ile Başvurularım'ı açar/kapatır.
-- drawer.menu yapılandırmasındaki (sunucu) öğelere module alanı işlenir;
-- böylece bayrak kapanınca menü satırları da canlı gizlenir:
--   support      → module.support
--   my-requests  → module.support
--   ride-safety  → module.ride (yolculuk modülü kapanınca güvenlik merkezi de gizlenir)

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('module.support', 'Yardım ve Destek', 'Destek merkezi, canlı destek ve Başvurularım sayfalarını açar/kapatır.', 'modules', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

update public.app_settings
set value = jsonb_set(
  value,
  '{items}',
  (
    select jsonb_agg(
      case
        when item ->> 'id' in ('support', 'my-requests') then item || '{"module":"support"}'::jsonb
        when item ->> 'id' = 'ride-safety' then item || '{"module":"ride"}'::jsonb
        else item
      end
      order by ord
    )
    from jsonb_array_elements(value -> 'items') with ordinality as t(item, ord)
  ),
  true
)
where key = 'drawer.menu'
  and value ? 'items';
