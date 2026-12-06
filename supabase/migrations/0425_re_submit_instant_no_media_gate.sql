-- Instant publish regardless of photo count.
--
-- The app now submits the listing first and streams media uploads in the
-- background, so publish must not wait for media rows. re_media_add already
-- inserts photos as 'approved' (0262), so photos appear on the published
-- listing as uploads land. Client-side validation still requires at least
-- one attached photo before submitting.

create or replace function public.re_submit(
  p_listing_id uuid,
  p_verification jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_listing public.real_estate_listings%rowtype;
  v_category public.real_estate_categories%rowtype;
  v_reference text := nullif(btrim(coalesce(p_verification ->> 'reference_no', '')), '');
  v_document text := nullif(btrim(coalesce(p_verification ->> 'document_path', '')), '');
  v_verification_requested boolean;
begin
  select * into v_listing from public.real_estate_listings where id = p_listing_id;
  if not found then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;
  if v_listing.owner_id <> v_uid then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_listing.status not in ('draft', 'rejected') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  select * into v_category from public.real_estate_categories where id = v_listing.category_id;

  if v_listing.owner_type in ('agent', 'business') and v_reference is null and v_document is null then
    raise exception 'authority_document_required' using errcode = '22023';
  end if;

  if v_document is not null and split_part(v_document, '/', 1) <> v_uid::text then
    raise exception 'invalid_document_path' using errcode = '22023';
  end if;

  v_verification_requested := v_reference is not null or v_document is not null;

  if v_verification_requested then
    insert into public.real_estate_verifications (listing_id, kind, status, reference_no, document_path)
    values (
      p_listing_id,
      case when v_listing.owner_type in ('agent', 'business') then 'eids_authority' else 'eids_identity' end,
      'pending',
      v_reference,
      v_document
    );
  end if;

  -- Galeri görselleri yayında hemen görünmeli; medya moderasyonu yok.
  update public.real_estate_media
     set status = 'approved'
   where listing_id = p_listing_id and status = 'pending';

  update public.real_estate_listings
     set status = 'published',
         published_at = now(),
         expires_at = now() + interval '60 days',
         verification_status = case when v_verification_requested then 'pending' else 'unverified' end,
         eids_status = case when v_verification_requested then 'pending' else 'not_started' end,
         rejection_reason = null
   where id = p_listing_id;

  insert into public.real_estate_moderation (listing_id, action, reason, metadata)
  values (
    p_listing_id,
    'published',
    'İlan onaysız olarak anında yayınlandı.',
    jsonb_build_object(
      'owner_type', v_listing.owner_type,
      'category', v_category.slug,
      'verification_requested', v_verification_requested
    )
  );

  perform public.tz_re_dispatch_alerts(p_listing_id);

  return jsonb_build_object(
    'status', 'published',
    'eids_enabled', public.tz_app_flag('real_estate.eids_enabled'),
    'message', 'İlanın yayında. Doğrulama talebinde bulunduysan sonucu ayrıca bildirilecek.'
  );
end;
$$;

revoke all on function public.re_submit(uuid, jsonb) from public, anon;
grant execute on function public.re_submit(uuid, jsonb) to authenticated, service_role;
