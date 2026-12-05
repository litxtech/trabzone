-- ============================================================================
-- 0344 — KONSEY kalıcı üyelik
-- ============================================================================
--
-- Üyelik artık "manuel çıkış"a bağlı: konsey_members satırı kalp atışı
-- kesilse de silinmez; yalnızca konsey_leave / kick / ban_join siler.
--
--   - konsey_members() 90 sn filtresini kaldırır; her satıra `active`
--     bayrağı eklenir (son_seen taze → aktif). Baygın (away) üyeler
--     listede sönük gösterilir — istemci işi.
--   - 500 satırlık üst sınır konuşanları ve aktifleri önce alır; büyük
--     toplulukta baygın üyeler kırpılır (darboğaz koruması).
--   - Kalp atışı süpürmeleri AYNEN kalır: süresi geçen sözler silinir
--     (sıradakine devrolur) ve baygın üyelerin kuyruk satırları temizlenir
--     — uzak üye söz/kuyruk işgal edemez.
-- ============================================================================

create or replace function public.konsey_members()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  with live as (
    select
      m.user_id,
      p.username,
      p.first_name,
      p.last_name,
      p.avatar_path,
      p.is_verified,
      m.joined_at,
      f.granted_at as floor_granted_at,
      (f.user_id is not null) as speaking,
      (m.last_seen > now() - interval '90 seconds') as active
    from public.konsey_members m
    join public.profiles p on p.id = m.user_id
    left join public.konsey_floor f
      on f.user_id = m.user_id and f.expires_at > now()
    -- Sınır içinde öncelik: konuşanlar → aktif dinleyenler → baygınlar.
    order by (f.user_id is not null) desc,
             (m.last_seen > now() - interval '90 seconds') desc,
             m.joined_at
    limit 500
  )
  select coalesce(
           jsonb_agg(row_to_json(x)
                     order by x.speaking desc, x.active desc, x.joined_at),
           '[]'::jsonb)
    into v_result
    from (
      select * from live
      union all
      select
        m.user_id,
        p.username,
        p.first_name,
        p.last_name,
        p.avatar_path,
        p.is_verified,
        m.joined_at,
        f.granted_at,
        (f.user_id is not null),
        (m.last_seen > now() - interval '90 seconds')
      from public.konsey_members m
      join public.profiles p on p.id = m.user_id
      left join public.konsey_floor f
        on f.user_id = m.user_id and f.expires_at > now()
      where m.user_id = auth.uid()
        and not exists (select 1 from live l where l.user_id = auth.uid())
    ) x;
  return v_result;
end;
$$;

revoke all on function public.konsey_members() from public, anon;
grant execute on function public.konsey_members() to authenticated;
