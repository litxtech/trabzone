-- Gönderiyi beğenen kullanıcıların listesi (basılı tutma ile açılan sheet).
-- Görünürlük post_likes politikasıyla aynı: gönderiyi görebilen herkes listeyi
-- okuyabilir; engellenenler ve pasif hesaplar hariç tutulur.

create or replace function public.post_likers(
  p_post_id uuid,
  p_limit    integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 100);
begin
  if not public.can_view_post(p_post_id) then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(item order by (item->>'liked_at')::timestamptz desc)
        from (
          select jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'city', p.city,
            'is_verified', p.is_verified,
            'is_founder', public.tz_is_founder(p.id),
            'liked_at', l.created_at
          ) as item
          from public.post_likes l
            join public.profiles p on p.id = l.user_id
          where l.post_id = p_post_id
            and p.account_status = 'active'
            and not public.is_blocked(v_uid, p.id)
          order by l.created_at desc
          limit v_limit
        ) t
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.post_likers(uuid, integer) from public, anon;
grant execute on function public.post_likers(uuid, integer) to authenticated;
