-- 0253: Admin "tüm haberleri sil" — yayınlanmış tüm haber gönderilerini
-- kalıcı olarak kaldırır. Kapsam:
--   1) ai_news_publications.post_id ile bağlı AI haber gönderileri
--   2) live_news.post_id ile bağlı canlı haber gönderileri
--   3) Yayıncı hesabının (ai_news_settings.publisher_username) tüm gönderileri
-- posts silinince post_media / post_likes / comments / ai_news_publications /
-- live_news satırları cascade ile düşer. ai_news_events ve draft kayıtları
-- pipeline bütünlüğü için korunur (status='published' kalır; aynı olay
-- yeniden yayınlanmaz).

create or replace function public.admin_delete_all_news_posts(p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin  uuid := public.tz_admin_require('news.manage', false);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_ids    uuid[];
  v_count  integer;
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select coalesce(array_agg(distinct p.id), '{}'::uuid[])
    into v_ids
    from public.posts p
   where exists (
           select 1 from public.ai_news_publications ap where ap.post_id = p.id
         )
      or exists (
           select 1 from public.live_news ln where ln.post_id = p.id
         )
      or p.author_id in (
           select pr.id
             from public.profiles pr
            where pr.username = (
              select s.publisher_username
                from public.ai_news_settings s
               where s.id
            )
         );

  v_count := coalesce(array_length(v_ids, 1), 0);

  if v_count > 0 then
    delete from public.posts where id = any (v_ids);
  end if;

  insert into public.ai_news_audit_logs (actor_id, action, target_type, target_id, metadata)
  values (
    v_admin,
    'news.purge_all',
    'posts',
    'all',
    jsonb_build_object('reason', v_reason, 'deleted', v_count)
  );

  perform public.tz_admin_audit(
    'news.purge_all',
    'Tüm haber gönderileri kalıcı olarak silindi',
    'posts',
    'all',
    jsonb_build_object('reason', v_reason, 'deleted', v_count),
    'success'
  );

  return jsonb_build_object('deleted', v_count);
end;
$$;

revoke all on function public.admin_delete_all_news_posts(text) from public, anon;
grant execute on function public.admin_delete_all_news_posts(text) to authenticated;
