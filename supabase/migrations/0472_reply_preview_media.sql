-- ---------------------------------------------------------------------------
-- 0472 — Yanıt önizlemesinde medya bilgisi
--
--   tz_message_json'ın reply_preview'i artık yanıtlanan mesajın ilk
--   medyasının tipini (media_type) ve küçük önizleme yolunu (thumb_path)
--   taşır; istemci yanıt baloncuğunda resim/video küçük resmi, sesli
--   mesajda ikon gösterebilir.
--
--   Gizlilik:
--     * view_once mesajlarda medya bilgisi ASLA taşınmaz (gönderen de
--       alıcı da önizlemede göremez — WhatsApp'taki gibi genel "Medya").
--     * Silinmiş mesajlarda medya bilgisi yok; body zaten null dönüyor.
--
--   Gövde 0419'un birebir kopyasıdır; yalnızca reply_preview bloğu
--   genişletildi.
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

create or replace function public.tz_message_json(p_message_id uuid, p_me uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select jsonb_build_object(
    'id', m.id,
    'conversation_id', m.conversation_id,
    'sender_id', m.sender_id,
    'sender_username', p.username,
    'sender_first_name', p.first_name,
    'sender_last_name', p.last_name,
    'sender_avatar_path', p.avatar_path,
    'sender_is_supporter', public.tz_show_supporter_badge(m.sender_id),
    'sender_is_founder', public.tz_show_founder_badge(m.sender_id),
    'kind', case when m.deleted_at is null then m.kind else 'text' end,
    'body', case when m.deleted_at is null then m.body else null end,
    -- Tek görüntülük: alıcı açtıktan sonra kimse, açmadan önce gönderen
    -- medya yollarını göremez.
    'media_path', case
      when m.deleted_at is not null
        or (m.view_once and (m.viewed_at is not null or m.sender_id = p_me))
        then null
      else m.media_path end,
    'media_meta', case
      when m.deleted_at is not null then '{}'::jsonb
      when m.view_once then m.media_meta - 'thumb_path'
      else m.media_meta end,
    'media', case
      when m.deleted_at is not null
        or (m.view_once and (m.viewed_at is not null or m.sender_id = p_me))
        then '[]'::jsonb
      else coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', mm.id,
          'media_type', mm.media_type,
          'storage_path', mm.storage_path,
          'thumbnail_path', case when m.view_once then null else mm.thumbnail_path end,
          'width', mm.width,
          'height', mm.height,
          'duration_ms', mm.duration_ms,
          'sort_order', mm.sort_order
        ) order by mm.sort_order)
        from public.message_media mm
        where mm.message_id = m.id
      ), '[]'::jsonb) end,
    'reply_to_id', m.reply_to_id,
    'reply_preview', case when r.id is null then null else jsonb_build_object(
      'id', r.id,
      'body', case when r.deleted_at is null then r.body else null end,
      'kind', r.kind,
      'sender_username', rp.username,
      'sender_first_name', rp.first_name,
      'deleted_at', r.deleted_at,
      'has_media', (
        r.media_path is not null
        or exists (select 1 from public.message_media mm where mm.message_id = r.id)
      ),
      -- Yanıt baloncuğu küçük önizlemesi: medya tipi + küçük resim yolu.
      -- view_once (tek görüntülük) ve silinmiş mesajlarda hiçbir zaman
      -- medya yolu sızdırılmaz.
      'media_type', case
        when r.deleted_at is not null or coalesce(r.view_once, false) then null
        else coalesce(
          (select mm.media_type
             from public.message_media mm
            where mm.message_id = r.id
            order by mm.sort_order asc
            limit 1),
          case when r.kind in ('image', 'video', 'audio') then r.kind::text else null end
        )
      end,
      'thumb_path', case
        when r.deleted_at is not null or coalesce(r.view_once, false) then null
        else coalesce(
          (select case
                    when mm.thumbnail_path is not null then mm.thumbnail_path
                    when mm.media_type = 'image' then mm.storage_path
                    else null
                  end
             from public.message_media mm
            where mm.message_id = r.id
            order by mm.sort_order asc
            limit 1),
          nullif(r.media_meta ->> 'thumb_path', ''),
          case when r.kind = 'image' then r.media_path else null end
        )
      end
    ) end,
    'edited_at', m.edited_at,
    'deleted_at', m.deleted_at,
    'created_at', m.created_at,
    'client_id', m.client_id,
    'view_once', m.view_once,
    'viewed_at', m.viewed_at,
    'viewed_by', m.viewed_by,
    'is_mine', m.sender_id = p_me,
    'is_deleted', m.deleted_at is not null,
    'delivery_status', case
      when m.sender_id <> p_me then 'read'
      when (select count(*)
            from public.conversation_members cm
            where cm.conversation_id = m.conversation_id
              and cm.user_id <> m.sender_id
              and cm.left_at is null) = 0 then 'sent'
      when (select count(*)
            from public.message_receipts mr
            where mr.message_id = m.id
              and mr.user_id <> m.sender_id
              and mr.read_at is not null)
           >= (select count(*)
               from public.conversation_members cm
               where cm.conversation_id = m.conversation_id
                 and cm.user_id <> m.sender_id
                 and cm.left_at is null) then 'read'
      when (select count(*)
            from public.message_receipts mr
            where mr.message_id = m.id
              and mr.user_id <> m.sender_id
              and mr.delivered_at is not null)
           >= (select count(*)
               from public.conversation_members cm
               where cm.conversation_id = m.conversation_id
                 and cm.user_id <> m.sender_id
                 and cm.left_at is null) then 'delivered'
      else 'sent'
    end
  )
  from public.messages m
    join public.profiles p on p.id = m.sender_id
    left join public.messages r on r.id = m.reply_to_id
    left join public.profiles rp on rp.id = r.sender_id
  where m.id = p_message_id;
$function$;

revoke all on function public.tz_message_json(uuid, uuid) from public, anon;
grant execute on function public.tz_message_json(uuid, uuid) to authenticated, service_role;

commit;
