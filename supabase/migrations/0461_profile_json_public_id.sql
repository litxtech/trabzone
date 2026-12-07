-- ---------------------------------------------------------------------------
-- 0461 — tz_profile_json: public_id çıktısı (TRB ID)
--
-- Kendi profil görünümü bu RPC'den besleniyor; public_id eklenmezse
-- "TRB-…" kimlik satırı yalnızca başkalarının profilinde görünürdü.
-- (get_profile_view tarafı 0460'da düzeltildi.)
-- ---------------------------------------------------------------------------
create or replace function public.tz_profile_json(p_user_id uuid, p_me uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', pr.id,
    'public_id', pr.public_id,
    'username', pr.username,
    'first_name', pr.first_name,
    'last_name', pr.last_name,
    'bio', pr.bio,
    'city', pr.city,
    'district', pr.district,
    'website', pr.website,
    'links', pr.links,
    'avatar_path', pr.avatar_path,
    'cover_path', pr.cover_path,
    'is_verified', public.tz_show_verified_badge(pr.id),
    'has_verified', pr.is_verified,
    'is_founder_member', pr.is_founder_member,
    'founder_number', case when public.tz_show_founder_badge(pr.id) then pr.founder_number else null end,
    'founder_joined_at', case when public.tz_show_founder_badge(pr.id) then pr.founder_joined_at else null end,
    'onboarding_completed', pr.onboarding_completed,
    'account_status', pr.account_status,
    'followers_count', pr.followers_count,
    'following_count', pr.following_count,
    'posts_count', pr.posts_count,
    'created_at', pr.created_at,
    'is_staff', public.tz_show_staff_badge(pr.id),
    'is_supporter', public.tz_show_supporter_badge(pr.id),
    'is_founder_badge_active', public.tz_show_founder_badge(pr.id)
  )
  from public.profiles pr
  where pr.id = p_user_id;
$$;

revoke all on function public.tz_profile_json(uuid, uuid) from public, anon;
grant execute on function public.tz_profile_json(uuid, uuid) to authenticated, service_role;
