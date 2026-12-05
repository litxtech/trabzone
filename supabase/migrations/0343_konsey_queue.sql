-- 0343: KONSEY ölçek sertleştirmesi — sunucu taraflı FIFO söz kuyruğu,
-- otomatik terfi ve konuşan önceliği (ducking) altyapısı.
--
-- Sorun: söz hakkı doluyken basılı tutan her istemci 1.5 sn'de bir
-- konsey_floor_acquire çağırıyordu; binlerce eşzamanlı basışta istek
-- seli oluşurdu ve sıra adaleti istemciye bağlıydı.
--
-- Çözüm:
--   konsey_floor_queue : basılı tutup sıra bekleyenler. user_id
--                        konsey_members'a cascade bağlı — ayrılan/atılan
--                        üyenin sırası kendiliğinden düşer. Realtime
--                        yayınına ALINMAZ (binlerce satır fan-out seli
--                        üretmesin); istemci kendi satırını konsey_floor
--                        INSERT'inden öğrenir.
--   Tetikleyici        : konsey_floor'dan satır silinince (bırakma, süre
--                        dolması, moderasyon) en uzun bekleyen üye otomatik
--                        söze alınır — istemci bağımlılığı sıfır.
--   Süpürme            : konsey_heartbeat her 30 sn'de süresi dolan söz
--                        satırlarını siler → tetikleyici sıradakini alır.
--   Öncelik            : konsey_members() artık floor_granted_at döner;
--                        istemci en erken söz alanı tam ses, diğerlerini
--                        kısık çalar (ducking).

create table if not exists public.konsey_floor_queue (
  user_id      uuid primary key references public.konsey_members (user_id) on delete cascade,
  requested_at timestamptz not null default now()
);

alter table public.konsey_floor_queue enable row level security;

-- Kuyruk herkesçe görülebilir (sıra konumu gösterimi); yazma yalnızca RPC.
drop policy if exists konsey_floor_queue_select on public.konsey_floor_queue;
create policy konsey_floor_queue_select on public.konsey_floor_queue
  for select to authenticated using (true);

revoke all on public.konsey_floor_queue from anon, authenticated;
grant select on public.konsey_floor_queue to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_floor_promote: floor satırı silindiğinde en uzun bekleyeni söze al.
-- 'speak' banlı sıradakiler atlanır (sıraları korunur, engel açılınca alırlar).
-- FOR EACH ROW → silinen her satır tek boşluk açar, tek terfi yapar.
-- skip locked: eşzamanlı silmeler farklı sıradakileri güvenle terfi ettirir.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_promote()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next uuid;
begin
  select q.user_id into v_next
    from public.konsey_floor_queue q
    join public.konsey_members m
      on m.user_id = q.user_id
     and m.last_seen > now() - interval '90 seconds'
   where not exists (
     select 1 from public.konsey_bans b
      where b.user_id = q.user_id
        and b.kind = 'speak'
        and (b.expires_at is null or b.expires_at > now())
   )
   order by q.requested_at
   limit 1
   for update of q skip locked;

  if v_next is null then
    return null;
  end if;

  delete from public.konsey_floor_queue where user_id = v_next;

  insert into public.konsey_floor (user_id, granted_at, expires_at)
  values (v_next, now(), now() + interval '45 seconds')
  on conflict (user_id) do nothing;

  return null;
end;
$$;

drop trigger if exists konsey_floor_promote_trg on public.konsey_floor;
create trigger konsey_floor_promote_trg
  after delete on public.konsey_floor
  for each row execute function public.konsey_floor_promote();

-- ---------------------------------------------------------------------------
-- konsey_leave: üyelik, söz ve sıra birlikte kapanır. (kuyruk FK cascade
-- ile de düşer; açık silme savunma amaçlı)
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
  delete from public.konsey_floor_queue where user_id = v_uid;
  delete from public.konsey_floor where user_id = v_uid;
  delete from public.konsey_members where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_leave() from public, anon;
