-- Anket yaşam döngüsü duman testi (0309). Tamamı geri alınan işlemde çalışır.
-- Kapsam: erken bitirme, duraklatma/yeniden açma (kalan süre), gizleme,
-- iptal, silme talebi + merkezi onay, sayfa yöneticisi kapsamı, geçersiz
-- geçiş engeli ve denetim kaydı.
begin;

create temp table _t (n serial, name text, ok boolean, detail text) on commit drop;
create temp table _s (k text primary key, v jsonb) on commit drop;

create function pg_temp.as_user(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p, 'role', 'authenticated', 'aal', 'aal2')::text, true);
$$;
create function pg_temp.as_admin() returns void language sql as $$
  select pg_temp.as_user('9716b5e8-f794-4a79-a2f4-0d32f62a60c0');
$$;
create function pg_temp.as_u1() returns void language sql as $$
  select pg_temp.as_user('45640e53-dee5-44d4-a5e4-5ce8cd1140c9');
$$;
create function pg_temp.chk(p_name text, p_ok boolean, p_detail text default null) returns void language sql as $$
  insert into _t (name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail);
$$;
create function pg_temp.sv(p_key text) returns jsonb language sql as $$ select v from _s where k = p_key $$;
create function pg_temp.put(p_key text, p_val jsonb) returns void language sql as $$
  insert into _s (k, v) values (p_key, p_val) on conflict (k) do update set v = excluded.v;
$$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return 'OK';
exception when others then
  return sqlerrm;
end $$;

-- Görünür, TEST olmayan güncel bir maç seç.
select pg_temp.put('fx', to_jsonb(id))
  from public.sports_fixtures
 where not coalesce(is_test, false)
   and not coalesce(hidden, false)
 order by kickoff_at desc nulls last
 limit 1;
select pg_temp.chk('0a test için maç bulundu', pg_temp.sv('fx') is not null);

