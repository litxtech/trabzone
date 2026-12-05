-- 0399_chat_list_pinned_fix.sql — chat_list'teki kolon hatası
--
-- 0396_hide_badges_self_and_global.sql chat_list'i yeniden yazarken
-- conversation_members üzerinde var olmayan `is_pinned` kolonunu
-- kullanmış; gerçek kolon `pinned_at` (timestamptz). Fonksiyon canlıda
-- "column cm.is_pinned does not exist" ile kırılıyor ve istemci
-- "Mesajlar yüklenemedi" gösteriyor. 0082/0277 gövdeleri doğruydu:
-- pinned_at null değilse pinli sayılır, sıralama pinned_at desc.

create or replace function public.chat_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'kind', c.kind,
            'title', case
              when c.kind = 'group' then c.title
              else coalesce(nullif(btrim(concat(peer.first_name, ' ', peer.last_name)), ''), peer.username)
            end,
            'avatar_path', case
              when c.kind = 'group' then c.avatar_path
              else peer.avatar_path
            end,
            'peer_id', peer.id,
            'peer_username', peer.username,
            'peer_verified', public.tz_show_verified_badge(peer.id),
            'peer_is_supporter', public.tz_show_supporter_badge(peer.id),
            'peer_is_founder', public.tz_show_founder_badge(peer.id),
            'last_message_at', c.last_message_at,
            'last_message_preview', c.last_message_preview,
            'last_message_sender_id', c.last_message_sender_id,
            'last_message_status', case
              when lm.id is null or lm.sender_id is distinct from v_uid then null
              when not exists (
                select 1
                from public.conversation_members om
                where om.conversation_id = c.id
                  and om.user_id <> v_uid
                  and om.left_at is null
                  and not exists (
                    select 1
                    from public.message_receipts r
                    where r.message_id = lm.id
                      and r.user_id = om.user_id
                  )
              ) then (
                case
                  when exists (
                    select 1
                    from public.conversation_members om
                    where om.conversation_id = c.id
                      and om.user_id <> v_uid
                      and om.left_at is null
                      and exists (
                        select 1
                        from public.message_receipts r
                        where r.message_id = lm.id
                          and r.user_id = om.user_id
                          and r.read_at is not null
                      )
                  ) then 'read'
                  else 'delivered'
                end
              )
              else 'sent'
            end,
            'is_muted', coalesce(cm.is_muted, false),
            'is_pinned', cm.pinned_at is not null,
            'unread_count', (
              select count(*)::integer
              from public.messages m
              where m.conversation_id = c.id
                and m.created_at > coalesce(cm.last_read_at, '1970-01-01'::timestamptz)
                and m.sender_id <> v_uid
                and m.deleted_at is null
            )
          )
          order by cm.pinned_at desc nulls last, c.last_message_at desc nulls last
        )
        from public.conversations c
          join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id = v_uid and cm.left_at is null
          left join lateral (
            select p.*
            from public.conversation_members m
              join public.profiles p on p.id = m.user_id
            where m.conversation_id = c.id
              and m.user_id <> v_uid
              and m.left_at is null
            limit 1
          ) peer on c.kind = 'direct'
          left join lateral (
            select m.id, m.sender_id
            from public.messages m
            where m.conversation_id = c.id
              and m.deleted_at is null
            order by m.created_at desc
            limit 1
          ) lm on true
        where (
          c.kind <> 'direct'
          or peer.id is null
          or not public.is_blocked(v_uid, peer.id)
        )
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.chat_list() from public, anon;
grant execute on function public.chat_list() to authenticated;