grant execute on function public.konsey_leave() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_floor_release: parmak bırakılınca söz VE sıra iade edilir.
-- ---------------------------------------------------------------------------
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
  delete from public.konsey_floor_queue where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_floor_release() from public, anon;
grant execute on function public.konsey_floor_release() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_heartbeat: üyeyi canlı tutar; söz süresini uzatır; süresi geçmiş
-- sözleri süpürür (tetikleyici sıradakini terfi ettirir) ve kalp atışı
-- kesilmiş üyelerin kuyruk satırlarını temizler.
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
  update public.konsey_floor
    set expires_at = now() + interval '45 seconds'
    where user_id = v_uid and expires_at > now();

  -- Süresi geçen sözleri süpür → tetikleyici sıradakini terfi ettirir.
  delete from public.konsey_floor where expires_at <= now();
  -- Kalp atışı kesilmiş üyeler kuyrukta kalmasın.
  delete from public.konsey_floor_queue q
   where not exists (
     select 1 from public.konsey_members m
      where m.user_id = q.user_id
        and m.last_seen > now() - interval '90 seconds'
   );
end;
$$;

revoke all on function public.konsey_heartbeat() from public, anon;
grant execute on function public.konsey_heartbeat() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_floor_acquire: doluysa kuyruğa gir. `on conflict do nothing`
-- İLK basışın requested_at konumunu korur → gerçek FIFO adaleti.
-- ---------------------------------------------------------------------------
create or replace function public.konsey_floor_acquire()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_count int;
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

  -- Süresi geçen söz haklarını süpür (istemci bırakmadan kopmuş olabilir).
  delete from public.konsey_floor where expires_at <= now();

  -- Zaten sözdeyse yenile ve devam et.
  update public.konsey_floor
    set expires_at = now() + interval '45 seconds'
    where user_id = v_uid;
  if found then
    return jsonb_build_object('status', 'granted');
  end if;

  select count(*) into v_count from public.konsey_floor;
  if v_count >= 4 then
    -- Kuyruğa gir: ilk basışın konumu korunur, tetikleyici sırayı ilerletir.
    insert into public.konsey_floor_queue (user_id)
    values (v_uid)
    on conflict (user_id) do nothing;
    return jsonb_build_object('status', 'queued');
  end if;

  insert into public.konsey_floor (user_id, granted_at, expires_at)
  values (v_uid, now(), now() + interval '45 seconds')
  on conflict (user_id) do nothing;

  return jsonb_build_object('status', 'granted');
end;
$$;

revoke all on function public.konsey_floor_acquire() from public, anon;
grant execute on function public.konsey_floor_acquire() to authenticated;

-- ---------------------------------------------------------------------------
-- konsey_members: canlı üye listesi + konuşma durumu + söz zamanı.
-- floor_granted_at, istemcinin "ilk basan tam ses, diğerleri kısık"
-- kuralını uygulaması için gerekli. Liste 500 satırla sınırlı; çağıranın
-- kendi satırı kapsama dışında kalsa bile eklenir (katılım görünümü
-- bozulmasın).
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
      (f.user_id is not null) as speaking
    from public.konsey_members m
    join public.profiles p on p.id = m.user_id
    left join public.konsey_floor f
      on f.user_id = m.user_id and f.expires_at > now()
    where m.last_seen > now() - interval '90 seconds'
    order by (f.user_id is not null) desc, m.joined_at
    limit 500
  )
  select coalesce(jsonb_agg(row_to_json(x) order by x.speaking desc, x.joined_at), '[]')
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
        (f.user_id is not null)
      from public.konsey_members m
      join public.profiles p on p.id = m.user_id
      left join public.konsey_floor f
        on f.user_id = m.user_id and f.expires_at > now()
      where m.user_id = auth.uid()
        and m.last_seen > now() - interval '90 seconds'
        and not exists (select 1 from live l where l.user_id = auth.uid())
    ) x;
  return v_result;
end;
$$;

revoke all on function public.konsey_members() from public, anon;
grant execute on function public.konsey_members() to authenticated;
