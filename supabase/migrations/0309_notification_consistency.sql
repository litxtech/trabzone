-- ---------------------------------------------------------------------------
-- 0309 — Bildirim tercihi tutarlılığı ve rozet doğruluğu
--
-- Teşhis: sunucu hattı sağlıklı (bildirimler üretiliyor, push'lar Expo'ya
-- teslim ediliyor) ancak üç küçük tutarsızlık kullanıcıya "bildirim yok"
-- gibi görünüyordu:
--
--   1. `tz_notify` eski kategori anahtarlarını `prefs_set`/`push_enqueue`
--      ile FARKLI türlere bağlıyordu:
--        - `group_invite` "messages" altında denetleniyordu; oysa tercih
--          kaydında "follows" kategorisine bağlı. Takipleri kapatan kullanıcı
--          grup daveti bildirimi almaya devam ediyordu.
--        - `market_message` ve `accommodation_message` "messages"
--          kategorisine hiç bağlanmamıştı (biri "orders"a, diğeri hiçbir
--          şeye). Mesajları kapatan kullanıcı pazaryeri/konaklama mesaj
--          bildirimi alabiliyordu.
--      `muted_kinds` kontrolü doğruydu; yalnızca eski boolean yolları
--      hizalanıyor.
--
--   2. `notifications_unread_count` `notifications_list`'in aksine
--      `is_blocked` süzgeci uygulamıyordu: engellenen aktörlerin eski
--      bildirimleri listede görünmezken rozet sayacını şişiriyordu.
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. tz_notify: kategori anahtarları prefs_set/push_enqueue ile aynı harita
-- ---------------------------------------------------------------------------
create or replace function public.tz_notify(
  p_user_id     uuid,
  p_actor_id    uuid,
  p_kind        text,
  p_title       text,
  p_body        text,
  p_entity_type text,
  p_entity_id   text,
  p_route       text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefs public.notification_preferences%rowtype;
begin
  if p_user_id is null or p_user_id = p_actor_id then
    return;
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_status in ('active', 'restricted')
  ) then
    return;
  end if;

  if p_actor_id is not null and public.is_blocked(p_user_id, p_actor_id) then
    return;
  end if;

  select * into v_prefs from public.notification_preferences where user_id = p_user_id;
  if found then
    if p_kind = any (coalesce(v_prefs.muted_kinds, '{}'::text[])) then return; end if;
    if p_kind = 'like' and not v_prefs.likes then return; end if;
    if p_kind in ('comment', 'mention') and not v_prefs.comments then return; end if;
    if p_kind in ('follow', 'group_invite') and not v_prefs.follows then return; end if;
    if p_kind in ('message', 'market_message', 'accommodation_message')
       and not v_prefs.messages then return; end if;
    if p_kind in ('order', 'accommodation_reservation', 'accommodation_property')
       and not v_prefs.orders then return; end if;
    if p_kind = 'support' and not v_prefs.support then return; end if;
  end if;

  insert into public.notifications (
    user_id, actor_id, kind, title, body, entity_type, entity_id, route
  )
  values (
    p_user_id, p_actor_id, p_kind, left(p_title, 160), left(p_body, 400),
    p_entity_type, p_entity_id, p_route
  );
end;
$$;

revoke all on function public.tz_notify(uuid, uuid, text, text, text, text, text, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. notifications_unread_count: engellenen aktörler sayılmaz (liste ile aynı)
-- ---------------------------------------------------------------------------
create or replace function public.notifications_unread_count()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_muted text[] := '{}'::text[];
begin
  if v_uid is null then
    return 0;
  end if;

  select coalesce(muted_kinds, '{}'::text[]) into v_muted
    from public.notification_preferences where user_id = v_uid;
  if v_muted is null then
    v_muted := '{}'::text[];
  end if;

  return (
    select count(*)::integer
      from public.notifications n
     where n.user_id = v_uid
       and n.read_at is null
       and n.deleted_at is null
       and n.kind not in ('message', 'market_message', 'accommodation_message')
       and not (n.kind = any (v_muted))
       and (n.actor_id is null or not public.is_blocked(v_uid, n.actor_id))
  );
end;
$$;

revoke all on function public.notifications_unread_count() from public, anon;
grant execute on function public.notifications_unread_count() to authenticated;

notify pgrst, 'reload schema';
