-- 0450: tz_checkin_guard ban kalıcılığı düzeltmesi
--
-- 0449'daki guard ihlal anında user_feature_bans satırını yazıp hemen
-- ardından 'checkin_banned' exception fırlatıyordu. Exception handler'ı
-- olmayan plpgsql fonksiyonunda raise, çağıran statement'ın tamamını
-- geri alır — dolayısıyla ban satırı (ve bildirim/kayıt) da siliniyor,
-- ban hiçbir zaman kalıcı olmuyordu.
--
-- Yeni akış:
--   1. Aktif kısıtlama → 'checkin_banned' fırlatılır. Geri alınacak bir
--      yazma yok; statement temiz şekilde reddedilir.
--   2. Pencerede <4 mevcut check-in → sessiz geç.
--   3. Pencerede >=4 (kullanıcı 5. check-in'i deniyor) → ban satırı +
--      bildirim + güvenlik kaydı yazılır ve fonksiyon NORMAL döner.
--      activity_create 5. check-in'i tamamlar, transaction commit olur
--      ve ban kalıcılaşır. Sonraki tüm denemeler aktif-ban kontrolüne
--      takılır. Yani ban, 5. check-in'in hemen ardından devreye girer.
--
-- Ayrıca pg_advisory_xact_lock ile kullanıcı başına serileştirme
-- eklendi: eşzamanlı check-in denemeleri pencere sayımını yanıltamaz.

set search_path = public, extensions;

create or replace function public.tz_checkin_guard(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ban    public.user_feature_bans%rowtype;
  v_recent integer;
  v_prior  integer;
  v_level  integer;
  v_until  timestamptz;
  v_span   text;
  v_body   text;
begin
  -- Aynı kullanıcının eşzamanlı check-in'leri serileşir; aksi halde
  -- paralel istekler pencere sayımını geçip banı atlatabilir.
  perform pg_advisory_xact_lock(hashtextextended(p_uid::text, 0));

  -- Aktif kısıtlama varken her deneme reddedilir; yeni ban üretmez.
  select * into v_ban
    from public.user_feature_bans b
   where b.user_id = p_uid
     and b.feature = 'checkin'
     and b.lifted_at is null
     and (b.banned_until is null or b.banned_until > now())
   order by b.created_at desc
   limit 1;

  if found then
    raise exception 'checkin_banned' using errcode = '42501';
  end if;

  -- Kayan pencere: son 2 dakikada oluşturulan aktivite sayısı.
  select count(*) into v_recent
    from public.activities a
   where a.user_id = p_uid
     and a.created_at > now() - interval '2 minutes';

  -- 5. check-in denemesinde (pencerede 4 kayıt varken) kısıtlama devreye
  -- girer; bu denemenin kendisi geçer, ban commit ile kalıcılaşır.
  if v_recent < 4 then
    return;
  end if;

  -- Kademelendirme: son 90 günde otomatik ceza sayısı.
  -- 0 → 1 saat, 1 → 1 gün, 2 → 30 gün, 3+ → kalıcı.
  select count(*) into v_prior
    from public.user_feature_bans b
   where b.user_id = p_uid
     and b.feature = 'checkin'
     and b.source = 'auto'
     and b.created_at > now() - interval '90 days';

  v_level := least(v_prior + 1, 4);

  v_until := case v_level
    when 1 then now() + interval '1 hour'
    when 2 then now() + interval '1 day'
    when 3 then now() + interval '30 days'
    else null
  end;

  v_span := case v_level
    when 1 then '1 saat'
    when 2 then '1 gün'
    when 3 then '30 gün'
    else 'kalıcı'
  end;

  insert into public.user_feature_bans
    (user_id, feature, level, banned_until, reason, source, evidence)
  values (
    p_uid, 'checkin', v_level, v_until,
    '2 dakika içinde 5 check-in denemesi',
    'auto',
    jsonb_build_object(
      'window_minutes', 2,
      'threshold', 5,
      'recent_count', v_recent,
      'prior_auto_bans_90d', v_prior
    )
  );

  v_body := '2 dakika içinde birden fazla mekânda check-in paylaşmaya çalıştığın '
    || 'için check-in özelliğin ' || v_span
    || case when v_level = 4 then ' olarak kısıtlandı.' else ' süreyle kısıtlandı.' end
    || ' Tekrarında ceza üst kademeye çıkar. Lütfen topluluk kurallarına uy.';

  perform public.tz_notify(
    p_uid, null, 'security',
    'Check-in kısıtlaması', left(v_body, 500),
    'activity', p_uid::text, '/checkin'
  );

  perform public.safety_log_activity(p_uid, 'checkin.banned',
    jsonb_build_object('level', v_level, 'span', v_span), 'system');

  -- Bilinçli olarak raise YOK: ban satırının commit olması için
  -- activity_create'in normal tamamlanması gerekir. Bir sonraki
  -- check-in denemesi yukarıdaki aktif-ban kontrolüne takılır.
  return;
end;
$$;

revoke all on function public.tz_checkin_guard(uuid) from public, anon, authenticated;
