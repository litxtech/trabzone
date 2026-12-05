-- 0372: capture_stats kolon düzeltmesi + silme güvenlik ağı
--
-- public.messages'ta inserted_at yok (o kolon realtime.messages'ta) —
-- trigger silme transaction'ını bozuyordu. Ayrıca istatistik yakalama
-- artık en-iyi-çaba: herhangi bir hata hesap silmeyi ASLA engellemez.

create or replace function public.account_deletion_capture_stats(p_uid uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  v_stats   jsonb := '{}'::jsonb;
  v_last_msg record;
  v_peer    text;
  v_act     jsonb;
  v_sold    record;
  v_pay     record;
begin
  v_stats := v_stats || jsonb_build_object(
    'posts', coalesce((select count(*) from public.posts where author_id = p_uid), 0),
    'reels', coalesce((select count(*) from public.reels where author_id = p_uid), 0),
    'stories', coalesce((select count(*) from public.stories where author_id = p_uid), 0),
    'marketplace_listings', coalesce((select count(*) from public.marketplace_listings where seller_id = p_uid), 0),
    'real_estate_listings', coalesce((select count(*) from public.real_estate_listings where owner_id = p_uid), 0),
    'messages', coalesce((select count(*) from public.messages where sender_id = p_uid), 0),
    'conversations', coalesce((select count(*) from public.conversation_members where user_id = p_uid), 0)
  );

  -- Son mesaj + karşı taraf
  select m.body, m.created_at, m.conversation_id
    into v_last_msg
    from public.messages m
   where m.sender_id = p_uid
     and m.deleted_at is null
   order by m.created_at desc
   limit 1;

  if v_last_msg.conversation_id is not null then
    select coalesce(p.display_name, p.username) into v_peer
      from public.conversation_members cm
      join public.profiles p on p.id = cm.user_id
     where cm.conversation_id = v_last_msg.conversation_id
       and cm.user_id <> p_uid
     limit 1;

    v_stats := v_stats || jsonb_build_object('last_message', jsonb_build_object(
      'body', left(coalesce(v_last_msg.body, ''), 300),
      'at', v_last_msg.created_at,
      'peer', v_peer
    ));
  end if;

  -- Son 10 aktivite
  select coalesce(jsonb_agg(jsonb_build_object(
           'type', e.event_type, 'category', e.category, 'at', e.occurred_at
         ) order by e.occurred_at desc), '[]'::jsonb)
    into v_act
    from (
      select event_type, category, occurred_at
        from public.activity_events
       where actor_user_id = p_uid
       order by occurred_at desc
       limit 10
    ) e;
  v_stats := v_stats || jsonb_build_object('recent_activity', v_act);

  -- Satış / ödeme özeti (kazanç)
  select count(*) as cnt,
         coalesce(sum(total_cents), 0) as total_cents,
         coalesce(sum(case when refunded_cents is not null then refunded_cents else 0 end), 0) as refunded_cents
    into v_sold
    from public.marketplace_orders
   where seller_id = p_uid;

  select count(*) as cnt, coalesce(sum(amount_cents), 0) as total_cents
    into v_pay
    from public.premium_payments
   where user_id = p_uid and paid_at is not null;

  v_stats := v_stats || jsonb_build_object('earnings', jsonb_build_object(
    'orders_as_seller', v_sold.cnt,
    'orders_total_cents', v_sold.total_cents,
    'refunded_cents', v_sold.refunded_cents,
    'premium_payments', v_pay.cnt,
    'premium_total_cents', v_pay.total_cents
  ));

  insert into public.account_deletion_archive (user_id, profile, stats)
  values (p_uid, '{}'::jsonb, v_stats)
  on conflict (user_id) do update
     set stats = excluded.stats;

  return v_stats;
end;
$$;

revoke all on function public.account_deletion_capture_stats(uuid) from public, anon;

-- Trigger fonksiyonları: istatistik hatası silmeyi asla engellemesin
create or replace function public.account_deletion_capture_on_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    perform public.account_deletion_capture_stats(new.id);
  exception when others then
    null;
  end;
  return new;
end;
$$;

create or replace function public.account_deletion_archive_row()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  insert into public.account_deletion_archive (user_id, email, phone, username, profile, auth_snapshot, registered_at)
  values (
    old.id,
    (select u.email from auth.users u where u.id = old.id),
    (select u.phone from auth.users u where u.id = old.id),
    old.username,
    to_jsonb(old),
    (select to_jsonb(x) from (
      select u.id, u.email, u.phone, u.created_at, u.last_sign_in_at,
             u.raw_user_meta_data, u.raw_app_meta_data
        from auth.users u where u.id = old.id
    ) x),
    old.created_at
  )
  on conflict (user_id) do update
     set email         = excluded.email,
         phone         = excluded.phone,
         username      = excluded.username,
         profile       = excluded.profile,
         auth_snapshot = excluded.auth_snapshot,
         registered_at = excluded.registered_at,
         archived_at   = now(),
         restored_at   = null;
  begin
    perform public.account_deletion_capture_stats(old.id);
  exception when others then
    null;
  end;
  return old;
end;
$$;
