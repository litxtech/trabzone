-- Repost kendi hız limiti kovasına ayrılır.
-- Önceki sürüm `post_create` kovasını (20/gün) paylaşıyordu: normal gönderi
-- kotası dolunca her alıntı "rate_limited" ile reddediliyordu. Alıntılar
-- artık `post_repost` (60/gün) üzerinden sayılır; gönderi kotası etkilenmez.
-- (fonksiyon gövdesi 0416'dan birebir, yalnızca action_code değişti)
create or replace function public.feed_repost(p_post_id uuid, p_body text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_body   text := nullif(trim(coalesce(p_body, '')), '');
  v_source public.posts%rowtype;
  v_root   uuid;
  v_vis    text := 'public';
  v_id     uuid;
begin

  if not public.can_view_post(p_post_id) then
    raise exception 'content_unavailable' using errcode = '22023';
  end if;

  select * into v_source from public.posts where id = p_post_id;
  if v_source.id is null or v_source.author_id = v_uid then
    raise exception 'cannot_resha_re' using errcode = '22023';
  end if;
  if v_source.moderation_status <> 'visible' or v_source.archived_at is not null then
    raise exception 'content_unavailable' using errcode = '22023';
  end if;
  if v_body is not null and char_length(v_body) > 4000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  -- Çocuk hesaplar herkese açık paylaşım yapamaz (feed_create_post ile aynı kural).
  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
  end if;

  perform public.safety_check_rate('post_repost', 60, interval '1 day');

  -- Zincir tek karede kalır: yeniden paylaşım her zaman kök gönderiye bağlanır.
  v_root := coalesce(v_source.repost_of_id, v_source.id);

  insert into public.posts (author_id, body, visibility, surface, repost_of_id, is_repost)
  values (v_uid, v_body, v_vis, 'feed', v_root, true)
  returning id into v_id;

  update public.posts set share_count = share_count + 1 where id = v_source.id;

  return public.tz_post_json(v_id, v_uid);
end;
$function$;

revoke all on function public.feed_repost(uuid, text) from public, anon, authenticated;
grant execute on function public.feed_repost(uuid, text) to authenticated;
