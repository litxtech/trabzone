-- 0278: Tek sosyal bağ — onaylı arkadaşlık.
--
-- Hedef: "takip et" ve "arkadaş ekle" iki ayrı sistem yerine tek bağ:
-- arkadaşlık isteği → karşılıklı onay → arkadaş. Eski sürüm uyumu için
-- `user_follows` ve takip RPC'leri KORUNUR; yeni arkadaşlık `is_following`
-- üzerinden tüm görünürlük kurallarına otomatik dahil olur.
--
-- 1) is_following = takip VEYA arkadaş (engel her iki yönde de hariç)
-- 2) list_friends / friend_count / friend_remove RPC'leri
-- 3) Mevcut takipler accepted friend_request'e dönüştürülür
-- 4) Trigger'lar: eski sürümden gelen takip -> arkadaşlık;
--    arkadaşlık onayı -> karşılıklı takip satırları (sayaçlar senkron)

set search_path = public;

-- ---------------------------------------------------------------------------
-- 1) is_following: takip veya arkadaşlık yeterli
-- ---------------------------------------------------------------------------
create or replace function public.is_following(p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    exists (
      select 1
      from public.user_follows f
      where f.follower_id = auth.uid()
        and f.following_id = p_target
        and not public.is_blocked(auth.uid(), p_target)
    )
    or (
      not public.is_blocked(auth.uid(), p_target)
      and public.are_friends(auth.uid(), p_target)
    )
  );
$$;

revoke all on function public.is_following(uuid) from public, anon;
grant execute on function public.is_following(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) list_friends: bir kullanıcının arkadaş listesi
--    p_user_id null -> kendi listem; başka kullanıcı -> profil içeriğini
--    görebiliyorsam onların listesi (public/followers/private kuralları
--    can_view_profile_content üzerinden).
-- ---------------------------------------------------------------------------
create or replace function public.list_friends(p_user_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_uid);
begin
  if v_uid is null then
    raise exception 'auth_required' using errcode = '28000';
  end if;

  if v_target <> v_uid
     and not public.can_view_profile_content(v_target)
     and not public.are_friends(v_uid, v_target) then
    return jsonb_build_object('items', '[]'::jsonb, 'count', 0);
  end if;

  return jsonb_build_object(
    'count', (
      select count(*)::int
      from public.friend_requests r
      join public.profiles fp on fp.id = case when r.sender_id = v_target then r.receiver_id else r.sender_id end
      where r.status = 'accepted'
        and (r.sender_id = v_target or r.receiver_id = v_target)
        and fp.account_status = 'active'
        and not public.is_blocked(v_uid, fp.id)
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', fp.id,
        'username', fp.username,
        'first_name', fp.first_name,
        'last_name', fp.last_name,
        'avatar_path', fp.avatar_path,
        'city', fp.city,
        'is_verified', coalesce(fp.is_verified, false),
        'is_supporter', public.tz_is_supporter(fp.id),
        'is_founder', public.tz_is_founder(fp.id),
        'friends_since', r.responded_at,
        'relation_to_me', case
          when fp.id = v_uid then 'self'
          when exists (
            select 1 from public.friend_requests x
            where x.status = 'accepted'
              and ((x.sender_id = v_uid and x.receiver_id = fp.id)
                or (x.sender_id = fp.id and x.receiver_id = v_uid))
          ) then 'friend'
          when exists (
            select 1 from public.friend_requests x
            where x.status = 'pending' and x.sender_id = v_uid and x.receiver_id = fp.id
          ) then 'out'
          when exists (
            select 1 from public.friend_requests x
            where x.status = 'pending' and x.sender_id = fp.id and x.receiver_id = v_uid
          ) then 'in'
          else 'none'
        end
      ) order by r.responded_at desc nulls last)
      from public.friend_requests r
      join public.profiles fp
        on fp.id = case when r.sender_id = v_target then r.receiver_id else r.sender_id end
      where r.status = 'accepted'
        and (r.sender_id = v_target or r.receiver_id = v_target)
        and fp.account_status = 'active'
        and not public.is_blocked(v_uid, fp.id)
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.list_friends(uuid) from public, anon;
grant execute on function public.list_friends(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3) friend_count: istatistik satırı için hafif sayaç
-- ---------------------------------------------------------------------------
create or replace function public.friend_count(p_user_id uuid default null)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_target uuid := coalesce(p_user_id, v_uid);
begin
  if v_uid is null then
    return 0;
  end if;
  if v_target <> v_uid
     and not public.can_view_profile_content(v_target)
     and not public.are_friends(v_uid, v_target) then
    return 0;
  end if;
  return (
    select count(*)::int
    from public.friend_requests r
    join public.profiles fp
      on fp.id = case when r.sender_id = v_target then r.receiver_id else r.sender_id end
    where r.status = 'accepted'
      and (r.sender_id = v_target or r.receiver_id = v_target)
      and fp.account_status = 'active'
      and not public.is_blocked(v_uid, fp.id)
  );
