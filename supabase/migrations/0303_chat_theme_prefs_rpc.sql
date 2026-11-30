-- Sohbet tema tercihlerinin atomik kaydı.
-- user_preferences'ta INSERT policy/grant yok (satır profil trigger'ıyla
-- oluşur); eksik satır ihtimaline karşı security definer RPC ile upsert.
create or replace function public.chat_theme_prefs_save(p_theme jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  insert into public.user_preferences (user_id, chat_theme)
  values (v_uid, p_theme)
  on conflict (user_id)
  do update set chat_theme = excluded.chat_theme;

  return p_theme;
end;
$$;

grant execute on function public.chat_theme_prefs_save(jsonb) to authenticated;
