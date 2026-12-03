-- 0339 — Deprem admin: gerçek formatta örnek bildirim
--
-- earthquake_admin_test_push artık isteğe bağlı p_event_id alır. Verildiğinde
-- seçilen deprem kaydının bildirimi earthquake_compose_notification ile
-- kullanıcılara giden metnin birebir aynısı üretilir (başlık, gövde, rota,
-- veri yükü). Yalnızca çağıran adminin cihazlarına ve uygulama içi kutusuna
-- gider; is_test olarak işaretlenir ve hiçbir kullanıcıya dağıtılmaz.

set search_path = public;

-- Test kayıtları örnek bildirim için bir deprem olayına bağlanabilsin.
alter table public.earthquake_notification_events
  drop constraint earthquake_notification_events_link;
alter table public.earthquake_notification_events
  add constraint earthquake_notification_events_link check (
    (notification_type = 'test' and is_test)
    or (notification_type <> 'test' and earthquake_event_id is not null and not is_test)
  );

drop function public.earthquake_admin_test_push(text);

create or replace function public.earthquake_admin_test_push(p_note text default null, p_event_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('earthquake.notify');
  v_id uuid;
  v_notif uuid;
  v_devices integer;
  v_event public.earthquake_events;
  v_msg jsonb;
  v_title text;
  v_body text;
  v_route text;
  v_priority text;
begin
  perform public.earthquake_rate_check('earthquake_admin_test_push', 5, 600);

  select count(*) into v_devices
    from public.user_devices d
   where d.user_id = v_uid and d.push_token is not null and d.invalidated_at is null and d.notifications_enabled;

  if p_event_id is null then
    v_title := 'TEST · Trabzone Deprem Merkezi';
    v_body := 'TEST bildirimi — gerçek bir deprem kaydı değildir. Bildirim altyapısını doğrulamak için gönderildi.'
              || coalesce(E'\n' || nullif(left(trim(p_note), 120), ''), '');
    v_route := '/deprem/bildirimler';
    v_priority := 'normal';

    insert into public.earthquake_notification_events
      (notification_type, is_test, created_by, title, body, route, priority, processing_status, started_at, completed_at, data)
    values
      ('test', true, v_uid, v_title, v_body, v_route, v_priority, 'completed', now(), now(),
       jsonb_build_object('type', 'earthquake_test', 'route', v_route, 'test', true))
    returning id into v_id;
    update public.earthquake_notification_events set data = data || jsonb_build_object('notification_event_id', v_id) where id = v_id;

    insert into public.notifications (user_id, kind, title, body, entity_type, entity_id, route)
    values (v_uid, 'earthquake', v_title, v_body, 'earthquake_test', v_id::text, v_route)
    returning id into v_notif;
  else
    select * into v_event from public.earthquake_events where id = p_event_id;
    if v_event.id is null then
      raise exception 'earthquake_event_not_found' using errcode = '22023';
    end if;

    insert into public.earthquake_notification_events
      (notification_type, is_test, created_by, earthquake_event_id, processing_status, started_at, completed_at)
    values
      ('test', true, v_uid, v_event.id, 'completed', now(), now())
    returning id into v_id;

    v_msg := public.earthquake_compose_notification(v_id);
    if v_msg is null then
      raise exception 'earthquake_compose_failed' using errcode = '22023';
    end if;
    v_title := v_msg->>'title';
    v_body := v_msg->>'body';
    v_route := v_msg->>'route';
    v_priority := coalesce(v_msg->>'priority', 'normal');

    update public.earthquake_notification_events
       set title = v_title, body = v_body, route = v_route, priority = v_priority,
           data = jsonb_build_object('type', 'earthquake', 'route', v_route, 'event_id', v_event.canonical_event_id,
                                     'notification_event_id', v_id, 'kind', 'new', 'test', true)
     where id = v_id;

    insert into public.notifications (user_id, kind, title, body, entity_type, entity_id, route)
    values (v_uid, 'earthquake', left(v_title, 160), v_body, 'earthquake', v_event.canonical_event_id, v_route)
    returning id into v_notif;
  end if;

  insert into public.earthquake_notification_deliveries (notification_event_id, user_id, channel, delivery_status, notification_id, sent_at)
  values (v_id, v_uid, 'in_app', 'sent', v_notif, now());

  insert into public.earthquake_notification_deliveries (notification_event_id, user_id, device_id, channel, priority, delivery_status)
  select v_id, v_uid, d.id, 'push', case when v_priority = 'high' then 1 else 0 end, 'pending'
    from public.user_devices d
   where d.user_id = v_uid and d.push_token is not null and d.invalidated_at is null and d.notifications_enabled;

  update public.earthquake_notification_events
     set recipients = 1, in_app_created = 1, push_queued = v_devices
   where id = v_id;

  perform public.earthquake_audit('test_push', 'earthquake_notification_event', v_id::text,
    case when p_event_id is null then 'TEST bildirimi (yalnızca admin cihazı)'
         else 'Örnek bildirim — gerçek format (yalnızca admin cihazı)' end,
    null, jsonb_build_object('devices', v_devices, 'event', v_event.canonical_event_id, 'note', nullif(left(trim(coalesce(p_note, '')), 120), '')));

  return jsonb_build_object('notification_event_id', v_id, 'devices', v_devices, 'in_app', true, 'sample', p_event_id is not null);
end;
$$;

revoke all on function public.earthquake_admin_test_push(text, uuid) from public, anon, authenticated;
grant execute on function public.earthquake_admin_test_push(text, uuid) to authenticated;
