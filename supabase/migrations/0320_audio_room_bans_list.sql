-- 0320: ses odası ban listesi — moderatörlerin "Yasaklılar" sekmesinde
-- odadan uzaklaştırılmış kullanıcıları görüp banı kaldırabilmesi için
-- salt-okunur liste RPC'si.

create or replace function public.audio_room_bans_list(p_room_id uuid)
returns table (
  user_id uuid,
  username text,
  first_name text,
  last_name text,
  avatar_path text,
  reason text,
  banned_at timestamptz,
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not public.audio_room_is_mod(p_room_id, v_uid) then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  return query
  select
    b.user_id,
    p.username,
    p.first_name,
    p.last_name,
    p.avatar_path,
    (array_agg(b.reason order by b.created_at desc))[1] as reason,
    min(b.created_at) as banned_at,
    max(b.expires_at) as expires_at
  from public.audio_room_bans b
  join public.profiles p on p.id = b.user_id
  where b.room_id = p_room_id
    and b.kind = 'room'
    and (b.expires_at is null or b.expires_at > now())
  group by b.user_id, p.username, p.first_name, p.last_name, p.avatar_path
  order by min(b.created_at) desc
  limit 200;
end;
$$;

revoke all on function public.audio_room_bans_list(uuid) from public, anon;
grant execute on function public.audio_room_bans_list(uuid) to authenticated;
