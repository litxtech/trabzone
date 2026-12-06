-- 0449: Admin/yetkili moderasyon bildirimlerinde aktör artık kişisel hesap değil.
-- tz_notify(target, actor, ...) çağrılarında admin uuid'si (v_uid / auth.uid())
-- null'a çevrilir; istemci aktörsüz güvenlik bildirimlerini "Trabzone Review"
-- olarak gösterir. Denetim kayıtlarındaki (audit) gerçek admin kimliği korunur.

do $$
declare
  v_fn  text;
  v_def text;
begin
  foreach v_fn in array array[
    'admin_content_action',
    'admin_content_moderate',
    'admin_assign_role',
    'admin_order_action',
    'market_admin_moderate_listing',
    'market_admin_remove_media',
    'ride_admin_request_action',
    'ride_admin_review_moderate'
  ]
  loop
    select pg_get_functiondef(p.oid)
      into v_def
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname = v_fn;

    if v_def is null then
      continue;
    end if;

    -- tz_notify(<hedef>, <admin uid>, ...) -> tz_notify(<hedef>, null, ...)
    v_def := regexp_replace(
      v_def,
      'tz_notify\(\s*((?:v_|p_)[a-z_.]+)\s*,\s*(v_uid|auth\.uid\(\))\s*,',
      'tz_notify(\1, null,',
      'g'
    );

    execute v_def;
  end loop;
end $$;