end;
$$;

revoke all on function public.friend_count(uuid) from public, anon;
grant execute on function public.friend_count(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) friend_remove: arkadaşlığı ve otomatik oluşan takip bağını koparır.
--    İki taraftan biri de çağırabilir; engel/engel kontrolü yok (kendi
--    arkadaşını çıkarmak serbest).
-- ---------------------------------------------------------------------------
create or replace function public.friend_remove(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or p_user_id is null or p_user_id = v_uid then
    return;
  end if;

  delete from public.friend_requests r
  where r.status = 'accepted'
    and ((r.sender_id = v_uid and r.receiver_id = p_user_id)
      or (r.sender_id = p_user_id and r.receiver_id = v_uid));

  delete from public.user_follows f
  where (f.follower_id = v_uid and f.following_id = p_user_id)
     or (f.follower_id = p_user_id and f.following_id = v_uid);
end;
$$;

revoke all on function public.friend_remove(uuid) from public, anon;
grant execute on function public.friend_remove(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Mevcut takipler -> arkadaşlık (tek seferlik veri göçü)
--    Bekleyen istek varsa dokunulmaz; alıcı zaten kabul edebilir.
-- ---------------------------------------------------------------------------
insert into public.friend_requests (sender_id, receiver_id, status, responded_at)
select f.follower_id, f.following_id, 'accepted', now()
from public.user_follows f
where not public.is_blocked(f.follower_id, f.following_id)
  and not exists (
    select 1
    from public.friend_requests r
    where r.status in ('pending', 'accepted')
      and least(r.sender_id, r.receiver_id) = least(f.follower_id, f.following_id)
      and greatest(r.sender_id, r.receiver_id) = greatest(f.follower_id, f.following_id)
  );

-- ---------------------------------------------------------------------------
-- 6) Eski sürüm uyumu: user_follows INSERT -> otomatik arkadaşlık
--    (yalnızca alıcı arkadaşlık isteklerini kabul ediyorsa)
-- ---------------------------------------------------------------------------
create or replace function public.friend_sync_on_follow()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_blocked(new.follower_id, new.following_id) then
    return new;
  end if;
  if not public.accepts_friend_requests(new.following_id) then
    return new;
  end if;
  if exists (
    select 1
    from public.friend_requests r
    where least(r.sender_id, r.receiver_id) = least(new.follower_id, new.following_id)
      and greatest(r.sender_id, r.receiver_id) = greatest(new.follower_id, new.following_id)
  ) then
    return new;
  end if;

  insert into public.friend_requests (sender_id, receiver_id, status)
  values (new.follower_id, new.following_id, 'pending');
  return new;
end;
$$;

drop trigger if exists friend_sync_on_follow on public.user_follows;
create trigger friend_sync_on_follow
  after insert on public.user_follows
  for each row execute function public.friend_sync_on_follow();

-- ---------------------------------------------------------------------------
-- 7) Arkadaşlık onayı -> karşılıklı takip satırları
--    (eski sürüm "takipçi" listeleri/sayaçları arkadaşları da saysın)
-- ---------------------------------------------------------------------------
create or replace function public.friend_sync_follows()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status <> 'accepted' then
    return new;
  end if;
  insert into public.user_follows (follower_id, following_id)
  values (new.sender_id, new.receiver_id)
  on conflict do nothing;
  insert into public.user_follows (follower_id, following_id)
  values (new.receiver_id, new.sender_id)
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists friend_sync_follows on public.friend_requests;
create trigger friend_sync_follows
  after insert or update on public.friend_requests
  for each row execute function public.friend_sync_follows();
