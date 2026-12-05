-- 0357: Uygulama içi kartla ödeme için özellik bayrağı.
-- payments.card kapalıyken "Kartla ödeme" seçeneği arayüzden sessizce
-- kaldırılır; ödeme kullanıcılar arasında (yolculukta) yapılır. Bayrak
-- sunucu tarafında da zorlanır: ride_card_payments_enabled() bayrağı
-- kontrol eder, böylece kartlı rezervasyon RPC ile de engellenir.

insert into public.feature_flags (key, label_tr, description_tr, category, enabled, is_public, critical) values
  ('payments.card', 'Kartla ödeme', 'Uygulama içi kartla ödeme seçeneğini açar/kapatır. Kapalıyken ödeme kullanıcılar arasında yapılır; seçenek kullanıcıya gösterilmez.', 'payments', true, true, false)
on conflict (key) do update
  set label_tr = excluded.label_tr,
      description_tr = excluded.description_tr,
      category = excluded.category,
      is_public = excluded.is_public,
      critical = excluded.critical;

-- Bayrak kapalıyken kartlı ödeme sunucuda da kapalı sayılır.
create or replace function public.ride_card_payments_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select enabled from public.feature_flags where key = 'payments.card'), true)
         and coalesce((select (value #>> '{}')::boolean from public.app_settings
                        where key = 'ride.card_payments_enabled'), false)
$$;
