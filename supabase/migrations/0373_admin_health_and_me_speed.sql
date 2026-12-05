-- Yönetim paneli performans düzeltmeleri.
--
-- 1) admin_system_health: storage.objects (12k+ satır) üç kez taranıyordu —
--    toplam sayım + toplam boyut + her bucket için ayrı correlated alt sorgular.
--    Ölçülen ortalama ~2,2 sn. Tek GROUP BY taramasına indirgenir; çıktı şeması
--    birebir korunur.
--
-- 2) admin_me: admin_permissions'ın 94 satırının her birinde ayrı ayrı
--    has_permission() çağrılıyordu (~83 ms). Oturum/super_admin kontrolü bir
--    kez yapılır, izinler tek join'le toplanır. Davranış aynıdır: iptal edilmiş
--    oturum → izin yok; super_admin → tüm kodlar; diğer → rol eşleşmesi.

create or replace function public.admin_system_health()
returns jsonb
language plpgsql
stable security definer
set search_path = 'public'
as $function$
declare
  v_storage jsonb;
begin
  perform public.tz_admin_require('system.view');

  -- storage.objects tek tarama: toplamlar ve bucket kırılımı aynı sonuçtan
  -- türetilir (eski sürüm her bucket için tabloyu yeniden tarıyordu).
  with obj as (
    select o.bucket_id,
           count(*)::bigint as objects,
           coalesce(sum(coalesce(nullif(o.metadata ->> 'size', '')::bigint, 0)), 0)::bigint as size_bytes
      from storage.objects o
     group by o.bucket_id
  )
  select jsonb_build_object(
           'size_bytes', coalesce(sum(s.size_bytes), 0),
           'objects', coalesce(sum(s.objects), 0),
           'buckets', coalesce(jsonb_agg(s.bucket_row order by s.bucket_row ->> 'bucket_id'), '[]'::jsonb)
         )
    into v_storage
    from (
      select coalesce(obj.objects, 0) as objects,
             coalesce(obj.size_bytes, 0) as size_bytes,
             jsonb_build_object(
               'bucket_id', b.id,
               'objects', coalesce(obj.objects, 0),
               'size_bytes', coalesce(obj.size_bytes, 0)
             ) as bucket_row
        from storage.buckets b
        left join obj on obj.bucket_id = b.id
    ) s;

  return jsonb_build_object(
    'database', jsonb_build_object(
      'size_bytes', pg_database_size(current_database()),
      'tables', (select count(*) from information_schema.tables where table_schema = 'public'),
      'server_time', now()
    ),
    'storage', v_storage,
    'errors', jsonb_build_object(
      'open', (select count(*) from public.system_errors where resolved_at is null),
      'last_24h', (select count(*) from public.system_errors where occurred_at > now() - interval '24 hours'),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', e.id,
          'severity', e.severity,
          'source', e.source,
          'error_code', e.error_code,
          'message', e.message_safe,
          'occurred_at', e.occurred_at,
          'resolved_at', e.resolved_at
        ) order by e.occurred_at desc)
        from (select * from public.system_errors order by occurred_at desc limit 20) e
      ), '[]'::jsonb)
    ),
    'reels', jsonb_build_object(
      'processing', (select count(*) from public.reels where status not in ('ready')),
      'failed_24h', (select count(*) from public.reels where status not in ('ready') and created_at > now() - interval '24 hours'),
      'ready', (select count(*) from public.reels where status = 'ready')
    ),
    'integrations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', i.key,
        'label', i.label_tr,
        'status', i.status,
        'detail', i.detail_safe,
        'last_checked_at', i.last_checked_at
      ) order by i.label_tr)
      from public.integration_status i
    ), '[]'::jsonb),
    'counts', jsonb_build_object(
      'profiles', (select count(*) from public.profiles),
      'posts', (select count(*) from public.posts),
      'reels', (select count(*) from public.reels),
      'stories', (select count(*) from public.stories),
      'messages', (select count(*) from public.messages where deleted_at is null),
      'listings', (select count(*) from public.marketplace_listings),
      'orders', (select count(*) from public.marketplace_orders),
      'notifications', (select count(*) from public.notifications),
      'audit_logs', (select count(*) from public.admin_audit_logs)
    ),
    'app_versions', coalesce((
      select jsonb_agg(jsonb_build_object('label', v.label, 'value', v.value) order by v.value desc)
      from (
        select coalesce(nullif(safe_metadata ->> 'app_version', ''), 'Bilinmiyor') as label,
               count(*) as value
        from public.activity_events
        where occurred_at > now() - interval '30 days'
        group by 1
        order by 2 desc
        limit 12
      ) v
    ), '[]'::jsonb),
    'platforms', coalesce((
      select jsonb_agg(jsonb_build_object('label', v.label, 'value', v.value) order by v.value desc)
      from (
        select coalesce(nullif(safe_metadata ->> 'platform', ''), 'Bilinmiyor') as label,
               count(*) as value
        from public.activity_events
        where occurred_at > now() - interval '30 days'
        group by 1
        order by 2 desc
        limit 8
      ) v
    ), '[]'::jsonb)
  );
end;
$function$;

create or replace function public.admin_me()
returns jsonb
language plpgsql
stable security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_uid uuid := auth.uid();
  v_sid text := nullif(auth.jwt() ->> 'session_id', '');
  v_roles text[];
  v_role_names text[];
  v_permissions text[];
  v_display_name text;
begin
  if v_uid is null then
    return jsonb_build_object('is_admin', false);
  end if;

  select p.display_name into v_display_name from public.profiles p where p.id = v_uid;

  select coalesce(array_agg(a.role_key order by a.role_key), array[]::text[])
  into v_roles
  from public.user_role_assignments a
  where a.user_id = v_uid
    and (a.expires_at is null or a.expires_at > now());

  select coalesce(array_agg(r.name order by r.rank desc), array[]::text[])
  into v_role_names
  from public.roles r
  where r.key = any (v_roles);

  -- Eski sürüm has_permission() çağrısını her izin satırında tekrarlıyordu
  -- (94 satır x 3 alt sorgu). Kontroller bir kez yapılır, izinler tek join'le
  -- toplanır; has_permission ile aynı kurallar uygulanır.
  if v_sid is not null and exists (
    select 1 from public.admin_sessions s
    where s.session_id = v_sid and s.revoked_at is not null
  ) then
    v_permissions := array[]::text[];
  elsif 'super_admin' = any (v_roles) then
    select coalesce(array_agg(p.code order by p.code), array[]::text[])
    into v_permissions
    from public.admin_permissions p;
  else
    select coalesce(array_agg(p.code order by p.code), array[]::text[])
    into v_permissions
    from public.admin_permissions p
    where exists (
      select 1
      from public.user_role_assignments a
      join public.admin_role_permissions rp on rp.role_key = a.role_key
      where a.user_id = v_uid
        and (a.expires_at is null or a.expires_at > now())
        and rp.permission_code = p.code
    );
  end if;

  return jsonb_build_object(
    'is_admin', coalesce(array_length(v_permissions, 1), 0) > 0,
    'user_id', v_uid,
    'display_name', v_display_name,
    'roles', to_jsonb(coalesce(v_roles, array[]::text[])),
    'role_names', to_jsonb(coalesce(v_role_names, array[]::text[])),
    'permissions', to_jsonb(coalesce(v_permissions, array[]::text[]))
  );
end;
$function$;
