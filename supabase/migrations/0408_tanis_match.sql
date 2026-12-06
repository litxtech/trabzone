-- ---------------------------------------------------------------------------
-- 0408 — Tanış sayfası: aranan cinsiyet tercihi + cinsiyete göre aday listesi
--
-- Akıştaki "Tanış" bandının başlığı artık ayrı bir sayfa açıyor. Sayfa,
-- cinsiyetini belirtmemiş kullanıcıya önce kendi cinsiyetini + aradığı
-- cinsiyeti seçtirir; kendi cinsiyeti profile_private.gender'a (mevcut),
-- aradığı cinsiyet yeni profile_private.seeking_gender'a yazılır.
--
-- tanis_candidates: people_suggestions'ın aynısı + adayın cinsiyeti
-- (profile_private.gender) üzerinden filtre. profile_private RLS ile sahibi
-- dışında okunamaz; bu RPC security definer olduğu için aday tarafını
-- kendisi okur — yalnızca filtreleme için kullanır, cinsiyeti istemciye
-- DÖNDÜRMEZ (aday cinsiyeti sızmaz, yalnızca eşleşme sonucu görünür).
-- ---------------------------------------------------------------------------

alter table public.profile_private
  add column if not exists seeking_gender text;

alter table public.profile_private
  drop constraint if exists profile_private_seeking_gender_check;
alter table public.profile_private
  add constraint profile_private_seeking_gender_check
  check (seeking_gender is null or seeking_gender in ('female', 'male', 'any'));

grant update (seeking_gender) on public.profile_private to authenticated;

-- Aday listesi: p_gender 'any' ise filtre yok, değilse adayın
-- profile_private.gender'i eşleşmeli. Havuz/sıralama/süsleme
-- people_suggestions ile birebir aynıdır.
create or replace function public.tanis_candidates(
  p_gender text default 'any',
  p_pool   integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_gender text := case coalesce(p_gender, 'any')
                     when 'female' then 'female'
                     when 'male' then 'male'
                     else 'any'
                   end;
  v_pool   integer := least(greatest(coalesce(p_pool, 60), 10), 100);
begin
  return jsonb_build_object('items', coalesce((
    with my_friends as materialized (
      select case when r.sender_id = v_uid then r.receiver_id else r.sender_id end as fid
      from public.friend_requests r
      where r.status = 'accepted'
        and (r.sender_id = v_uid or r.receiver_id = v_uid)
    ),
    pool as (
      select
        p.id, p.username, p.first_name, p.last_name, p.bio, p.avatar_path,
        p.is_verified, p.followers_count, p.created_at,
        case when coalesce(s.show_city, true) then p.city else null end as city_visible,
        coalesce(s.profile_visibility, 'public') as visibility
      from public.profiles p
        left join public.profile_settings s on s.user_id = p.id
        left join public.profile_private pp on pp.user_id = p.id
      where p.id <> v_uid
        and p.account_status = 'active'
        and p.onboarding_completed
        and coalesce(s.discoverable, true)
        and not public.is_blocked(v_uid, p.id)
        -- Cinsiyet filtresi: 'any' herkesi kapsar (cinsiyet belirtmeyenler
        -- dahil); aksi halde yalnızca eşleşen cinsiyet listelenir.
        and (v_gender = 'any' or pp.gender = v_gender)
        and not exists (
          select 1 from public.user_follows f
          where f.follower_id = v_uid and f.following_id = p.id
        )
        and not exists (
          select 1 from public.friend_requests r
          where r.status = 'accepted'
            and ((r.sender_id = v_uid and r.receiver_id = p.id)
              or (r.sender_id = p.id and r.receiver_id = v_uid))
        )
      order by p.followers_count desc, p.created_at desc
      limit v_pool * 4
    ),
    scored as (
      select
        pool.*,
        (
          select count(*)::int
          from (
            select case when r.sender_id = pool.id then r.receiver_id else r.sender_id end as fid
            from public.friend_requests r
            where r.status = 'accepted'
              and (r.sender_id = pool.id or r.receiver_id = pool.id)
          ) cf
          join my_friends mf on mf.fid = cf.fid
        ) as mutual_count
      from pool
    ),
    ranked as (
      select * from scored
      order by mutual_count desc, followers_count desc, username asc
      limit v_pool
    ),
    decorated as (
      select
        x.*,
        coalesce(m.mutuals, '[]'::jsonb) as mutuals
      from ranked x
      left join lateral (
        select jsonb_agg(t.item) as mutuals
        from (
          select jsonb_build_object(
            'username', fp.username,
            'first_name', fp.first_name,
            'last_name', fp.last_name,
            'avatar_path', fp.avatar_path,
            'is_verified', coalesce(fp.is_verified, false)
          ) as item
          from (
            select case when r.sender_id = x.id then r.receiver_id else r.sender_id end as fid
            from public.friend_requests r
            where r.status = 'accepted'
              and (r.sender_id = x.id or r.receiver_id = x.id)
          ) cf
          join my_friends mf on mf.fid = cf.fid
          join public.profiles fp on fp.id = cf.fid
          where fp.account_status = 'active'
            and not public.is_blocked(v_uid, fp.id)
          order by fp.followers_count desc, fp.username asc
          limit 3
        ) t
      ) m on true
    )
    select jsonb_agg(
      jsonb_build_object(
        'id', x.id,
        'username', x.username,
        'first_name', x.first_name,
        'last_name', x.last_name,
        'bio', x.bio,
        'city', x.city_visible,
        'avatar_path', x.avatar_path,
        'is_verified', coalesce(x.is_verified, false),
        'is_supporter', public.tz_is_supporter(x.id),
        'is_founder', public.tz_is_founder(x.id),
        'followers_count', x.followers_count,
        'mutual_count', x.mutual_count,
        'mutuals', x.mutuals,
        'created_at', x.created_at,
        'is_following', false,
        'profile_visibility', x.visibility
      )
      order by x.mutual_count desc, x.followers_count desc, x.username asc
    )
    from decorated x
  ), '[]'::jsonb));
end;
$$;

revoke all on function public.tanis_candidates(text, integer) from public, anon;
grant execute on function public.tanis_candidates(text, integer) to authenticated;
