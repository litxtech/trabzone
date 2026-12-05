-- ---------------------------------------------------------------------------
-- 0384 — Abonelik: yeni kullanıcılara deneme hakkı verilmez
--
-- 0247'de kayıt olan her kullanıcıya 14 günlük deneme tanımlanıyordu
-- (handle_new_user → trial_started_at/trial_ends_at/supporter_expires_at).
-- Artık deneme dönemi kaldırıldı: yeni hesaplar bu alanlar boş doğar ve
-- özellikler abonelik olmadan açılmaz.
--
-- Mevcut deneme kullanıcıları BİLİNÇLİ olarak korunur: trial_ends_at
-- dolana kadar destekçi kalırlar, sonra supporter_refresh_entitlement
-- hesapları otomatik düşürür. Deneme hatırlatma cron'u
-- (supporter-trial-notices) kalan denemeler için çalışmaya devam eder.
-- ---------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
  v_first    text;
  v_last     text;
  v_birth    text;
  v_date     date;
begin
  -- A verified, available username is claimed afterwards through
  -- complete_registration(); the placeholder only satisfies NOT NULL/UNIQUE.
  v_username := 'u_' || substr(replace(new.id::text, '-', ''), 1, 10);
  v_first    := coalesce(nullif(trim(new.raw_user_meta_data ->> 'first_name'), ''), 'Trabzone');
  v_last     := coalesce(nullif(trim(new.raw_user_meta_data ->> 'last_name'), ''), 'Üyesi');

  insert into public.profiles (id, username, first_name, last_name)
  values (new.id, v_username, v_first, v_last);

  insert into public.profile_private (user_id) values (new.id);
  insert into public.profile_settings (user_id) values (new.id);
  insert into public.user_preferences (user_id) values (new.id);

  insert into public.user_role_assignments (user_id, role_key)
  values (new.id, 'user')
  on conflict do nothing;

  -- Kayıt formunda beyan edilen doğum tarihi varsa yaş kaydı burada kurulur.
  -- 13 yaş altı beyanlar `age_below_minimum` ile kaydı reddeder.
  v_birth := nullif(trim(coalesce(new.raw_user_meta_data ->> 'birth_date', '')), '');
  if v_birth is not null then
    begin
      v_date := v_birth::date;
    exception when others then
      v_date := null;
    end;

    if v_date is not null then
      perform public.safety_apply_birth_date(new.id, v_date, 'signup');
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
