-- 0261: Telif / fikri mümülkiyet destek talebi kategorisi
-- policy/telif-ve-icerik sayfasındaki notice-and-takedown akışının
-- uygulama içi karşılığı: 'ip_copyright' kategorisi + 72 saat SLA.

begin;

-- 1) category_code CHECK kısıtını yeni kategoriyle güncelle
alter table public.support_tickets
  drop constraint if exists support_tickets_category_code_check;

alter table public.support_tickets
  add constraint support_tickets_category_code_check
  check (category_code in (
    'account_access', 'security_privacy', 'technical', 'content',
    'messaging_calls', 'payments', 'notifications', 'child_safety',
    'ip_copyright', 'other'
  ));

-- 2) safety_create_support_ticket: kategori listesi + SLA mantığı
create or replace function public.safety_create_support_ticket(
  p_category text,
  p_subject text,
  p_body text,
  p_attachments jsonb default '[]'::jsonb,
  p_reference_type text default null,
  p_reference_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.safety_require_auth();
  v_category text := coalesce(nullif(trim(p_category), ''), 'other');
  v_subject text := trim(coalesce(p_subject, ''));
  v_body text := trim(coalesce(p_body, ''));
  v_ticket_id uuid;
  v_ticket_no text;
  v_sla timestamptz;
  v_priority text := 'normal';
  v_attachments jsonb := coalesce(p_attachments, '[]'::jsonb);
begin
  if v_category not in ('account_access', 'security_privacy', 'technical', 'content',
                        'messaging_calls', 'payments', 'notifications', 'child_safety',
                        'ip_copyright', 'other') then
    raise exception 'invalid_category' using errcode = '22023';
  end if;

  if char_length(v_subject) < 3 then
    raise exception 'invalid_subject' using errcode = '22023';
  end if;

  if char_length(v_body) < 10 then
    raise exception 'invalid_body' using errcode = '22023';
  end if;

  if jsonb_typeof(v_attachments) <> 'array' or jsonb_array_length(v_attachments) > 3 then
    raise exception 'invalid_attachments' using errcode = '22023';
  end if;

  perform public.safety_check_rate('support_ticket_create', 5, interval '1 hour');

  if v_category = 'child_safety' then
    v_priority := 'urgent';
    v_sla := now() + interval '30 minutes';
  elsif v_category = 'ip_copyright' then
    -- Telif bildirimi: 24-72 saat kaldırma hedefi (telif-ve-icerik politikası)
    v_priority := 'high';
    v_sla := now() + interval '72 hours';
  else
    v_sla := now() + interval '24 hours';
  end if;

  insert into public.support_tickets (
    user_id, subject, category, category_code, status, status_code, priority, sla_due_at,
    last_message_at, last_user_message_at, reference_type, reference_id, metadata_safe
  )
  values (
    v_uid, left(v_subject, 160), 'general', v_category, 'open', 'received', v_priority, v_sla,
    now(), now(), nullif(p_reference_type, ''), nullif(p_reference_id, ''),
    jsonb_build_object('source', 'app')
  )
  returning id into v_ticket_id;

  update public.support_tickets
     set ticket_no = 'D-' || to_char(now(), 'YYMM') || '-'
       || lpad(nextval('public.support_ticket_no_seq')::text, 6, '0')
   where id = v_ticket_id
  returning ticket_no into v_ticket_no;

  insert into public.support_ticket_messages (ticket_id, author_id, author_role, body, attachments)
  values (v_ticket_id, v_uid, 'user', left(v_body, 4000), v_attachments);

  perform public.safety_notify(
    v_uid, 'support_received', 'Destek talebiniz alındı',
    'Talebiniz destek ekibimize iletildi. Gelişmeleri Başvurularım bölümünden takip edebilirsiniz.',
    'support_ticket', v_ticket_id::text
  );

  perform public.safety_log_activity(v_uid, 'support.ticket_created',
    jsonb_build_object('category', left(v_category, 32)), 'app');

  return jsonb_build_object(
    'id', v_ticket_id,
    'ticket_no', v_ticket_no,
    'status_code', 'received',
    'priority', v_priority,
    'category_code', v_category,
    'sla_due_at', v_sla,
    'created_at', now()
  );
end
$$;

commit;
