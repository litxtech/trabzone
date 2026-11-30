-- chat_list: son mesajın teslim/okunma durumunu da döndürür.
-- Yalnızca son mesajı ben gönderdiğimde dolar: 'sent' | 'delivered' | 'read'.
-- Böylece konuşma listesinde saatin yanında tik gösterilebilir.

CREATE OR REPLACE FUNCTION public.chat_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$

declare

  v_uid uuid := public.tz_require_uid();

begin

  return jsonb_build_object(

    'items', coalesce(

      (

        select jsonb_agg(item order by pinned_at desc nulls last, sort_at desc nulls last)

        from (

          select

            jsonb_build_object(

              'id', c.id,

              'kind', c.kind,

              'title', case

                when c.kind = 'group' then c.title

                else coalesce(

                  nullif(trim(concat_ws(' ', peer.first_name, peer.last_name)), ''),

                  peer.username,

                  'Trabzone Üyesi'

                )

              end,

              'avatar_path', case

                when c.kind = 'group' then c.avatar_path

                else peer.avatar_path

              end,

              'peer_id', peer.id,

              'peer_username', peer.username,

              'peer_verified', coalesce(peer.is_verified, false),
              'peer_is_supporter', public.tz_is_supporter(peer.id),
              'peer_is_founder', public.tz_is_founder(peer.id),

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

                        and r.read_at is not null

                    )

                ) then 'read'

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

                        and r.delivered_at is not null

                    )

                ) then 'delivered'

                else 'sent'

              end,

              'is_muted', coalesce(mine.is_muted, false),

              'is_pinned', mine.pinned_at is not null,

              'unread_count', (

                select count(*)

                from public.messages msg

                where msg.conversation_id = c.id

                  and msg.sender_id <> v_uid

                  and msg.deleted_at is null

                  and msg.created_at > coalesce(mine.last_read_at, mine.joined_at)

              )

            ) as item,

            mine.pinned_at,

            coalesce(c.last_message_at, c.created_at) as sort_at

          from public.conversations c

            join public.conversation_members mine

              on mine.conversation_id = c.id

             and mine.user_id = v_uid

             and mine.left_at is null

            left join lateral (

              select p.id, p.username, p.first_name, p.last_name, p.avatar_path, p.is_verified

              from public.conversation_members om

                join public.profiles p on p.id = om.user_id

              where om.conversation_id = c.id

                and om.user_id <> v_uid

                and om.left_at is null

              limit 1

            ) peer on true

            left join lateral (

              select m.id, m.sender_id

              from public.messages m

              where m.conversation_id = c.id

                and m.deleted_at is null

              order by m.created_at desc

              limit 1

            ) lm on true

          where c.kind = 'group'

             or (

               peer.id is not null

               and not public.is_blocked(v_uid, peer.id)

             )

        ) rows

      ),

      '[]'::jsonb

    )

  );

end;

$function$;

revoke all on function public.chat_list() from public, anon;
grant execute on function public.chat_list() to authenticated;
