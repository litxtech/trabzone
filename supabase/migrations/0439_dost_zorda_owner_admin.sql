-- ---------------------------------------------------------------------------
-- DOST ZORDA — sahip düzenleme/silme + uygulama içi admin kalıcı silme
-- ---------------------------------------------------------------------------
-- 0437'deki akışa eklenir:
--   * help_request_update        → sahip, açık/incelemedeki çağrısını düzenler
--   * help_request_delete        → sahip, çözülmemiş çağrısını kalıcı siler
--   * help_admin_request_delete  → help.moderate yetkili admin çağrıyı kalıcı
--                                  siler (audit + sahibine bildirim); admin
--                                  paneline gitmeden uygulama içinden çalışır.
-- Kullanıcı yaptırımları (uyar/kısıtla/askıya al/yasakla) mevcut
-- `admin_user_action` RPC'si üzerinden yürütülür; o fonksiyon kendi
-- `user.action` yetkisini ve audit kaydını zaten uygular.
-- ---------------------------------------------------------------------------

-- 1) Sahip düzenleme --------------------------------------------------------
create or replace function public.help_request_update(
  p_request_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_next public.help_requests%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_r.user_id <> v_uid then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  -- Yardım süreci başladıktan sonra içerik değişimi teyit güvenini bozar.
  if v_r.status not in ('open', 'review') then
    raise exception 'not_editable' using errcode = '22023';
  end if;

  update public.help_requests
     set title        = coalesce(nullif(trim(p_patch ->> 'title'), ''), title),
         description  = case
                          when p_patch ? 'description'
                            then nullif(trim(p_patch ->> 'description'), '')
                          else description
                        end,
         sub_kind     = case
                          when p_patch ? 'sub_kind'
                            then nullif(trim(p_patch ->> 'sub_kind'), '')
                          else sub_kind
                        end,
         urgency      = coalesce(p_patch ->> 'urgency', urgency),
         meetup_point = case
                          when p_patch ? 'meetup_point'
                            then nullif(trim(p_patch ->> 'meetup_point'), '')
                          else meetup_point
                        end,
         contact_pref = coalesce(p_patch ->> 'contact_pref', contact_pref)
   where id = v_r.id
   returning * into v_next;

  perform public.help_log_event(
    v_r.id, v_uid, 'updated',
    jsonb_build_object(
      'fields',
      (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) k)
    )
  );

  return public.help_request_public_json(v_next, v_uid, true);
end;
$$;

revoke all on function public.help_request_update(uuid, jsonb) from public, anon;
grant execute on function public.help_request_update(uuid, jsonb) to authenticated;

-- 2) Sahip silme ------------------------------------------------------------
-- Çözülmüş çağrılar topluluk geçmişinin parçasıdır; silinemez. Diğer tüm
-- durumlarda sahip çağrısını kalıcı kaldırabilir; teklif/olay/değerlendirme/
-- duyuru kayıtları cascade ile temizlenir. Kabul edilmiş yardımcıya bildirim
-- düşer ki boş yere yola çıkmasın.
create or replace function public.help_request_delete(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_r public.help_requests%rowtype;
  v_helper uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  if v_r.user_id <> v_uid then
    raise exception 'not_owner' using errcode = '42501';
  end if;
  if v_r.status = 'resolved' then
    raise exception 'cannot_delete_resolved' using errcode = '22023';
  end if;

  select o.helper_id into v_helper
    from public.help_offers o
   where o.request_id = v_r.id and o.status = 'accepted'
   limit 1;

  if v_helper is not null and v_helper <> v_uid then
    perform public.tz_notify(
      v_helper, null, 'help',
      'Yardım çağrısı kaldırıldı',
      'Kabul ettiğin yardım çağrısı sahibi tarafından silindi.',
      'help_request', v_r.id::text, '/help'
    );
  end if;

  delete from public.help_requests where id = v_r.id;

  return jsonb_build_object('ok', true, 'deleted', v_r.id);
end;
$$;

revoke all on function public.help_request_delete(uuid) from public, anon;
grant execute on function public.help_request_delete(uuid) to authenticated;

-- 3) Admin kalıcı silme ------------------------------------------------------
-- Uygulama içi moderasyon: help.moderate yetkili hesap çağrıyı admin paneline
-- gitmeden kalıcı siler. İşlem audit log'a ve sahibine bildirime yazılır.
create or replace function public.help_admin_request_delete(
  p_request_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('help.moderate', false);
  v_r public.help_requests%rowtype;
begin
  select * into v_r from public.help_requests where id = p_request_id for update;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;

  perform public.tz_admin_audit(
    'help.request.deleted', 'Dost Zorda çağrı kalıcı silindi',
    'help_request', v_r.id::text,
    jsonb_build_object(
      'reason', left(coalesce(p_reason, ''), 300),
      'title', left(v_r.title, 120),
      'owner', v_r.user_id,
      'previous_status', v_r.status
    )
  );

  if v_r.user_id <> v_admin then
    perform public.tz_notify(
      v_r.user_id, null, 'help',
      'Yardım çağrın kaldırıldı',
      coalesce(
        nullif(left(p_reason, 300), ''),
        'Çağrın Trabzone moderasyonu tarafından kaldırıldı.'
      ),
      'help_request', v_r.id::text, '/help'
    );
  end if;

  delete from public.help_requests where id = v_r.id;

  return jsonb_build_object('ok', true, 'deleted', v_r.id);
end;
$$;

revoke all on function public.help_admin_request_delete(uuid, text) from public, anon;
grant execute on function public.help_admin_request_delete(uuid, text) to authenticated;
