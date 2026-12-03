-- 0340: Deprem bildirimi okuyanları — admin listesi
--
-- earthquake_admin_notifications kuyruk kartında "Tıklayanlar" genişleyen
-- listesi gösterir. Tıklama = uygulama içi bildirime dokunup okundu
-- işaretlenmesi (notifications.read_at); push bildiriminin cihazdan
-- açılması ölçülemez, yalnızca uygulama içi okundu bilgisi kesindir.
--
-- Dönüş: okuyanlar önce (read_at desc), sonra okumayan alıcılar.

set search_path = public, extensions;

create or replace function public.earthquake_admin_notification_readers(
  p_notification_event_id uuid,
  p_limit  integer default 50,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  perform public.tz_admin_require('earthquake.view');

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', x.user_id,
        'username', x.username,
        'name', x.name,
        'avatar_path', x.avatar_path,
        'is_verified', x.is_verified,
        'read_at', x.read_at,
        'delivered_at', x.delivered_at
      ) order by x.read_at desc nulls last, x.delivered_at desc)
      from (
        select
          p.id as user_id,
          p.username,
          nullif(trim(concat_ws(' ', p.first_name, p.last_name)), '') as name,
          p.avatar_path,
          p.is_verified,
          n.read_at,
          d.sent_at as delivered_at
        from public.earthquake_notification_deliveries d
        join public.profiles p on p.id = d.user_id
        left join public.notifications n on n.id = d.notification_id
        where d.notification_event_id = p_notification_event_id
          and d.channel = 'in_app'
        order by n.read_at desc nulls last, d.sent_at desc
        limit v_limit offset greatest(coalesce(p_offset, 0), 0)
      ) x
    ), '[]'::jsonb),
    'readers', (
      select count(*)
        from public.earthquake_notification_deliveries d
        join public.notifications n on n.id = d.notification_id
       where d.notification_event_id = p_notification_event_id
         and d.channel = 'in_app'
         and n.read_at is not null
    ),
    'total', (
      select count(*)
        from public.earthquake_notification_deliveries d
       where d.notification_event_id = p_notification_event_id
         and d.channel = 'in_app'
    )
  );
end;
$$;

revoke all on function public.earthquake_admin_notification_readers(uuid, integer, integer) from public, anon;
grant execute on function public.earthquake_admin_notification_readers(uuid, integer, integer) to authenticated;
