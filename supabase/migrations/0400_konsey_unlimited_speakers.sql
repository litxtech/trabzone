-- 0400: KONSEY — sınırsız konuşma, kalıcı söz hakkı ve bildirim daraltması
--
-- Amaç: "basılı tut & konuş" 5 kişiyle sınırlı olmasın; üyelik zaten kalıcı
-- (yalnızca leave/kick/ban_join siler) olduğu için otomatik atılma yok.
--
-- Yapısal değişiklik:
--   * konsey_floor_queue KALDIRILIR — sıra/sınır yok, herkes aynı anda
--     söz alabilir. FIFO terfi tetikleyicisi de gereksizleşir.
--   * konsey_floor satırı artık "konuşuyor" niyetini taşır; release /
--     leave / away / moderasyon ile silinir. Kalp atışı floor'a DOKUNMAZ:
--     eskiden her konuşan için 30 sn'de bir UPDATE + realtime fan-out
--     oluyordu — sınırsız konuşmacıda bu bir darboğazdı.
--   * Konuşma göstergesi `konsey_members()` içinde üye canlılığıyla
--     AND'lenir: üye baygınsa (last_seen > 90 sn) floor satırı kalsa bile
--     "speaking" dönmez.
--   * Yetim floor satırları (uygulama öldü, arka plana atıldı ama away
--     RPC'si ulaşamadı) dakikalık cron ile süpürülür.
--   * Bildirim hedefleri kalıcı üyelik patlamasını önlemek için son
--     aktif döneme (24s/7g) ve üst sınıra (200/500) daraltılır.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1. İndeksler
-- ---------------------------------------------------------------------------
create index if not exists konsey_members_last_seen_idx
  on public.konsey_members (last_seen desc);

-- "Hararetli" bildirim throttle sorgusu her floor INSERT'inde çalışır;
-- notifications tablosu büyüdükçe seq-scan'e dönmesin.
create index if not exists notifications_konsey_hot_idx
  on public.notifications (created_at desc)
  where kind = 'konsey_hot';

-- ---------------------------------------------------------------------------
-- 2. Üyelik/ayrılma/söz iade — kuyruk referansları temizlendi
-- ---------------------------------------------------------------------------
create or replace function public.konsey_leave()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.konsey_floor where user_id = v_uid;
  delete from public.konsey_members where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_leave() from public, anon;
grant execute on function public.konsey_leave() to authenticated;

create or replace function public.konsey_floor_release()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.konsey_floor where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_floor_release() from public, anon;
grant execute on function public.konsey_floor_release() to authenticated;

create or replace function public.konsey_away()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.konsey_floor where user_id = v_uid;
  update public.konsey_members
    set last_seen = now() - interval '10 minutes'
    where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_away() from public, anon;
grant execute on function public.konsey_away() to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Kalp atışı: yalnızca üyelik canlılığı. Floor'a dokunmaz — konuşma
--    hakkı release/leave/away/moderasyon ile biter, süreyle değil.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_heartbeat()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.konsey_members set last_seen = now() where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_heartbeat() from public, anon;
grant execute on function public.konsey_heartbeat() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Sınırsız söz alma: üye + speak banı kontrolü yeterli. Aynı kullanıcı
--    zaten sözdeyse mevcut satır korunur (granted_at sırası bozulmaz).
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_acquire()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (select 1 from public.konsey_members m where m.user_id = v_uid) then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.konsey_bans b
    where b.user_id = v_uid
      and b.kind = 'speak'
      and (b.expires_at is null or b.expires_at > now())
  ) then
    raise exception 'speak_banned' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.konsey_floor f where f.user_id = v_uid) then
    return jsonb_build_object('status', 'granted');
  end if;

  insert into public.konsey_floor (user_id, granted_at, expires_at)
  values (v_uid, now(), 'infinity'::timestamptz)
  on conflict (user_id) do nothing;

  return jsonb_build_object('status', 'granted');
end;
$$;

revoke all on function public.konsey_floor_acquire() from public, anon;
grant execute on function public.konsey_floor_acquire() to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Üye listesi: speaking = floor satırı VAR + üye canlı. expires_at
--    artık kullanılmıyor; baygın üye konuşuyor görünmez.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_members()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  with live as (
    select
      m.user_id,
      p.username,
      p.first_name,
      p.last_name,
      p.avatar_path,
      p.is_verified,
      m.joined_at,
      f.granted_at as floor_granted_at,
      ((f.user_id is not null) and (m.last_seen > now() - interval '90 seconds')) as speaking,
      (m.last_seen > now() - interval '90 seconds') as active
    from public.konsey_members m
    join public.profiles p on p.id = m.user_id
    left join public.konsey_floor f
      on f.user_id = m.user_id
    -- Sınır içinde öncelik: konuşanlar → aktif dinleyenler → baygınlar.
    order by
      ((f.user_id is not null) and (m.last_seen > now() - interval '90 seconds')) desc,
      (m.last_seen > now() - interval '90 seconds') desc,
      m.joined_at
    limit 500
  )
  select coalesce(
           jsonb_agg(row_to_json(x)
                     order by x.speaking desc, x.active desc, x.joined_at),
           '[]'::jsonb)
    into v_result
    from (
      select * from live
      union all
      select
        m.user_id,
        p.username,
        p.first_name,
        p.last_name,
        p.avatar_path,
        p.is_verified,
        m.joined_at,
        f.granted_at,
        ((f.user_id is not null) and (m.last_seen > now() - interval '90 seconds')),
        (m.last_seen > now() - interval '90 seconds')
      from public.konsey_members m
      join public.profiles p on p.id = m.user_id
      left join public.konsey_floor f
        on f.user_id = m.user_id
      where m.user_id = auth.uid()
        and not exists (select 1 from live l where l.user_id = auth.uid())
    ) x;
  return v_result;
