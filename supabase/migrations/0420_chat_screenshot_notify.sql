-- ---------------------------------------------------------------------------
-- 0420 — Sohbet odasında ekran görüntüsü denemesi bildirimi
--
--   chat/[id] ekranı açıkken ekran koruması (FLAG_SECURE) uygulanır; iOS'ta
--   engellenemeyen denemeler algılanıp bu RPC ile sohbete sistem mesajı
--   düşer. Aynı kişi+sohbet için 10 dk'da tek satır (tekrarlar birleşir).
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

create or replace function public.chat_screenshot_notify(p_conversation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid  uuid := public.tz_require_uid();
  v_name text;
  v_id   uuid;
begin
  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  select m.id into v_id
  from public.messages m
  where m.conversation_id = p_conversation_id
    and m.kind = 'system'
    and m.sender_id = v_uid
    and m.reply_to_id is null
    and m.created_at > now() - interval '10 minutes'
  limit 1;
  if v_id is not null then
    return public.tz_message_json(v_id, v_uid);
  end if;

  select coalesce(
           nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''),
           '@' || p.username,
           'Bir kullanıcı'
         )
    into v_name
  from public.profiles p
  where p.id = v_uid;

  insert into public.messages (conversation_id, sender_id, kind, body)
  values (
    p_conversation_id, v_uid, 'system',
    v_name || ' ekran görüntüsü almaya çalıştı — platform engelledi.'
  )
  returning id into v_id;

  update public.conversations
     set last_message_preview = 'Güvenlik uyarısı',
         updated_at = now()
   where id = p_conversation_id;

  return public.tz_message_json(v_id, v_uid);
end;
$function$;

revoke all on function public.chat_screenshot_notify(uuid) from public, anon;
grant execute on function public.chat_screenshot_notify(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
