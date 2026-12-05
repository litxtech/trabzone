-- konsey_join bildirimi: yalnızca son 90 sn'de aktif üyelere gidiyordu;
-- odada kimse aktif değilse hiç üretilmiyordu. Üyelik kalıcı olduğu için
-- bildirim artık tüm üyelere gider (katılan hariç). tz_notify mute/engel/
-- hesap durumu kontrollerini yine kendisi yapar.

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
