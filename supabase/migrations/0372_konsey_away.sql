-- ============================================================================
-- 0372 — KONSEY anlık "baygın" işareti (uygulama arka plana geçince)
-- ============================================================================
--
-- İstemci uygulama arka plana/ölü duruma geçtiğinde bu RPC'yi çağırır:
-- üyelik satırı silinmez (kalıcı üyelik), yalnızca last_seen eşiğin
-- gerisine çekilir → konsey_members() `active=false` döner ve UPDATE
-- realtime olayı izleyicilerin listesini anında tazeler. Avatar ~90 sn
-- beklemeden soluklaşır.
--
-- Söz hakkı ve kuyruk satırları da iade edilir: baygın üye sıra işgal
-- edemez; floor silinmesi tetikleyiciyle sıradaki üyeyi terfi ettirir.
--
-- Uygulama öldürülürse RPC ulaşmayabilir — 90 sn'lik last_seen eşiği
-- yedek olarak devrededir (eski davranış).
-- ============================================================================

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
  delete from public.konsey_floor_queue where user_id = v_uid;
  update public.konsey_members
    set last_seen = now() - interval '10 minutes'
    where user_id = v_uid;
end;
$$;

revoke all on function public.konsey_away() from public, anon;
grant execute on function public.konsey_away() to authenticated;