end;
$$;

revoke all on function public.konsey_members() from public, anon;
grant execute on function public.konsey_members() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Katılım bildirimi: yalnızca GERÇEK yeni katılım (upsert update'te
--    joined_at eski kalır, last_seen yenilenir → ikisi farklı → atla).
--    Hedef son 24 saatte aktif üyelerle sınırlı (maks 200) — kalıcı
--    üyelikte "tüm zamanların üyeleri"ne bildirim basılmaz.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_member_join_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name  text := public.konsey_display_name();
  v_actor text;
  v_member record;
begin
  -- ON CONFLICT DO UPDATE (yeniden katılım/heartbeat join) joined_at'i
  -- korur, last_seen'i yeniler → ikisi farklıysa bu gerçek bir "katılma"
  -- değil, mevcut üyenin tazelenmesidir; bildirim basma.
  if new.joined_at is distinct from new.last_seen then
    return new;
  end if;

  select coalesce(
           nullif(btrim(concat(p.first_name, ' ', p.last_name)), ''),
           '@' || p.username,
           'Bir üye')
    into v_actor
    from public.profiles p
   where p.id = new.user_id;

  for v_member in
    select m.user_id
      from public.konsey_members m
     where m.user_id <> new.user_id
       and m.last_seen > now() - interval '24 hours'
     order by m.last_seen desc
     limit 200
  loop
    perform public.tz_notify(
      v_member.user_id,
      new.user_id,
      'konsey_join',
      v_name,
      v_actor || ' aramıza katıldı',
      'konsey',
      'main',
      '/konsey'
    );
  end loop;

  return new;
end;
$$;

revoke all on function public.konsey_member_join_notify() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. "Hararetli" bildirimi: aktif konuşan sayısı ≥5 iken, son 7 günde aktif
--    olup şu an odada olmayan üyelere (en güncel 500) geri-çağırma.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_hot_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_name  text;
begin
  select count(*) into v_count
    from public.konsey_floor f
    join public.konsey_members m on m.user_id = f.user_id
   where m.last_seen > now() - interval '90 seconds';

  if v_count < 5 then
    return new;
  end if;

  if exists (
    select 1 from public.notifications
     where kind = 'konsey_hot'
       and created_at > now() - interval '45 minutes'
  ) then
    return new;
  end if;

  v_name := public.konsey_display_name();

  insert into public.notifications
    (user_id, actor_id, kind, title, body, entity_type, entity_id, route)
  select m.user_id,
         null,
         'konsey_hot',
         v_name || ' hararetli!',
         'Şu an ' || v_count || ' kişi konuşuyor — hemen katıl.',
         'konsey',
         'main',
         '/konsey'
    from public.konsey_members m
    join public.profiles p on p.id = m.user_id
   where m.last_seen <= now() - interval '90 seconds'
     and m.last_seen > now() - interval '7 days'
     and m.user_id <> new.user_id
     and p.account_status in ('active', 'restricted')
     and not exists (
       select 1 from public.notification_preferences np
        where np.user_id = m.user_id
          and 'konsey_hot' = any (coalesce(np.muted_kinds, '{}'::text[]))
     )
   order by m.last_seen desc
   limit 500;

  return new;
end;
$$;

revoke all on function public.konsey_floor_hot_notify() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Yetim floor süpürmesi: üyesi baygın (>90 sn) veya silinmiş konuşma
--    satırlarını dakikada bir temizle. Üyelik satırına DOKUNMAZ.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_cleanup()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.konsey_floor f
   where not exists (
     select 1 from public.konsey_members m
      where m.user_id = f.user_id
        and m.last_seen > now() - interval '90 seconds'
   );
end;
$$;

revoke all on function public.konsey_floor_cleanup() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule(jobname) from cron.job where jobname = 'konsey-floor-cleanup';
    exception when others then null;
    end;
    perform cron.schedule('konsey-floor-cleanup', '* * * * *', 'select public.konsey_floor_cleanup()');
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Söz kuyruğu artık kullanılmıyor — tetikleyici, fonksiyon ve tabloyu kaldır.
-- ---------------------------------------------------------------------------
drop trigger if exists konsey_floor_promote_trg on public.konsey_floor;
drop function if exists public.konsey_floor_promote();
drop table if exists public.konsey_floor_queue;

notify pgrst, 'reload schema';
