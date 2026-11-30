-- ---------------------------------------------------------------------
-- Tesis detayı: seçilen tarih aralığı için canlı oda müsaitliği ve fiyatlar
--
-- Tek çağrıda her oda tipinin kalan oda sayısını ve o oda için geçerli her
-- fiyat planının (kampanya indirimi uygulanmış) toplam/gecelik fiyatını döner.
-- Böylece detay ekranı, oda tipi x fiyat planı başına ayrı `acc_quote`
-- çağrısı yapmadan listeyi saniyeler içinde doldurabilir.
--
-- Fiyat planı bazında kapasite, min/max konaklama, girişe/çıkışa kapalı gün
-- veya satışa kapalı gece gibi engeller `bookable` alanında özetlenir.
-- ---------------------------------------------------------------------
create or replace function public.acc_property_availability(
  p_property_id uuid,
  p_check_in date,
  p_check_out date,
  p_adults int default 2,
  p_children int default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_prop public.acc_properties%rowtype;
  v_nights int;
  v_rooms jsonb := '[]'::jsonb;
  v_room record;
  v_plan record;
  v_plans jsonb;
  v_quote jsonb;
  v_available int;
  v_capacity_ok boolean;
  v_best_total bigint;
  v_best_nightly bigint;
  v_best_discount bigint;
  v_bookable boolean;
  v_currency text;
begin
  if p_check_in is null or p_check_out is null then
    raise exception 'invalid_dates' using errcode = '22007';
  end if;

  v_nights := p_check_out - p_check_in;
  if v_nights <= 0 or v_nights > 60 then
    raise exception 'invalid_dates' using errcode = '22007';
  end if;

  if p_adults is null or p_adults < 1 or coalesce(p_children, 0) < 0 then
    raise exception 'invalid_occupancy' using errcode = '22023';
  end if;

  select * into v_prop from public.acc_properties where id = p_property_id;
  if not found then
    raise exception 'property_not_found' using errcode = 'P0002';
  end if;
  if v_prop.status <> 'published' and not public.acc_can(v_prop.id, 'read') then
    raise exception 'property_not_available' using errcode = 'P0002';
  end if;

  for v_room in
    select rt.id, rt.name, rt.currency, rt.capacity_adults, rt.capacity_children
      from public.acc_room_types rt
     where rt.property_id = p_property_id
       and rt.active
     order by rt.sort_order, rt.created_at
  loop
    v_currency := coalesce(v_room.currency, 'TRY');
    v_capacity_ok := p_adults <= v_room.capacity_adults
      and (p_adults + coalesce(p_children, 0))
        <= (v_room.capacity_adults + v_room.capacity_children);

    v_available := public.acc_room_type_available(
      p_property_id, v_room.id, p_check_in, p_check_out
    );

    v_best_total := null;
    v_best_nightly := null;
    v_best_discount := 0;
    v_plans := '[]'::jsonb;

    for v_plan in
      select rp.id, rp.name, rp.booking_mode
        from public.acc_rate_plans rp
       where rp.property_id = p_property_id
         and rp.active
         and (rp.room_type_id is null or rp.room_type_id = v_room.id)
       order by rp.sort_order, rp.created_at
    loop
      v_quote := null;
      if v_capacity_ok then
        begin
          v_quote := public.acc_quote(
            p_property_id,
            v_room.id,
            v_plan.id,
            p_check_in,
            p_check_out,
            p_adults,
            coalesce(p_children, 0),
            'trabzone'
          );
        exception
          when others then
            -- Kapalı gece, kapasite veya kural ihlali: bu plan listelenmez.
            v_quote := null;
        end;
      end if;

      if v_quote is not null then
        v_bookable := (v_quote->>'available_rooms')::int > 0
          and (v_quote->>'sold_out')::boolean = false
          and (v_quote->>'min_stay_ok')::boolean
          and (v_quote->>'max_stay_ok')::boolean
          and (v_quote->>'closed_to_arrival')::boolean = false
          and (v_quote->>'closed_to_departure')::boolean = false;

        v_plans := v_plans || jsonb_build_array(jsonb_build_object(
          'rate_plan_id', v_plan.id,
          'name', v_plan.name,
          'booking_mode', v_plan.booking_mode,
          'available_rooms', (v_quote->>'available_rooms')::int,
          'sold_out', (v_quote->>'sold_out')::boolean,
          'subtotal_cents', (v_quote->>'subtotal_cents')::bigint,
          'discount_cents', (v_quote->>'discount_cents')::bigint,
          'total_cents', (v_quote->>'total_cents')::bigint,
          'nightly_cents', round(((v_quote->>'total_cents')::numeric / v_nights))::bigint,
          'has_discount', (v_quote->>'has_discount')::boolean,
          'min_stay', (v_quote->>'min_stay')::int,
          'max_stay', (v_quote->>'max_stay')::int,
          'min_stay_ok', (v_quote->>'min_stay_ok')::boolean,
          'max_stay_ok', (v_quote->>'max_stay_ok')::boolean,
          'closed_to_arrival', (v_quote->>'closed_to_arrival')::boolean,
          'closed_to_departure', (v_quote->>'closed_to_departure')::boolean,
          'bookable', v_bookable
        ));

        if v_bookable and (v_best_total is null or (v_quote->>'total_cents')::bigint < v_best_total) then
          v_best_total := (v_quote->>'total_cents')::bigint;
          v_best_nightly := round(((v_quote->>'total_cents')::numeric / v_nights))::bigint;
          v_best_discount := (v_quote->>'discount_cents')::bigint;
        end if;
      end if;
    end loop;

    v_rooms := v_rooms || jsonb_build_array(jsonb_build_object(
      'room_type_id', v_room.id,
      'name', v_room.name,
      'currency', v_currency,
      'available_rooms', v_available,
      'capacity_ok', v_capacity_ok,
      'sold_out', v_available <= 0,
      'bookable', v_best_total is not null,
      'best_total_cents', v_best_total,
      'best_nightly_cents', v_best_nightly,
      'best_discount_cents', v_best_discount,
      'rate_plans', v_plans
    ));
  end loop;

  return jsonb_build_object(
    'property_id', p_property_id,
    'check_in', p_check_in,
    'check_out', p_check_out,
    'nights', v_nights,
    'adults', p_adults,
    'children', coalesce(p_children, 0),
    'currency', coalesce(v_rooms->0->>'currency', 'TRY'),
    'generated_at', now(),
    'rooms', v_rooms
  );
end;
$$;

grant execute on function public.acc_property_availability(uuid, date, date, int, int)
  to anon, authenticated, service_role;
