-- ---------------------------------------------------------------------------
-- 0463 — admin_users_list: public_id kısmi eşleşme
--
-- 'TRB-100001' tam yazılmasa da '1000' gibi parçalar ID'yi bulsun.
-- Fonksiyon gövdesi 0457 ile aynı; yalnızca public_id koşulu
-- '%' || v_q || '%' desenine çevrildi (iki CTE'de).
-- ---------------------------------------------------------------------------
create or replace function public.admin_users_list(
  p_query text default null,
  p_status text default null,
  p_verified boolean default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_only_new boolean default false,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_q text := nullif(trim(coalesce(p_query, '')), '');
  v_status text := nullif(trim(coalesce(p_status, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_total bigint;
  v_items jsonb;
begin
  perform public.tz_admin_require('user.view');

  if v_status is not null and v_status not in ('active', 'restricted', 'suspended', 'deleted', 'banned', 'new') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  with base as (
    select
      p.id,
      p.public_id,
      p.username::text as username,
      p.display_name,
      p.first_name,
      p.last_name,
      u.email::text as email,
      p.avatar_path,
      p.is_verified,
      p.account_status,
      p.followers_count,
      p.following_count,
      p.posts_count,
      p.created_at,
      coalesce(pp.last_seen_at, p.updated_at) as last_seen_at,
      f.suspended_until,
      f.ban_reason,
      f.warning_count,
      case
        when p.account_status = 'suspended' and f.ban_reason is not null and f.suspended_until is null then 'banned'
        when p.account_status = 'suspended' then 'suspended'
        when p.account_status = 'restricted' then 'restricted'
        when p.account_status = 'deleted' then 'deleted'
        else 'active'
      end as status_label
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.profile_private pp on pp.user_id = p.id
    left join public.admin_user_flags f on f.user_id = p.id
    where (v_q is null
           or p.id::text = v_q
           or p.public_id ilike '%' || v_q || '%'
           or p.username::text ilike '%' || v_q || '%'
           or p.display_name ilike '%' || v_q || '%'
           or u.email::text ilike '%' || v_q || '%'
           or trim(concat_ws(' ', p.first_name, p.last_name)) ilike '%' || v_q || '%')
      and (v_status is null
           or v_status = 'new'
           or (v_status = 'banned' and p.account_status = 'suspended' and f.ban_reason is not null and f.suspended_until is null)
           or (v_status = 'suspended' and p.account_status = 'suspended' and not (f.ban_reason is not null and f.suspended_until is null))
           or (v_status = 'active' and p.account_status = 'active')
           or (v_status = 'restricted' and p.account_status = 'restricted')
           or (v_status = 'deleted' and p.account_status = 'deleted'))
      and (p_verified is null or p.is_verified = p_verified)
      and (p_from is null or p.created_at >= p_from)
      and (p_to is null or p.created_at < p_to)
      and (not coalesce(p_only_new, false) or p.created_at > now() - interval '7 days')
      and (v_status is distinct from 'new' or p.created_at > now() - interval '7 days')
  )
  select count(*) into v_total from base;

  with base as (
    select
      p.id,
      p.public_id,
      p.username::text as username,
      p.display_name,
      u.email::text as email,
      p.avatar_path,
      p.is_verified,
      p.account_status,
      p.followers_count,
      p.posts_count,
      p.created_at,
      coalesce(pp.last_seen_at, p.updated_at) as last_seen_at,
      f.suspended_until,
      f.ban_reason,
      f.warning_count,
      case
        when p.account_status = 'suspended' and f.ban_reason is not null and f.suspended_until is null then 'banned'
        when p.account_status = 'suspended' then 'suspended'
        when p.account_status = 'restricted' then 'restricted'
        when p.account_status = 'deleted' then 'deleted'
        else 'active'
      end as status_label
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.profile_private pp on pp.user_id = p.id
    left join public.admin_user_flags f on f.user_id = p.id
    where (v_q is null
           or p.id::text = v_q
           or p.public_id ilike '%' || v_q || '%'
           or p.username::text ilike '%' || v_q || '%'
           or p.display_name ilike '%' || v_q || '%'
           or u.email::text ilike '%' || v_q || '%'
           or trim(concat_ws(' ', p.first_name, p.last_name)) ilike '%' || v_q || '%')
      and (v_status is null
           or v_status = 'new'
           or (v_status = 'banned' and p.account_status = 'suspended' and f.ban_reason is not null and f.suspended_until is null)
           or (v_status = 'suspended' and p.account_status = 'suspended' and not (f.ban_reason is not null and f.suspended_until is null))
           or (v_status = 'active' and p.account_status = 'active')
           or (v_status = 'restricted' and p.account_status = 'restricted')
           or (v_status = 'deleted' and p.account_status = 'deleted'))
      and (p_verified is null or p.is_verified = p_verified)
      and (p_from is null or p.created_at >= p_from)
      and (p_to is null or p.created_at < p_to)
      and (not coalesce(p_only_new, false) or p.created_at > now() - interval '7 days')
      and (v_status is distinct from 'new' or p.created_at > now() - interval '7 days')
  )
  select coalesce(jsonb_agg(item order by created_at desc), '[]'::jsonb)
  into v_items
  from (
    select
      b.created_at,
      jsonb_build_object(
        'id', b.id,
        'public_id', b.public_id,
        'username', b.username,
        'display_name', b.display_name,
        'email', b.email,
        'avatar_path', b.avatar_path,
        'is_verified', b.is_verified,
        'account_status', b.account_status,
        'status_label', b.status_label,
        'followers_count', b.followers_count,
        'posts_count', b.posts_count,
        'created_at', b.created_at,
        'last_seen_at', b.last_seen_at,
        'suspended_until', b.suspended_until,
        'ban_reason', b.ban_reason,
        'warning_count', b.warning_count,
        'reels_count', (select count(*) from public.reels r where r.author_id = b.id),
        'listings_count', (select count(*) from public.marketplace_listings l where l.seller_id = b.id),
        'report_count', (select count(*) from public.user_reports r
                         where r.target_owner_id = b.id and r.status_code in ('received', 'under_review'))
      ) as item
    from base b
    order by b.created_at desc
    limit v_limit offset v_offset
  ) s;

  return jsonb_build_object('items', v_items, 'total', v_total, 'limit', v_limit, 'offset', v_offset);
end;
$$;
