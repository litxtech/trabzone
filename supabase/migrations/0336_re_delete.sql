-- ---------------------------------------------------------------------------
-- Emlak ilanı silme
--
--  * real_estate_listings.deleted_at: ilan sahibinin sildiği kayıt işaretlenir;
--    satır korunur (medya/favori/sayaç bütünlüğü), listelerden düşer.
--  * re_delete: yalnızca ilan sahibi (veya realestate.manage yetkilisi) siler;
--    durum 'removed' olur, silme anı deleted_at'e yazılır. İdempotent.
--  * re_my_listings: silinmiş ilanlar sahibinin listesine dönmez; adminin
--    kaldırdığı ('removed', deleted_at null) kayıtlar "Kaldırıldı" rozetiyle
--    görünmeye devam eder.
-- ---------------------------------------------------------------------------

begin;

alter table public.real_estate_listings
  add column if not exists deleted_at timestamptz;

create index if not exists re_listings_owner_active_idx
  on public.real_estate_listings (owner_id, created_at desc)
  where deleted_at is null;

-- ---------------------------------------------------------------------------
-- İlanı sil (sahip / yetkili)
-- ---------------------------------------------------------------------------
create or replace function public.re_delete(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'extensions'
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_listing public.real_estate_listings%rowtype;
begin
  select * into v_listing from public.real_estate_listings where id = p_listing_id;
  if not found then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;
  if v_listing.deleted_at is not null then
    return jsonb_build_object('ok', true);
  end if;
  if v_listing.owner_id <> v_uid and not public.has_permission('realestate.manage') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  update public.real_estate_listings
     set status = 'removed',
         deleted_at = now(),
         updated_at = now()
   where id = p_listing_id;

  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Sahibin listesi: silinmişleri düşür
-- ---------------------------------------------------------------------------
create or replace function public.re_my_listings()
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public', 'extensions'
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id,
        'title', l.title,
        'price_cents', l.price_cents,
        'currency', l.currency,
        'price_period', l.price_period,
        'listing_kind', l.listing_kind,
        'status', l.status,
        'verification_status', l.verification_status,
        'eids_status', l.eids_status,
        'rejection_reason', l.rejection_reason,
        'category_slug', c.slug,
        'category_name', c.name,
        'district', d.name,
        'neighborhood', n.name,
        'cover_path', (
          select m.storage_path from public.real_estate_media m
          where m.listing_id = l.id and m.status = 'approved'
          order by m.cover desc, m.sort_order limit 1
        ),
        'view_count', l.view_count,
        'favorite_count', l.favorite_count,
        'created_at', l.created_at,
        'updated_at', l.updated_at,
        'published_at', l.published_at
      ) order by l.created_at desc)
      from public.real_estate_listings l
      join public.real_estate_categories c on c.id = l.category_id
      left join public.districts d on d.id = l.district_id
      left join public.neighborhoods n on n.id = l.neighborhood_id
      where l.owner_id = v_uid
        and l.deleted_at is null
    ), '[]'::jsonb),
    'eids_enabled', public.tz_app_flag('real_estate.eids_enabled')
  );
end;
$$;

commit;
