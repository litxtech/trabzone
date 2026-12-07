-- ---------------------------------------------------------------------------
-- 0470 — Sohbet ekran görüntüsü bildirimi: çift not düzeltmesi + tıklanabilir
--        güvenlik bildirimi
--
--   * chat_screenshot_notify / chat_view_once_notify içindeki "10 dk'da tek
--     satır" kontrolü atomic değildi: iOS addScreenshotListener'ın ürettiği
--     eşzamanlı iki RPC ikisi de "yakın zamanda mesaj yok" görüp iki sistem
--     mesajı basıyordu. Şimdi fonksiyon başında conversation+kullanıcı
--     bazlı advisory lock var; ikinci çağrı birincinin commit'ini bekler ve
--     mevcut satırı döndürür.
--   * Dedup penceresi 10 dk → 60 sn: aynı fiziksel denemenin çift event'i
--     birleşir ama ayrı denemelerin her biri not + bildirim üretir.
--   * Her denemede diğer üyelere kind='security' bildirimi gider
--     (entity_type='conversation' → dokununca o sohbete açılır; security
--     bildirimleri sessiz saat/günlük sınırdan muaftır).
--   * Sistem mesajı metni kısaltıldı; bildirimin gövdesi eylem önerisini taşır.
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) chat_screenshot_notify
-- ---------------------------------------------------------------------------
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
  v_member record;
begin
  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  -- Eşzamanlı çift çağrıyı serileştir: ikinci istek birincinin yazdığı
  -- satırı görür ve dedup'a takılır (çift sistem mesajı önlenir).
  perform pg_advisory_xact_lock(
    hashtextextended('chat_screenshot:' || p_conversation_id::text || ':' || v_uid::text, 0)
  );

  select m.id into v_id
  from public.messages m
  where m.conversation_id = p_conversation_id
    and m.kind = 'system'
    and m.sender_id = v_uid
    and m.reply_to_id is null
    and m.created_at > now() - interval '60 seconds'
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

  -- Diğer üyelere tıklanabilir güvenlik bildirimi: dokununca bu sohbet açılır.
  for v_member in
    select m.user_id
    from public.conversation_members m
    where m.conversation_id = p_conversation_id
      and m.user_id <> v_uid
      and m.left_at is null
  loop
    perform public.tz_notify(
      v_member.user_id, v_uid, 'security',
      'Ekran görüntüsü denemesi',
      v_name || ' bu sohbette ekran görüntüsü almaya çalıştı. Bildirmek ister misin? Hemen işlem başlatabiliriz veya daha kurumsal seçenekler ekleyebiliriz.',
      'conversation', p_conversation_id::text, '/chat/' || p_conversation_id::text
    );
  end loop;

  return public.tz_message_json(v_id, v_uid);
end;
$function$;

revoke all on function public.chat_screenshot_notify(uuid) from public, anon;
grant execute on function public.chat_screenshot_notify(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2) chat_view_once_notify — aynı çift-not düzeltmesi + bildirim
-- ---------------------------------------------------------------------------
create or replace function public.chat_view_once_notify(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid  uuid := public.tz_require_uid();
  v_msg  public.messages%rowtype;
  v_name text;
  v_id   uuid;
  v_member record;
begin
  select * into v_msg from public.messages where id = p_message_id;
  if v_msg.id is null or not v_msg.view_once then
    raise exception 'not_found' using errcode = 'P0002';
  end if;
  perform public.tz_conversation_guard(v_msg.conversation_id, v_uid);

  perform pg_advisory_xact_lock(
    hashtextextended('chat_screenshot:' || v_msg.conversation_id::text || ':' || v_uid::text, 0)
  );

  select m.id into v_id
  from public.messages m
  where m.conversation_id = v_msg.conversation_id
    and m.kind = 'system'
    and m.sender_id = v_uid
    and m.reply_to_id = p_message_id
    and m.created_at > now() - interval '60 seconds'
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

  insert into public.messages (conversation_id, sender_id, kind, body, reply_to_id)
  values (
    v_msg.conversation_id, v_uid, 'system',
    v_name || ' tek görüntülük medyanın ekran görüntüsünü almaya çalıştı — platform engelledi.',
    p_message_id
  )
  returning id into v_id;

  update public.conversations
     set last_message_preview = 'Güvenlik uyarısı',
         updated_at = now()
   where id = v_msg.conversation_id;

  for v_member in
    select m.user_id
    from public.conversation_members m
    where m.conversation_id = v_msg.conversation_id
      and m.user_id <> v_uid
      and m.left_at is null
  loop
    perform public.tz_notify(
      v_member.user_id, v_uid, 'security',
      'Ekran görüntüsü denemesi',
      v_name || ' tek görüntülük bir medyanın ekran görüntüsünü almaya çalıştı. Bildirmek ister misin? Hemen işlem başlatabiliriz veya daha kurumsal seçenekler ekleyebiliriz.',
      'conversation', v_msg.conversation_id::text, '/chat/' || v_msg.conversation_id::text
    );
  end loop;

  return public.tz_message_json(v_id, v_uid);
end;
$function$;

revoke all on function public.chat_view_once_notify(uuid) from public, anon;
grant execute on function public.chat_view_once_notify(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
