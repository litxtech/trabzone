-- Caps'lerim sıralaması: kullanıcı kendi caps'lerini yeniden sıralar; kayıt
-- `position` kolonunda kalıcıdır (cihazlar arası aynı kalır). Yeni caps'ler
-- position=0 doğar → `position asc` ile en üstte görünür; ilk manuel
-- sıralamada tüm kayıtlar 1..n numaralanır.
alter table public.caps_posts
  add column if not exists position integer not null default 0;

-- caps_mine: sıralama artık (position asc, created_at desc). İmleç bu bileşik
-- anahtarı "pos|created_at" metniyle taşır; eski timestamptz imzası kaldırılır.
drop function if exists public.caps_mine(int, timestamptz);

create or replace function public.caps_mine(p_limit int default 24, p_cursor text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60);
  v_cur_pos int;
  v_cur_created timestamptz;
  v_ids uuid[];
  v_pos int[];
  v_times timestamptz[];
  v_count int;
  v_next text;
  v_items jsonb;
begin
  if p_cursor is not null then
    v_cur_pos := split_part(p_cursor, '|', 1)::int;
    v_cur_created := split_part(p_cursor, '|', 2)::timestamptz;
  end if;

  select array_agg(t.id order by t.position asc, t.created_at desc),
         array_agg(t.position order by t.position asc, t.created_at desc),
         array_agg(t.created_at order by t.position asc, t.created_at desc)
    into v_ids, v_pos, v_times
    from (
      select id, position, created_at
        from public.caps_posts
       where author_id = v_uid and status <> 'deleted'
         and (
           p_cursor is null
           or position > v_cur_pos
           or (position = v_cur_pos and created_at < v_cur_created)
         )
       order by position asc, created_at desc
       limit v_limit + 1
    ) t;

  v_count := coalesce(array_length(v_ids, 1), 0);
  if v_count > v_limit then
    -- +1'inci satır "daha var mı" probu; imleç son DÖNEN kayıtta kalır ki
    -- prob satırı sonraki sayfada doğal olarak yer alsın.
    v_next := v_pos[v_limit]::text || '|' || v_times[v_limit]::text;
    v_ids := v_ids[1:v_limit];
  end if;

  select coalesce(
           jsonb_agg(public.caps_post_json(u.id, v_uid) order by u.ord),
           '[]'::jsonb)
    into v_items
    from unnest(v_ids) with ordinality as u(id, ord);

  return jsonb_build_object('items', v_items, 'next_cursor', v_next);
end;
$$;

revoke all on function public.caps_mine(int, text) from public, anon, authenticated;
grant execute on function public.caps_mine(int, text) to authenticated;

-- Sıralama: istemci görünen tüm id'leri yeni sırasıyla gönderir. Listede
-- olmayan (yüklenmemiş sayfalardaki) kayıtlar mevcut sıralarını koruyarak
-- sona eklenir; yalnızca sahibinin caps'leri güncellenir.
create or replace function public.caps_reorder(p_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_base int := coalesce(array_length(p_ids, 1), 0);
begin
  update public.caps_posts p
     set position = u.ord,
         updated_at = now()
    from (select id, ord from unnest(p_ids) with ordinality as u(id, ord)) u
   where p.id = u.id and p.author_id = v_uid and p.status <> 'deleted';

  update public.caps_posts p
     set position = v_base + u.ord
    from (
      select id, row_number() over (order by position asc, created_at desc) as ord
        from public.caps_posts
       where author_id = v_uid and status <> 'deleted'
         and (p_ids is null or not (id = any(p_ids)))
    ) u
   where p.id = u.id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_reorder(uuid[]) from public, anon, authenticated;
grant execute on function public.caps_reorder(uuid[]) to authenticated;