-- 1. Anket oluştur + oy -------------------------------------------------------
select pg_temp.as_admin();
select public.sports_admin_poll_create(
  (pg_temp.sv('fx') #>> '{}')::bigint,
  'Anket yaşam döngüsü testi?',
  array['Evet', 'Hayır', 'Kararsız'],
  now() + interval '2 hours', false, 'after_vote', 'Smoke: anket testi');
select pg_temp.put('poll', to_jsonb((select id from public.sports_polls
  where fixture_id = (pg_temp.sv('fx') #>> '{}')::bigint and question = 'Anket yaşam döngüsü testi?' limit 1)));
select pg_temp.put('optA', to_jsonb((select id::text from public.sports_poll_options
  where poll_id = (pg_temp.sv('poll') #>> '{}')::uuid order by sort_order limit 1)));
select pg_temp.chk('1a anket oluşturuldu (active)',
  (select status from public.sports_polls where id = (pg_temp.sv('poll') #>> '{}')::uuid) = 'active');

select pg_temp.put('closes0', to_jsonb(closes_at))
  from public.sports_polls where id = (pg_temp.sv('poll') #>> '{}')::uuid;

select pg_temp.as_u1();
select public.sports_poll_vote((pg_temp.sv('poll') #>> '{}')::uuid, (pg_temp.sv('optA') #>> '{}')::uuid);
select pg_temp.chk('1b kullanıcı oy verdi',
  (select total_votes from public.sports_polls where id = (pg_temp.sv('poll') #>> '{}')::uuid) = 1);

-- 2. Duraklat / yeniden aç ----------------------------------------------------
select pg_temp.as_admin();
select public.sports_admin_poll_action((pg_temp.sv('poll') #>> '{}')::uuid, 'pause', 'Smoke: duraklat');
select pg_temp.chk('2a durum paused',
  (select status from public.sports_polls where id = (pg_temp.sv('poll') #>> '{}')::uuid) = 'paused'
  and (select paused_at is not null from public.sports_polls where id = (pg_temp.sv('poll') #>> '{}')::uuid));
select pg_temp.chk('2b duraklatılmış ankete oy verilemez',
  pg_temp.err(format('select public.sports_poll_vote(%L::uuid, %L::uuid)', pg_temp.sv('poll') #>> '{}', pg_temp.sv('optA') #>> '{}')) = 'sports_poll_closed');
select pg_temp.chk('2c pause→pause invalid_transition',
  pg_temp.err(format('select public.sports_admin_poll_action(%L::uuid, %L, %L)',
    pg_temp.sv('poll') #>> '{}', 'pause', 'Smoke: tekrar duraklat')) like '%invalid_transition%');

select pg_temp.as_u1();
select pg_temp.chk('2d duraklatılmış anket listede paused görünür',
  exists (select 1 from jsonb_array_elements(public.sports_polls_list((pg_temp.sv('fx') #>> '{}')::bigint)) j
           where (j ->> 'id')::uuid = (pg_temp.sv('poll') #>> '{}')::uuid and j ->> 'state' = 'paused'));

select pg_temp.as_admin();
-- Test aynı transaction içinde çalıştığı için now() sabittir; duraklama süresini
-- geçmişe çekerek kalan-süre korumasını doğrula.
update public.sports_polls set paused_at = now() - interval '30 minutes'
 where id = (pg_temp.sv('poll') #>> '{}')::uuid;
select public.sports_admin_poll_action((pg_temp.sv('poll') #>> '{}')::uuid, 'resume', 'Smoke: yeniden aç');
select pg_temp.chk('2e durum active, kapanış süresi korunur',
  (select status = 'active' and paused_at is null
     and closes_at > (pg_temp.sv('closes0') #>> '{}')::timestamptz + interval '25 minutes'
     from public.sports_polls where id = (pg_temp.sv('poll') #>> '{}')::uuid));

-- 3. Erken bitirme -------------------------------------------------------------
select public.sports_admin_poll_action((pg_temp.sv('poll') #>> '{}')::uuid, 'end', 'Smoke: erken bitir');
select pg_temp.chk('3a erken bitirme → completed + manual_end',
  (select status = 'completed' and end_reason = 'manual_end' and closed_at is not null
     from public.sports_polls where id = (pg_temp.sv('poll') #>> '{}')::uuid));
select pg_temp.as_u1();
select pg_temp.chk('3b tamamlanan ankete oy verilemez',
  pg_temp.err(format('select public.sports_poll_vote(%L::uuid, %L::uuid)', pg_temp.sv('poll') #>> '{}', pg_temp.sv('optA') #>> '{}')) = 'sports_poll_closed');
select pg_temp.chk('3c completed anket arşivde görünür (state=completed)',
  exists (select 1 from jsonb_array_elements(public.sports_polls_list((pg_temp.sv('fx') #>> '{}')::bigint)) j
           where (j ->> 'id')::uuid = (pg_temp.sv('poll') #>> '{}')::uuid and j ->> 'state' = 'completed'));
select pg_temp.as_admin();
select pg_temp.chk('3d completed ankette geçiş engelli (completed→pause)',
  pg_temp.err(format('select public.sports_admin_poll_action(%L::uuid, %L, %L)',
    pg_temp.sv('poll') #>> '{}', 'pause', 'Smoke: geçersiz')) like '%invalid_transition%');

-- 4. Gizleme / yeniden yayınlama -------------------------------------------------
select pg_temp.as_admin();
select public.sports_admin_poll_create(
  (pg_temp.sv('fx') #>> '{}')::bigint, 'Gizleme testi anketi?',
  array['A', 'B'], null, false, 'after_vote', 'Smoke: gizleme testi');
select pg_temp.put('poll2', to_jsonb((select id from public.sports_polls
  where fixture_id = (pg_temp.sv('fx') #>> '{}')::bigint and question = 'Gizleme testi anketi?' limit 1)));
select public.sports_admin_poll_action((pg_temp.sv('poll2') #>> '{}')::uuid, 'hide', 'Smoke: yayından kaldır');
select pg_temp.as_u1();
select pg_temp.chk('4a gizlenen anket kullanıcı listesinde yok',
  not exists (select 1 from jsonb_array_elements(public.sports_polls_list((pg_temp.sv('fx') #>> '{}')::bigint)) j
               where (j ->> 'id')::uuid = (pg_temp.sv('poll2') #>> '{}')::uuid));
select pg_temp.as_admin();
select public.sports_admin_poll_action((pg_temp.sv('poll2') #>> '{}')::uuid, 'unhide', 'Smoke: yeniden yayınla');
select pg_temp.as_u1();
select pg_temp.chk('4b yeniden yayınlanan anket görünür',
  exists (select 1 from jsonb_array_elements(public.sports_polls_list((pg_temp.sv('fx') #>> '{}')::bigint)) j
           where (j ->> 'id')::uuid = (pg_temp.sv('poll2') #>> '{}')::uuid));

-- 5. İptal -----------------------------------------------------------------------
select pg_temp.as_admin();
select public.sports_admin_poll_action((pg_temp.sv('poll2') #>> '{}')::uuid, 'cancel', 'Smoke: iptal gerekçesi');
select pg_temp.as_u1();
select pg_temp.chk('5a iptal edilen anket listede cancelled, sonuç gizli',
  exists (select 1 from jsonb_array_elements(public.sports_polls_list((pg_temp.sv('fx') #>> '{}')::bigint)) j
           where (j ->> 'id')::uuid = (pg_temp.sv('poll2') #>> '{}')::uuid
             and j ->> 'state' = 'cancelled' and coalesce((j ->> 'results_visible')::boolean, false) = false));
select pg_temp.chk('5b iptal edilen ankete oy verilemez',
  pg_temp.err(format('select public.sports_poll_vote(%L::uuid, %L::uuid)', pg_temp.sv('poll2') #>> '{}',
    (select id::text from public.sports_poll_options where poll_id = (pg_temp.sv('poll2') #>> '{}')::uuid limit 1))) like '%closed%');

-- 6. Silme talebi + merkezi onay ---------------------------------------------------
select pg_temp.as_admin();
select pg_temp.put('dr', to_jsonb(pg_temp.err(format('select public.sports_admin_poll_delete_request(%L::uuid, %L)',
  pg_temp.sv('poll2') #>> '{}', 'Smoke: silme talebi'))));
select pg_temp.chk('6a silme talebi → deletion_requested',
  pg_temp.sv('dr') #>> '{}' = 'OK'
  and (select status = 'deletion_requested' and prev_status = 'cancelled'
     from public.sports_polls where id = (pg_temp.sv('poll2') #>> '{}')::uuid));
select pg_temp.as_u1();
select pg_temp.chk('6b talep sırasında oy verme kapalı',
  pg_temp.err(format('select public.sports_poll_vote(%L::uuid, %L::uuid)', pg_temp.sv('poll2') #>> '{}',
    (select id::text from public.sports_poll_options where poll_id = (pg_temp.sv('poll2') #>> '{}')::uuid limit 1))) like '%closed%');
select pg_temp.as_admin();
select pg_temp.chk('6c onay p_confirm=false reddedilir',
  pg_temp.err(format('select public.sports_admin_poll_delete_review(%L::uuid, %L, %L, false)',
    pg_temp.sv('poll2') #>> '{}', 'approve', 'Smoke: onay')) like '%confirmation_required%');
select pg_temp.put('appr', to_jsonb(pg_temp.err(format('select public.sports_admin_poll_delete_review(%L::uuid, %L, %L, true)',
  pg_temp.sv('poll2') #>> '{}', 'approve', 'Smoke: onay'))));
select pg_temp.chk('6d onay → deleted (soft delete, oylar korunur)',
  pg_temp.sv('appr') #>> '{}' = 'OK'
  and (select status = 'deleted' and deleted_at is not null
     from public.sports_polls where id = (pg_temp.sv('poll2') #>> '{}')::uuid));
select pg_temp.as_u1();
select pg_temp.chk('6e silinen anket kullanıcıya gösterilmez',
  not exists (select 1 from jsonb_array_elements(public.sports_polls_list((pg_temp.sv('fx') #>> '{}')::bigint)) j
               where (j ->> 'id')::uuid = (pg_temp.sv('poll2') #>> '{}')::uuid));

-- 7. Sayfa yöneticisi (page_manager + kapsam) ----------------------------------------
select pg_temp.as_admin();
insert into public.user_role_assignments (user_id, role_key)
values ('45640e53-dee5-44d4-a5e4-5ce8cd1140c9', 'page_manager') on conflict do nothing;
select pg_temp.put('u1name', to_jsonb(username)) from public.profiles
 where id = '45640e53-dee5-44d4-a5e4-5ce8cd1140c9';
select public.sports_admin_poll_scope_set(pg_temp.sv('u1name') #>> '{}', (pg_temp.sv('fx') #>> '{}')::bigint, true, 'Smoke: sayfa yetkisi');
select public.sports_admin_poll_create(
  (pg_temp.sv('fx') #>> '{}')::bigint, 'Sayfa yöneticisi anketi?',
  array['X', 'Y'], now() + interval '1 hour', false, 'after_vote', 'Smoke: sayfa yöneticisi');
select pg_temp.put('poll3', to_jsonb((select id from public.sports_polls
  where fixture_id = (pg_temp.sv('fx') #>> '{}')::bigint and question = 'Sayfa yöneticisi anketi?' limit 1)));

select pg_temp.as_u1();
select pg_temp.put('u1end', to_jsonb(pg_temp.err(format('select public.sports_admin_poll_action(%L::uuid, %L, %L)',
  pg_temp.sv('poll3') #>> '{}', 'end', 'Smoke: sayfa yöneticisi bitirdi'))));
select pg_temp.chk('7b sayfa yöneticisi anketini erken bitirebilir',
  pg_temp.sv('u1end') #>> '{}' = 'OK'
  and (select end_reason = 'manual_end' from public.sports_polls where id = (pg_temp.sv('poll3') #>> '{}')::uuid));
select pg_temp.chk('7c sayfa yöneticisi silemez (onay sports.manage ister)',
  pg_temp.err(format('select public.sports_admin_poll_delete_review(%L::uuid, %L, %L, true)',
    pg_temp.sv('poll3') #>> '{}', 'approve', 'Smoke: yetkisiz onay')) like '%insufficient_privilege%');
select pg_temp.chk('7d sayfa yöneticisi kapsamsız maçta yetkisiz',
  pg_temp.err(format('select public.sports_admin_polls(%L)',
    (select id from public.sports_fixtures where id <> (pg_temp.sv('fx') #>> '{}')::bigint limit 1))) like '%insufficient_privilege%');

-- 8. Denetim kaydı ---------------------------------------------------------------
select pg_temp.chk('8a tüm işlemler audit log''da',
  (select count(*) from public.sports_admin_audit_logs
    where target_id in ((pg_temp.sv('poll') #>> '{}'), (pg_temp.sv('poll2') #>> '{}'), (pg_temp.sv('poll3') #>> '{}'))
      and action like 'poll_%') >= 8);

select n, name, ok, detail from _t order by n;

rollback;
