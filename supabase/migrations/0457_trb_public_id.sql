-- 0457: TRB ID — kalıcı benzersiz kullanıcı kimliği (TRB-100001+)
-- Sequence ile atomik üretim; migration bir kez backfill yapar, tekrar çalışınca
-- yalnızca public_id'si NULL olan satırlara ID verir (idempotent).

create sequence if not exists public.tz_public_id_seq start with 100001;

alter table public.profiles
  add column if not exists public_id text;

-- Yeni kayıtlar için varsayılan: sequence'den atomik üretim.
alter table public.profiles
  alter column public_id set default ('TRB-' || nextval('public.tz_public_id_seq'));

-- Geriye dönük atama: hesap oluşturma sırasına göre (eski → yeni).
-- Admin hesabı (topraks) atlanır; aşağıda TRB-61616161 verilir.
do $$
declare
  r record;
begin
  for r in
    select id from public.profiles
    where public_id is null
      and id <> 'f07bdf32-f046-4a98-ac21-c5943076ec76'
    order by created_at, id
  loop
    update public.profiles
       set public_id = 'TRB-' || nextval('public.tz_public_id_seq')
     where id = r.id;
  end loop;
end $$;

-- Mevcut admin hesabına özel ID (normal aralıkla çakışmaz: 8 hane).
update public.profiles
   set public_id = 'TRB-61616161'
 where id = 'f07bdf32-f046-4a98-ac21-c5943076ec76'
   and (public_id is null or public_id <> 'TRB-61616161');

alter table public.profiles
  alter column public_id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_public_id_key'
  ) then
    alter table public.profiles
      add constraint profiles_public_id_key unique (public_id);
  end if;
end $$;

-- Koruma: insert'te NULL gelirse sequence'den ata; update'te değişikliği yasakla.
create or replace function public.tz_public_id_guard()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' then
    if new.public_id is null then
      new.public_id := 'TRB-' || nextval('public.tz_public_id_seq');
    end if;
    return new;
  end if;
  if new.public_id is distinct from old.public_id then
    raise exception 'public_id_immutable' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_public_id_guard on public.profiles;
create trigger trg_profiles_public_id_guard
  before insert or update on public.profiles
  for each row execute function public.tz_public_id_guard();

-- ---------------------------------------------------------------------------
-- Admin kullanıcı listesi: public_id çıktı + TRB ID ile arama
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
           or p.public_id ilike v_q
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
           or p.public_id ilike v_q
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

-- ---------------------------------------------------------------------------
-- ID bütünlük raporu: toplam / atanmış / eksik / çakışma / son numara
-- ---------------------------------------------------------------------------

create or replace function public.admin_public_id_report()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('user.view');
  return jsonb_build_object(
    'total_users', (select count(*) from public.profiles),
    'assigned', (select count(*) from public.profiles where public_id is not null),
    'missing', (select count(*) from public.profiles where public_id is null),
    'duplicates', (
      select count(*) from (
        select public_id from public.profiles where public_id is not null
        group by public_id having count(*) > 1
      ) d
    ),
    'next_number', (select last_value from public.tz_public_id_seq),
    'last_assigned', (
      select public_id from public.profiles
      where public_id ~ '^TRB-[0-9]{6}$'
      order by public_id desc limit 1
    )
  );
end;
$$;

revoke all on function public.admin_public_id_report() from public, anon;
grant execute on function public.admin_public_id_report() to authenticated;
