-- 0279: eski sürüm "takip et" -> arkadaşlık isteği (onay bekler, otomatik kabul değil)
-- 0278'de friend_sync_on_follow 'accepted' yazıyordu; onay sistemi gereği 'pending'e çekildi.
-- Kabul edilince friend_sync_follows tetikleyicisi karşılıklı user_follows satırlarını açar.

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
