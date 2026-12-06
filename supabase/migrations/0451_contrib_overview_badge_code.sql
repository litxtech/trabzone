-- 0451: contrib_overview rozet sorgusu düzeltmesi
--
-- 0449'daki contrib_overview, user_contrib_badges tablosunda var olmayan
-- `b.code` kolonunu okuyordu (doğrusu `b.badge_code`). Fonksiyon RETURN
-- ifadesine ulaşınca "column b.code does not exist" ile patlıyor ve
-- Check-in Dünyam ekranındaki puan/rozet/görev verisinin tamamı boş
-- dönüyordu. Gövdenin geri kalanı (görev döngüsü, puan özeti, son
-- hareketler) aynı; yalnızca rozet alt sorgusu düzeltilir.

create or replace function public.contrib_overview()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_stats jsonb := public.tz_contrib_stats(v_uid);
  v_quests jsonb := '[]'::jsonb;
  v_quest jsonb;
  v_rule jsonb;
  v_progress integer;
  v_done boolean;
begin
  -- Görev ilerlemesi; hedefi aşanlar için puan bir kez yazılır (dedup).
  for v_quest in
    select value from jsonb_array_elements(
      coalesce((
        select value from public.app_settings where key = 'contrib.quests'
      ), '[]'::jsonb))
  loop
    v_rule := v_quest -> 'rule';
    v_progress := case v_rule ->> 'type'
      when 'distinct_places' then coalesce((v_stats ->> 'distinct_checkin_places')::integer, 0)
      when 'approved_suggestions' then coalesce((v_stats ->> 'approved_suggestions')::integer, 0)
      when 'approved_media' then coalesce((v_stats ->> 'approved_media')::integer, 0)
      when 'district_checkins' then coalesce((
        select count(distinct a.place_id) from public.activities a
        join public.places p on p.id = a.place_id
        join public.districts d on d.id = p.district_id
        where a.user_id = v_uid and a.place_id is not null
          and d.slug = v_rule ->> 'district_slug'), 0)
      when 'category_checkins' then coalesce((
        select count(distinct a.place_id) from public.activities a
        join public.places p on p.id = a.place_id
        join public.place_category_relations r on r.place_id = p.id
        join public.place_categories pc on pc.id = r.category_id
        where a.user_id = v_uid
          and pc.slug = v_rule ->> 'category_slug'
          and (v_rule ->> 'window_days' is null
               or a.created_at > now() - (v_rule ->> 'window_days')::integer * interval '1 day')), 0)
      else 0
    end;
    v_done := v_progress >= coalesce((v_rule ->> 'count')::integer, 1);
    if v_done then
      -- Görev kimliği source_type'a gömülür: her görev yalnızca bir kez
      -- puanlandırılır, farklı görevler dedup anahtarını çakıştırmaz.
      perform public.tz_points_award(
        v_uid, 'quest_completed', coalesce((v_quest ->> 'points')::integer, 0),
        'quest:' || left(coalesce(v_quest ->> 'id', ''), 60), null,
        left(coalesce(v_quest ->> 'title', ''), 120));
    end if;
    v_quests := v_quests || jsonb_build_object(
      'id', v_quest ->> 'id',
      'title', v_quest ->> 'title',
      'description', v_quest ->> 'description',
      'icon', v_quest ->> 'icon',
      'points', coalesce((v_quest ->> 'points')::integer, 0),
      'target', coalesce((v_rule ->> 'count')::integer, 1),
      'progress', v_progress,
      'done', v_done
    );
  end loop;

  perform public.tz_contrib_eval_badges(v_uid);

  return jsonb_build_object(
    'points', coalesce((
      select sum(points) from public.user_points_ledger
      where user_id = v_uid and status = 'granted'), 0),
    'stats', v_stats,
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'code', b.badge_code, 'title', cb.title_tr, 'description', cb.description_tr,
        'icon', cb.icon, 'earned_at', b.earned_at
      ) order by b.earned_at desc)
      from public.user_contrib_badges b
      join public.contrib_badges cb on cb.code = b.badge_code
      where b.user_id = v_uid
    ), '[]'::jsonb),
    'quests', v_quests,
    'recent_points', coalesce((
      select jsonb_agg(jsonb_build_object(
        'points', l.points, 'reason', l.reason, 'note', l.note,
        'created_at', l.created_at
      ) order by l.created_at desc)
      from (
        select * from public.user_points_ledger
        where user_id = v_uid order by created_at desc limit 15
      ) l
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.contrib_overview() from public, anon;
grant execute on function public.contrib_overview() to authenticated;
