-- 0234 — Mesaj bildirimleri Bildirimler sayfasında listelenmez.
--
-- Sohbet mesajları (`message`), pazaryeri yazışmaları (`market_message`) ve
-- konaklama yazışmaları (`accommodation_message`) kendi ekranlarında (Mesajlar,
-- rezervasyon detayı) okunmamış sayacıyla birlikte gösterilir. Bu satırlar
-- Bildirimler listesinde tekrar ettiği için kullanıcı aynı olayı iki yerde
-- görüyordu.
--
-- Bildirim satırları silinmez: push gönderimi, günlük limit ve mesaj okundu
-- işaretleme bu kayıtlara bağlıdır. Yalnızca uygulama içi liste ve sayaç
-- bu türleri atlar.

create or replace function public.notifications_list(p_limit integer default 30, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', n.id,
            'kind', n.kind,
            'title', n.title,
            'body', n.body,
            'entity_type', n.entity_type,
            'entity_id', n.entity_id,
            'route', n.route,
            'read_at', n.read_at,
            'created_at', n.created_at,
            'actor_id', n.actor_id,
            'actor_username', a.username,
            'actor_first_name', a.first_name,
            'actor_last_name', a.last_name,
            'actor_avatar_path', a.avatar_path
          )
          order by n.created_at desc
        )
        from (
          select * from public.notifications
          where user_id = v_uid
            and deleted_at is null
            and kind not in ('message', 'market_message', 'accommodation_message')
            and (actor_id is null or not public.is_blocked(v_uid, actor_id))
          order by created_at desc
          limit v_limit offset v_offset
        ) n
          left join public.profiles a on a.id = n.actor_id
      ),
      '[]'::jsonb
    ),
    'unread', (
      select count(*) from public.notifications
      where user_id = v_uid
        and read_at is null
        and deleted_at is null
        and kind not in ('message', 'market_message', 'accommodation_message')
        and (actor_id is null or not public.is_blocked(v_uid, actor_id))
    )
  );
end;
$$;

revoke all on function public.notifications_list(integer, integer) from public, anon;
grant execute on function public.notifications_list(integer, integer) to authenticated;

-- Başlıktaki sayaç da aynı kümeyi sayar: mesajların okunmamış sayısı Mesajlar
-- ekranındaki rozette gösterilir, burada ikinci kez sayılmaz.
create or replace function public.notifications_unread_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.notifications n
  where n.user_id = auth.uid()
    and n.read_at is null
    and n.deleted_at is null
    and n.kind not in ('message', 'market_message', 'accommodation_message');
$$;

revoke all on function public.notifications_unread_count() from public, anon;
grant execute on function public.notifications_unread_count() to authenticated;
