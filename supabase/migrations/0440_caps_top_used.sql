-- ---------------------------------------------------------------------------
-- CAPS — "Sevilen Capslar": en çok kullanılan (repost edilen) capsler
-- ---------------------------------------------------------------------------
-- Kullanım ölçüsü: bir caps'in başka kullanıcılar tarafından kaç KEZ değil,
-- kaç KİŞİ tarafından repost edildiği. Aynı kullanıcı aynı capsi kaç kez
-- repost ederse etsin tek sayılır (count distinct). Caps'in kendi sahibinin
-- repost'u da sayılmaz — metrik "topluluk bu capsi kaç kişi kullandı" demektir.
--
-- Dönüş: { items: caps_post_json[] + use_count + last_used_at }
-- ---------------------------------------------------------------------------

create or replace function public.caps_top_used(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  return jsonb_build_object(
    'items',
    coalesce((
      select jsonb_agg(ranked.item order by ranked.use_count desc, ranked.last_used desc)
      from (
        select
          count(distinct r.author_id) as use_count,
          max(r.created_at) as last_used,
          (
            public.caps_post_json(p.id, v_uid)
            || jsonb_build_object(
                 'use_count', count(distinct r.author_id),
                 'last_used_at', max(r.created_at)
               )
          ) as item
        from public.caps_posts r
        join public.caps_posts p on p.id = r.repost_of
        where r.status = 'active'
          and p.status = 'active'
          -- Sahibinin kendi repost'u "kullanan kişi" sayılmaz.
          and r.author_id <> p.author_id
          -- Engelleyen/engellenen yazarın caps'i gösterilmez (akışla aynı kural).
          and (v_uid is null or not exists (
            select 1 from public.user_blocks b
            where (b.blocker_id = v_uid and b.blocked_id = p.author_id)
               or (b.blocker_id = p.author_id and b.blocked_id = v_uid)
          ))
        group by p.id
        order by use_count desc, last_used desc
        limit greatest(1, least(coalesce(p_limit, 20), 50))
      ) ranked
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.caps_top_used(integer) from public, anon;
grant execute on function public.caps_top_used(integer) to authenticated;
