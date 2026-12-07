-- =====================================================================
-- 0466 — announcements_list CTE kapsam hatası düzeltmesi
--
-- 0462'deki fonksiyon `base` CTE'sini yalnızca ilk SELECT'e bağlı
-- tanımlıyordu; `v_last` için yazılan ikinci SELECT aynı CTE'yi
-- göremiyordu (CTE'ler tek statement kapsamında yaşar). Sonuç:
-- "relation base does not exist" → istemcide "Duyurular yüklenmedi".
--
-- Devam imleci artık ikinci tarama yerine zaten üretilmiş `v_items`
-- jsonb'sinin son öğesinden türetiliyor; davranış aynı, sorgu azalır.
-- =====================================================================
begin;

create or replace function public.announcements_list(
  p_cursor text default null,
  p_limit  integer default 20,
  p_tab    text default 'all'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid       uuid := public.tz_require_uid();
  v_limit     integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_tab       text := lower(coalesce(nullif(btrim(p_tab), ''), 'all'));
  v_pin_rank  integer := 1;
  v_ts        timestamptz;
  v_id        uuid;
  v_items     jsonb;
  v_has_more  boolean := false;
  v_last_item jsonb;
  v_next_cursor text;
begin
  if p_cursor is not null and p_cursor <> '' then
    begin
      v_pin_rank := case when split_part(p_cursor, '|', 1) = '0' then 0 else 1 end;
      v_ts := nullif(split_part(p_cursor, '|', 2), '')::timestamptz;
      v_id := nullif(split_part(p_cursor, '|', 3), '')::uuid;
      if v_ts is null or v_id is null then
        v_pin_rank := null; v_ts := null; v_id := null;
      end if;
    exception when others then
      v_pin_rank := null; v_ts := null; v_id := null;
    end;
  end if;

  with base as (
    select r.user_id, r.viewed_at, r.read_at, r.completed_at,
           r.favorited_at, r.marked_unread_at,
           a.id, a.title, a.subtitle, a.type, a.excerpt, a.cover_image,
           a.published_at, a.pinned,
           (case when a.pinned then 0 else 1 end) as pin_rank,
           coalesce(p.display_name, 'Trabzone Ekibi') as author_name
    from public.announcement_recipients r
    join public.announcements a on a.id = r.announcement_id
    left join public.profiles p on p.id = a.created_by
    where r.user_id = v_uid
      and a.status = 'published'
      and (a.expires_at is null or a.expires_at > now())
      and r.hidden_at is null
      and (v_tab = 'all'
           or (v_tab = 'unread' and (r.viewed_at is null or r.marked_unread_at is not null))
           or (v_tab = 'saved' and r.favorited_at is not null))
  ),
  page as (
    select * from base b
    where v_pin_rank is null
       or (b.pin_rank > v_pin_rank)
       or (b.pin_rank = v_pin_rank and b.published_at < v_ts)
       or (b.pin_rank = v_pin_rank and b.published_at = v_ts and b.id < v_id)
    order by b.pin_rank asc, b.published_at desc, b.id desc
    limit v_limit + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'title', x.title,
    'subtitle', x.subtitle,
    'type', x.type,
    'excerpt', x.excerpt,
    'cover_image', x.cover_image,
    'author_name', x.author_name,
    'published_at', x.published_at,
    'pinned', x.pinned,
    'viewed', x.viewed_at is not null,
    'read', x.read_at is not null,
    'completed', x.completed_at is not null,
    'favorited', x.favorited_at is not null,
    'unread', (x.viewed_at is null or x.marked_unread_at is not null)
  ) order by x.pin_rank asc, x.published_at desc, x.id desc)
    filter (where x.rn <= v_limit), '[]'::jsonb),
    count(*) > v_limit
  into v_items, v_has_more
  from (
    select p.*, row_number() over (order by p.pin_rank asc, p.published_at desc, p.id desc) as rn
    from page p
  ) x;

  -- Devam imleci: sayfadaki son öğeden türetilir (pin_rank|published_at|id).
  if v_has_more and jsonb_array_length(v_items) > 0 then
    v_last_item := v_items -> (jsonb_array_length(v_items) - 1);
    v_next_cursor :=
      (case when coalesce((v_last_item->>'pinned')::boolean, false) then '0' else '1' end)
      || '|' || (v_last_item->>'published_at')
      || '|' || (v_last_item->>'id');
  end if;

  return jsonb_build_object(
    'items', v_items,
    'next_cursor', v_next_cursor,
    'has_more', v_has_more
  );
end;
$$;

commit;
