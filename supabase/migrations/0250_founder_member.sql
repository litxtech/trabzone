-- 0250: Kurucu Üye (Founder Member) rozeti.
-- İlk 100 üyeye kalıcı lacivert/altın rozet; numara 001-100, silinen hesapta
-- devredilmez, admin düzeltmesi audit altındadır. Abonelikten bağımsızdır.

-- 1. Profil alanları ---------------------------------------------------------

alter table public.profiles
  add column if not exists is_founder_member boolean not null default false,
  add column if not exists founder_number integer,
  add column if not exists founder_joined_at timestamptz,
  add column if not exists founder_badge_active boolean not null default true;

comment on column public.profiles.is_founder_member is
  'Kurucu Üye mi? İlk 100 üyeden biri; numara founder_number ile benzersizdir.';
comment on column public.profiles.founder_number is
  'Kurucu Üye sıra numarası (1-100). Bir kez atanır, hesap silinse de devredilmez.';
comment on column public.profiles.founder_joined_at is
  'Kurucu Üyelik atandığı tarih.';
comment on column public.profiles.founder_badge_active is
  'Yönetici tarafından rozetin geçici olarak gizlenip gizlenmediği.';

-- Numara benzersiz; silinmiş hesaplarda da korunur (devredilmez).
create unique index if not exists profiles_founder_number_uidx
  on public.profiles (founder_number)
  where founder_number is not null;

create index if not exists profiles_founder_member_idx
  on public.profiles (is_founder_member)
  where is_founder_member;

-- 2. Çekirdek fonksiyonlar ----------------------------------------------------

-- Rozet gösterilir mi? (hesap silinmişse hiçbir yüzeyde görünmez)
create or replace function public.tz_is_founder(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select p.is_founder_member
       and p.founder_badge_active
       and p.account_status <> 'deleted'
    from public.profiles p
    where p.id = p_user_id
  ), false);
$$;

revoke all on function public.tz_is_founder(uuid) from public, anon;
grant execute on function public.tz_is_founder(uuid) to authenticated, service_role;

create or replace function public.tz_founder_number(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.tz_is_founder(p_user_id) then p.founder_number
    else null
  end
  from public.profiles p
  where p.id = p_user_id;
$$;

revoke all on function public.tz_founder_number(uuid) from public, anon;
grant execute on function public.tz_founder_number(uuid) to authenticated, service_role;

create or replace function public.tz_founder_joined_at(p_user_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.tz_is_founder(p_user_id) then p.founder_joined_at
    else null
  end
  from public.profiles p
  where p.id = p_user_id;
$$;

revoke all on function public.tz_founder_joined_at(uuid) from public, anon;
grant execute on function public.tz_founder_joined_at(uuid) to authenticated, service_role;

-- Atomik atama: advisory lock ile sayaç serialize edilir, unique index son
-- savunma hattıdır. Kontenjan 100; dolunca false döner.
create or replace function public.founder_try_assign(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_next  integer;
begin
  if p_user_id is null then
    return false;
  end if;

  -- Yalnızca aktif hesaplar kurucu olabilir.
  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_status = 'active'
  ) then
    return false;
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.is_founder_member
  ) then
    return true;
  end if;

  perform pg_advisory_xact_lock(hashtext('trabzone_founder_quota'));

  select count(*) into v_count
  from public.profiles p
  where p.is_founder_member;

  if v_count >= 100 then
    return false;
  end if;

  -- En küçük boş numarayı seç (001-100); revoke sonrası boşalan slotlar
  -- yeniden doldurulabilir, numara asla 100'ü aşmaz.
  select min(gs.n) into v_next
  from generate_series(1, 100) as gs(n)
  where not exists (
    select 1 from public.profiles p where p.founder_number = gs.n
  );

  if v_next is null then
    return false;
  end if;

  update public.profiles p
     set is_founder_member = true,
         founder_number = v_next,
         founder_joined_at = coalesce(p.founder_joined_at, now()),
         founder_badge_active = true
   where p.id = p_user_id;

  return true;
end;
$$;

revoke all on function public.founder_try_assign(uuid) from public, anon, authenticated;
grant execute on function public.founder_try_assign(uuid) to service_role;

-- Yeni profil açıldığında kontenjan varsa otomatik numara ver.
create or replace function public.founder_on_profile_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.founder_try_assign(new.id);
  return new;
end;
$$;

drop trigger if exists founder_on_profile_insert on public.profiles;
create trigger founder_on_profile_insert
  after insert on public.profiles
  for each row execute function public.founder_on_profile_insert();

revoke all on function public.founder_on_profile_insert() from public, anon, authenticated;

-- 3. Mevcut kullanıcılara ilk 100 numarayı ata -------------------------------
-- Uygunluk: silinmemiş ve askıda olmayan hesaplar; en eski kayıttan başlayarak.

with ranked as (
  select p.id,
         row_number() over (order by p.created_at, p.id) as rn
  from public.profiles p
  where p.account_status in ('active', 'restricted')
    and p.is_founder_member = false
)
update public.profiles p
   set is_founder_member = true,
       founder_number = r.rn,
       founder_joined_at = coalesce(p.founder_joined_at, p.created_at, now()),
       founder_badge_active = true
  from ranked r
 where p.id = r.id
   and r.rn <= 100
   and not exists (
     select 1 from public.profiles x where x.founder_number = r.rn
   );

-- 4. Admin RPC'leri -----------------------------------------------------------

insert into public.admin_permissions (code, description_tr) values
  ('founder.manage', 'Kurucu Üye rozetlerini görüntüleme, atama ve düzeltme')
on conflict (code) do update set description_tr = excluded.description_tr;

insert into public.admin_role_permissions (role_key, permission_code)
select v.role_key, v.permission_code
from (values
  ('admin', 'founder.manage'),
  ('super_admin', 'founder.manage')
) as v(role_key, permission_code)
where exists (select 1 from public.roles r where r.key = v.role_key)
on conflict do nothing;

create or replace function public.admin_founders_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('founder.manage');
  v_items jsonb;
begin
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'user_id', p.id,
      'username', p.username,
      'first_name', p.first_name,
      'last_name', p.last_name,
      'avatar_path', p.avatar_path,
      'account_status', p.account_status,
      'founder_number', p.founder_number,
      'founder_joined_at', p.founder_joined_at,
      'founder_badge_active', p.founder_badge_active,
      'is_founder_member', p.is_founder_member
    )
    order by p.founder_number asc
  ), '[]'::jsonb)
  into v_items
  from (
    select * from public.profiles p
    where p.is_founder_member or p.founder_number is not null
    order by p.founder_number asc nulls last
    limit 250
  ) p;

  return jsonb_build_object(
    'quota', 100,
    'assigned', (
      select count(*) from public.profiles p where p.is_founder_member
    ),
    'badge_active', (
      select count(*) from public.profiles p
      where p.is_founder_member and p.founder_badge_active
    ),
    'remaining', greatest(0, 100 - (
      select count(*) from public.profiles p where p.is_founder_member
    )),
    'items', v_items
  );
end;
$$;

revoke all on function public.admin_founders_overview() from public, anon;
grant execute on function public.admin_founders_overview() to authenticated;

-- Rozeti geçici olarak gizle/göster (üyelik kalır, numara korunur).
create or replace function public.admin_founder_set_badge(
  p_user_id uuid,
  p_active  boolean,
  p_reason  text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('founder.manage', true);
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  update public.profiles p
     set founder_badge_active = p_active
   where p.id = p_user_id
     and p.is_founder_member;

  if not found then
    raise exception 'founder_not_found' using errcode = 'P0002';
  end if;

  perform public.safety_audit(
    case when p_active then 'founder.badge_on' else 'founder.badge_off' end,
    case when p_active then 'Kurucu Üye rozeti açıldı' else 'Kurucu Üye rozeti gizlendi' end,
    'profile', p_user_id::text,
    jsonb_build_object('reason', v_reason)
  );

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_founder_set_badge(uuid, boolean, text) from public, anon;
grant execute on function public.admin_founder_set_badge(uuid, boolean, text) to authenticated;

-- Üyeliği tamamen kaldır (numara serbest kalır, tekrar atanabilir).
create or replace function public.admin_founder_revoke(
  p_user_id uuid,
  p_reason  text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('founder.manage', true);
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_number integer;
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select p.founder_number into v_number
  from public.profiles p
  where p.id = p_user_id and p.is_founder_member;

  if not found then
    raise exception 'founder_not_found' using errcode = 'P0002';
  end if;

  update public.profiles p
     set is_founder_member = false,
         founder_number = null,
         founder_joined_at = null,
         founder_badge_active = false
   where p.id = p_user_id;

  perform public.safety_audit(
    'founder.revoked',
    'Kurucu Üyelik kaldırıldı',
    'profile', p_user_id::text,
    jsonb_build_object('reason', v_reason, 'founder_number', v_number)
  );

  return jsonb_build_object('ok', true, 'freed_number', v_number);
end;
$$;

revoke all on function public.admin_founder_revoke(uuid, text) from public, anon;
grant execute on function public.admin_founder_revoke(uuid, text) to authenticated;

-- Yanlış atamayı düzelt: numarayı başka kullanıcıya taşır.
create or replace function public.admin_founder_transfer(
  p_from_user_id uuid,
  p_to_user_id   uuid,
  p_reason       text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('founder.manage', true);
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_number integer;
  v_joined timestamptz;
begin
  if p_from_user_id = p_to_user_id then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('trabzone_founder_quota'));

  select p.founder_number, p.founder_joined_at
    into v_number, v_joined
  from public.profiles p
  where p.id = p_from_user_id and p.is_founder_member;

  if not found then
    raise exception 'founder_not_found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.profiles p
    where p.id = p_to_user_id and p.is_founder_member
  ) then
    raise exception 'target_already_founder' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_to_user_id and p.account_status <> 'deleted'
  ) then
    raise exception 'target_not_found' using errcode = 'P0002';
  end if;

  update public.profiles p
     set is_founder_member = false,
         founder_number = null,
         founder_joined_at = null,
         founder_badge_active = false
   where p.id = p_from_user_id;

  update public.profiles p
     set is_founder_member = true,
         founder_number = v_number,
         founder_joined_at = coalesce(v_joined, now()),
         founder_badge_active = true
   where p.id = p_to_user_id;

  perform public.safety_audit(
    'founder.transferred',
    'Kurucu Üyelik başka kullanıcıya taşındı',
    'profile', p_to_user_id::text,
    jsonb_build_object(
      'reason', v_reason,
      'founder_number', v_number,
      'from_user_id', p_from_user_id
    )
  );

  return jsonb_build_object('ok', true, 'founder_number', v_number);
end;
$$;

revoke all on function public.admin_founder_transfer(uuid, uuid, text) from public, anon;
grant execute on function public.admin_founder_transfer(uuid, uuid, text) to authenticated;

-- Boş kontenjan varsa belirli kullanıcıya manuel atama.
create or replace function public.admin_founder_assign(
  p_user_id uuid,
  p_reason  text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('founder.manage', true);
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  if not public.founder_try_assign(p_user_id) then
    raise exception 'quota_full_or_ineligible' using errcode = '22023';
  end if;

  perform public.safety_audit(
    'founder.assigned',
    'Kurucu Üyelik manuel atandı',
    'profile', p_user_id::text,
    jsonb_build_object('reason', v_reason)
  );

  return jsonb_build_object(
    'ok', true,
    'founder_number', public.tz_founder_number(p_user_id)
  );
end;
$$;

revoke all on function public.admin_founder_assign(uuid, text) from public, anon;
grant execute on function public.admin_founder_assign(uuid, text) to authenticated;


-- 5. Sosyal JSON çıktılarına founder bayrağı

CREATE OR REPLACE FUNCTION public.tz_comment_json(p_content_type text, p_comment_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v jsonb;
begin
  if p_content_type = 'match' then
    return public.sports_comment_json(p_comment_id, p_me);
  end if;

  if p_content_type = 'post' then
    select jsonb_build_object(
      'id', c.id,
      'content_type', 'post',
      'content_id', c.post_id,
      'parent_id', c.parent_id,
      'body', c.body,
      'created_at', c.created_at,
      'updated_at', c.updated_at,
      'edited_at', c.edited_at,
      'like_count', c.like_count,
      'liked', exists (
        select 1 from public.comment_likes l
        where l.comment_id = c.id and l.content_type = 'post' and l.user_id = p_me
      ),
      'reply_count', (
        select count(*) from public.post_comments r
        where r.parent_id = c.id and r.moderation_status = 'visible'
      ),
      'is_mine', c.author_id = p_me,
      'can_edit', c.author_id = p_me,
      'can_delete', c.author_id = p_me or p.author_id = p_me or public.is_admin(),
      'moderation_status', c.moderation_status,
      'author_id', pr.id,
      'author_username', pr.username,
      'author_first_name', pr.first_name,
      'author_last_name', pr.last_name,
      'author_avatar_path', pr.avatar_path,
      'author_is_verified', pr.is_verified,
      'author_is_supporter', public.tz_is_supporter(pr.id),
      'author_is_founder', public.tz_is_founder(pr.id),
      'media', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'media_type', m.media_type,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'sort_order', m.sort_order
          ) order by m.sort_order
        )
        from public.comment_media m
        where m.content_type = 'post' and m.comment_id = c.id
      ), '[]'::jsonb)
    )
    into v
    from public.post_comments c
      join public.profiles pr on pr.id = c.author_id
      join public.posts p on p.id = c.post_id
    where c.id = p_comment_id;

    return v;
  end if;

  if p_content_type = 'reel' then
    select jsonb_build_object(
      'id', c.id,
      'content_type', 'reel',
      'content_id', c.reel_id,
      'parent_id', c.parent_id,
      'body', c.body,
      'created_at', c.created_at,
      'updated_at', c.updated_at,
      'edited_at', c.edited_at,
      'like_count', c.like_count,
      'liked', exists (
        select 1 from public.comment_likes l
        where l.comment_id = c.id and l.content_type = 'reel' and l.user_id = p_me
      ),
      'reply_count', (
        select count(*) from public.reel_comments r
        where r.parent_id = c.id and r.moderation_status = 'visible'
      ),
      'is_mine', c.author_id = p_me,
      'can_edit', c.author_id = p_me,
      'can_delete', c.author_id = p_me or r.author_id = p_me or public.is_admin(),
      'moderation_status', c.moderation_status,
      'author_id', pr.id,
      'author_username', pr.username,
      'author_first_name', pr.first_name,
      'author_last_name', pr.last_name,
      'author_avatar_path', pr.avatar_path,
      'author_is_verified', pr.is_verified,
      'author_is_supporter', public.tz_is_supporter(pr.id),
      'author_is_founder', public.tz_is_founder(pr.id),
      'media', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'media_type', m.media_type,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'sort_order', m.sort_order
          ) order by m.sort_order
        )
        from public.comment_media m
        where m.content_type = 'reel' and m.comment_id = c.id
      ), '[]'::jsonb)
    )
    into v
    from public.reel_comments c
      join public.profiles pr on pr.id = c.author_id
      join public.reels r on r.id = c.reel_id
    where c.id = p_comment_id;
  end if;

  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.tz_post_json(p_post_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', p.id,
    'author_id', p.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(p.author_id),
    'author_is_founder', public.tz_is_founder(p.author_id),
    'author_is_child_protected', public.safety_is_child_protected(p.author_id),
    'body', p.body,
    'visibility', p.visibility,
    'city', p.city,
    'moderation_status', p.moderation_status,
    'like_count', p.like_count,
    'comment_count', p.comment_count,
    'save_count', p.save_count,
    'share_count', p.share_count,
    'view_count', coalesce(c.unique_views, 0),
    'view_legacy_count', coalesce(c.legacy_views, 0),
    'is_edited', p.is_edited,
    'created_at', p.created_at,
    'updated_at', p.updated_at,
    'liked', exists (
      select 1 from public.post_likes l where l.post_id = p.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.post_saves s where s.post_id = p.id and s.user_id = p_me
    ),
    'is_mine', p.author_id = p_me,
    'news', public.ai_news_post_meta(p.id),
    'source', public.news_source_post_meta(p.id),
    'live_news', public.tz_live_news_brief(p.id, p_me),
    'media', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'storage_path', m.storage_path,
            'thumbnail_path', m.thumbnail_path,
            'media_type', m.media_type,
            'width', m.width,
            'height', m.height,
            'duration_ms', m.duration_ms,
            'display_fit', m.display_fit
          )
          order by m.sort_order, m.created_at
        )
        from public.post_media m
        where m.post_id = p.id
      ),
      '[]'::jsonb
    )
  )
  from public.posts p
    join public.profiles pr on pr.id = p.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = p.id
  where p.id = p_post_id;
$function$;

CREATE OR REPLACE FUNCTION public.tz_reel_json(p_reel_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', r.id,
    'author_id', r.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(r.author_id),
    'author_is_founder', public.tz_is_founder(r.author_id),
    'video_path', r.video_path,
    'cover_path', r.cover_path,
    'storage_bucket', r.storage_bucket,
    'live_news_id', r.live_news_id,
    'live_news', public.tz_live_news_brief(r.live_news_id, p_me),
    'caption', r.caption,
    'audio_title', r.audio_title,
    'duration_ms', r.duration_ms,
    'width', r.width,
    'height', r.height,
    'like_count', r.like_count,
    'comment_count', r.comment_count,
    'save_count', r.save_count,
    'share_count', r.share_count,
    'view_count', coalesce(c.unique_views, r.view_count),
    'status', r.status,
    'is_edited', r.is_edited,
    'created_at', r.created_at,
    'liked', exists (
      select 1 from public.reel_likes l where l.reel_id = r.id and l.user_id = p_me
    ),
    'saved', exists (
      select 1 from public.reel_saves s where s.reel_id = r.id and s.user_id = p_me
    ),
    'is_mine', r.author_id = p_me,
    'following_author', public.is_following(r.author_id)
  )
  from public.reels r
    join public.profiles pr on pr.id = r.author_id
    left join public.content_view_counters c
      on c.content_type = 'post' and c.content_id = r.live_news_id
  where r.id = p_reel_id;
$function$;

CREATE OR REPLACE FUNCTION public.tz_reel_comment_json(p_comment_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'id', c.id,
    'reel_id', c.reel_id,
    'author_id', c.author_id,
    'author_username', pr.username,
    'author_first_name', pr.first_name,
    'author_last_name', pr.last_name,
    'author_avatar_path', pr.avatar_path,
    'author_is_verified', pr.is_verified,
    'author_is_supporter', public.tz_is_supporter(c.author_id),
    'author_is_founder', public.tz_is_founder(c.author_id),
    'body', c.body,
    'created_at', c.created_at,
    'is_mine', c.author_id = p_me,
    'can_delete', c.author_id = p_me
      or exists (
        select 1 from public.reels r where r.id = c.reel_id and r.author_id = p_me
      )
      or public.is_admin()
  )
  from public.reel_comments c
    join public.profiles pr on pr.id = c.author_id
  where c.id = p_comment_id;
$function$;

CREATE OR REPLACE FUNCTION public.chat_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$

declare

  v_uid uuid := public.tz_require_uid();

begin

  return jsonb_build_object(

    'items', coalesce(

      (

        select jsonb_agg(item order by pinned_at desc nulls last, sort_at desc nulls last)

        from (

          select

            jsonb_build_object(

              'id', c.id,

              'kind', c.kind,

              'title', case

                when c.kind = 'group' then c.title

                else coalesce(

                  nullif(trim(concat_ws(' ', peer.first_name, peer.last_name)), ''),

                  peer.username,

                  'Trabzone Ãœyesi'

                )

              end,

              'avatar_path', case

                when c.kind = 'group' then c.avatar_path

                else peer.avatar_path

              end,

              'peer_id', peer.id,

              'peer_username', peer.username,

              'peer_verified', coalesce(peer.is_verified, false),
              'peer_is_supporter', public.tz_is_supporter(peer.id),
              'peer_is_founder', public.tz_is_founder(peer.id),

              'last_message_at', c.last_message_at,

              'last_message_preview', c.last_message_preview,

              'last_message_sender_id', c.last_message_sender_id,

              'is_muted', coalesce(mine.is_muted, false),

              'is_pinned', mine.pinned_at is not null,

              'unread_count', (

                select count(*)

                from public.messages msg

                where msg.conversation_id = c.id

                  and msg.sender_id <> v_uid

                  and msg.deleted_at is null

                  and msg.created_at > coalesce(mine.last_read_at, mine.joined_at)

              )

            ) as item,

            mine.pinned_at,

            coalesce(c.last_message_at, c.created_at) as sort_at

          from public.conversations c

            join public.conversation_members mine

              on mine.conversation_id = c.id

             and mine.user_id = v_uid

             and mine.left_at is null

            left join lateral (

              select p.id, p.username, p.first_name, p.last_name, p.avatar_path, p.is_verified

              from public.conversation_members om

                join public.profiles p on p.id = om.user_id

              where om.conversation_id = c.id

                and om.user_id <> v_uid

                and om.left_at is null

              limit 1

            ) peer on true

          where c.kind = 'group'

             or (

               peer.id is not null

               and not public.is_blocked(v_uid, peer.id)

             )

        ) rows

      ),

      '[]'::jsonb

    )

  );

end;

$function$;

CREATE OR REPLACE FUNCTION public.chat_members(p_conversation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := public.tz_require_uid();
begin
  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'is_verified', p.is_verified,
            'is_supporter', public.tz_is_supporter(p.id),
            'is_founder', public.tz_is_founder(p.id),
            'role', m.role,
            'joined_at', m.joined_at
          )
          order by m.role desc, m.joined_at asc
        )
        from public.conversation_members m
          join public.profiles p on p.id = m.user_id
        where m.conversation_id = p_conversation_id
          and m.left_at is null
          and (
            (select c.kind from public.conversations c where c.id = p_conversation_id) = 'direct'
            or not public.is_blocked(v_uid, m.user_id)
          )
      ),
      '[]'::jsonb
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.tz_message_json(p_message_id uuid, p_me uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$

  select jsonb_build_object(

    'id', m.id,

    'conversation_id', m.conversation_id,

    'sender_id', m.sender_id,

    'sender_username', p.username,

    'sender_first_name', p.first_name,

    'sender_last_name', p.last_name,

    'sender_avatar_path', p.avatar_path,
    'sender_is_supporter', public.tz_is_supporter(m.sender_id),
    'sender_is_founder', public.tz_is_founder(m.sender_id),

    'kind', case when m.deleted_at is null then m.kind else 'text' end,

    'body', case when m.deleted_at is null then m.body else null end,

    'media_path', case when m.deleted_at is null then m.media_path else null end,

    'media_meta', case when m.deleted_at is null then m.media_meta else '{}'::jsonb end,

    'media', case when m.deleted_at is null then coalesce((

      select jsonb_agg(jsonb_build_object(

        'id', mm.id,

        'media_type', mm.media_type,

        'storage_path', mm.storage_path,

        'thumbnail_path', mm.thumbnail_path,

        'width', mm.width,

        'height', mm.height,

        'duration_ms', mm.duration_ms,

        'sort_order', mm.sort_order

      ) order by mm.sort_order)

      from public.message_media mm

      where mm.message_id = m.id

    ), '[]'::jsonb) else '[]'::jsonb end,

    'reply_to_id', m.reply_to_id,

    'reply_preview', case when r.id is null then null else jsonb_build_object(

      'id', r.id,

      'body', case when r.deleted_at is null then r.body else null end,

      'kind', r.kind,

      'sender_username', rp.username,

      'sender_first_name', rp.first_name,

      'deleted_at', r.deleted_at,

      'has_media', (

        r.media_path is not null

        or exists (select 1 from public.message_media mm where mm.message_id = r.id)

      )

    ) end,

    'edited_at', m.edited_at,

    'deleted_at', m.deleted_at,

    'created_at', m.created_at,

    'client_id', m.client_id,

    'is_mine', m.sender_id = p_me,

    'delivery_status', case

      when m.sender_id <> p_me then 'read'

      when (select count(*)

            from public.conversation_members cm

            where cm.conversation_id = m.conversation_id

              and cm.user_id <> m.sender_id

              and cm.left_at is null) = 0 then 'sent'

      when (select count(*)

            from public.message_receipts mr

            where mr.message_id = m.id

              and mr.user_id <> m.sender_id

              and mr.read_at is not null)

           >= (select count(*)

               from public.conversation_members cm

               where cm.conversation_id = m.conversation_id

                 and cm.user_id <> m.sender_id

                 and cm.left_at is null) then 'read'

      when (select count(*)

            from public.message_receipts mr

            where mr.message_id = m.id

              and mr.user_id <> m.sender_id

              and mr.delivered_at is not null)

           >= (select count(*)

               from public.conversation_members cm

               where cm.conversation_id = m.conversation_id

                 and cm.user_id <> m.sender_id

                 and cm.left_at is null) then 'delivered'

      else 'sent'

    end

  )

  from public.messages m

    join public.profiles p on p.id = m.sender_id

    left join public.messages r on r.id = m.reply_to_id

    left join public.profiles rp on rp.id = r.sender_id

  where m.id = p_message_id;

$function$;

CREATE OR REPLACE FUNCTION public.people_discover(p_query text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_sort text DEFAULT 'popular'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid    uuid := public.tz_require_uid();
  v_query  text := nullif(trim(coalesce(p_query, '')), '');
  v_city   text := nullif(trim(coalesce(p_city, '')), '');
  v_sort   text := coalesce(nullif(trim(p_sort), ''), 'popular');
  v_limit  integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_sort not in ('popular', 'new', 'city') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', x.id,
            'username', x.username,
            'first_name', x.first_name,
            'last_name', x.last_name,
            'bio', x.bio,
            'city', x.city_visible,
            'avatar_path', x.avatar_path,
            'is_verified', x.is_verified,
            'is_supporter', x.is_supporter,
            'is_founder', x.is_founder,
            'followers_count', x.followers_count,
            'created_at', x.created_at,
            'is_following', x.is_following,
            'profile_visibility', x.visibility
          )
          order by x.rn
        )
        from (
          select ranked.*
          from (
            select
              p.id,
              p.username,
              p.first_name,
              p.last_name,
              p.bio,
              p.avatar_path,
              p.is_verified,
              public.tz_is_supporter(p.id) as is_supporter,
              public.tz_is_founder(p.id) as is_founder,
              p.followers_count,
              p.created_at,
              case when coalesce(s.show_city, true) then p.city else null end as city_visible,
              coalesce(s.profile_visibility, 'public') as visibility,
              exists (
                select 1 from public.user_follows f
                where f.follower_id = v_uid and f.following_id = p.id
              ) as is_following,
              row_number() over (
                order by
                  case when v_sort = 'new' then p.created_at end desc,
                  case when v_sort = 'city' then
                    case when p.city is not null and v_city is not null
                              and lower(p.city) = lower(v_city) then 0 else 1 end
                  end asc,
                  p.followers_count desc,
                  p.username asc
              ) as rn
            from public.profiles p
              left join public.profile_settings s on s.user_id = p.id
            where p.id <> v_uid
              and p.account_status = 'active'
              and p.onboarding_completed
              and coalesce(s.discoverable, true)
              and not public.is_blocked(v_uid, p.id)
              and (v_query is null
                   or p.username ilike '%' || v_query || '%'
                   or p.first_name ilike '%' || v_query || '%'
                   or p.last_name ilike '%' || v_query || '%')
              and (v_city is null or (p.city is not null and lower(p.city) = lower(v_city)))
          ) ranked
          where ranked.rn > v_offset and ranked.rn <= v_offset + v_limit
        ) x
      ),
      '[]'::jsonb
    )
  );
end;
$function$;

create or replace function public.feed_list_comments(
  p_post_id uuid,
  p_limit   integer default 40,
  p_offset  integer default 0,
  p_sort    text default 'supporters'
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 40), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_owner  uuid;
  v_sort   text := coalesce(nullif(trim(p_sort), ''), 'supporters');
begin
  if v_sort not in ('supporters', 'newest') then
    raise exception 'invalid_sort' using errcode = '22023';
  end if;

  if not public.can_view_post(p_post_id) then
    raise exception 'post_not_found' using errcode = '22023';
  end if;

  select p.author_id into v_owner from public.posts p where p.id = p_post_id;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'post_id', c.post_id,
            'parent_id', c.parent_id,
            'body', c.body,
            'created_at', c.created_at,
            'is_mine', c.author_id = v_uid,
            'can_delete', c.author_id = v_uid or v_owner = v_uid or public.is_admin(),
            'author_id', pr.id,
            'author_username', pr.username,
            'author_first_name', pr.first_name,
            'author_last_name', pr.last_name,
            'author_avatar_path', pr.avatar_path,
            'author_is_verified', pr.is_verified,
            'author_is_supporter', public.tz_is_supporter(pr.id),
            'author_is_founder', public.tz_is_founder(pr.id)
          )
          order by c.ord, c.created_at desc
        )
        from (
          select pc.*,
                 case when v_sort = 'supporters' and public.tz_is_supporter(pc.author_id)
                      then 0 else 1 end as ord
          from public.post_comments pc
          where pc.post_id = p_post_id
            and not public.is_blocked(v_uid, pc.author_id)
          order by ord, pc.created_at desc
          limit v_limit offset v_offset
        ) c
          join public.profiles pr on pr.id = c.author_id
      ),
      '[]'::jsonb
    )
  );
end;
$$;

drop function if exists public.get_profile_view(text);

CREATE OR REPLACE FUNCTION public.get_profile_view(p_username text)
 RETURNS TABLE(id uuid, username citext, first_name text, last_name text, bio text, city text, district text, website text, avatar_path text, cover_path text, is_verified boolean, is_supporter boolean, is_founder boolean, founder_number integer, founder_joined_at timestamp with time zone, followers_count integer, following_count integer, posts_count integer, created_at timestamp with time zone, visibility text, restricted boolean, is_me boolean, i_follow boolean, follows_me boolean, is_friend boolean, friend_request_out uuid, friend_request_in uuid, blocked boolean, blocked_by_me boolean, accepts_friend_requests boolean, news_count integer, is_news_publisher boolean, news_notifications boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_me        uuid := auth.uid();
  v_target    public.profiles%rowtype;
  v_settings  public.profile_settings%rowtype;
  v_restricted boolean := false;
  v_blocked   boolean := false;
  v_by_me     boolean := false;
  v_i_follow  boolean := false;
  v_follows_me boolean := false;
  v_friends   boolean := false;
  v_news_count integer := 0;
  v_publisher boolean := false;
  v_notify    boolean := true;
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  select p.* into v_target
  from public.profiles p
  where p.username = lower(trim(p_username))
  limit 1;

  if not found then
    return;
  end if;

  v_blocked := public.is_blocked(v_me, v_target.id);
  v_by_me := exists (
    select 1 from public.user_blocks b
    where b.blocker_id = v_me and b.blocked_id = v_target.id
  );

  if v_blocked and not v_by_me then
    return;
  end if;

  select s.* into v_settings
  from public.profile_settings s
  where s.user_id = v_target.id;

  if not found then
    v_settings.profile_visibility := 'public';
    v_settings.show_city := true;
    v_settings.show_district := true;
    v_settings.allow_friend_requests := true;
  end if;

  if v_blocked then
    return query
    select
      v_target.id, v_target.username, null::text, null::text, null::text, null::text,
      null::text, null::text, null::text, null::text, false, public.tz_is_supporter(v_target.id),
      public.tz_is_founder(v_target.id), public.tz_founder_number(v_target.id), public.tz_founder_joined_at(v_target.id),
      0, 0, 0, v_target.created_at,
      v_settings.profile_visibility, true, v_target.id = v_me,
      false, false, false, null::uuid, null::uuid, true,
      true, false, 0, false, true;
    return;
  end if;

  v_i_follow := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_me and f.following_id = v_target.id
  );

  v_follows_me := exists (
    select 1 from public.user_follows f
    where f.follower_id = v_target.id and f.following_id = v_me
  );

  v_friends := public.are_friends(v_me, v_target.id);

  v_restricted :=
    v_target.id <> v_me
    and (
      (v_settings.profile_visibility = 'private' and not v_friends)
      or (v_settings.profile_visibility = 'followers' and not v_i_follow and not v_friends)
    );

  v_publisher := lower(v_target.username::text) = 'trabzonehaber'
    or exists (
      select 1 from public.ai_news_settings s
      where s.id
        and coalesce(s.publisher_user_id, '00000000-0000-0000-0000-000000000000'::uuid) = v_target.id
    );

  v_notify := coalesce((
    select np.news from public.notification_preferences np where np.user_id = v_me
  ), true);

  if not v_restricted then
    select count(*)::integer into v_news_count
    from public.posts p
    where p.author_id = v_target.id
      and p.moderation_status = 'visible'
      and (
        exists (
          select 1 from public.ai_news_publications pu
          where pu.post_id = p.id and pu.status = 'published'
        )
        or exists (
          select 1 from public.news_publication_links l
          where l.post_id = p.id and l.status = 'published'
        )
      );
  end if;

  return query
  select
    v_target.id,
    v_target.username,
    v_target.first_name,
    v_target.last_name,
    case when v_restricted then null else v_target.bio end,
    case when v_restricted or not v_settings.show_city then null else v_target.city end,
    case when v_restricted or not v_settings.show_district then null else v_target.district end,
    case when v_restricted then null else v_target.website end,
    v_target.avatar_path,
    case when v_restricted then null else v_target.cover_path end,
    v_target.is_verified,
    public.tz_is_supporter(v_target.id),
      public.tz_is_founder(v_target.id), public.tz_founder_number(v_target.id), public.tz_founder_joined_at(v_target.id),
    v_target.followers_count,
    v_target.following_count,
    v_target.posts_count,
    v_target.created_at,
    v_settings.profile_visibility,
    v_restricted,
    v_target.id = v_me,
    v_i_follow,
    v_follows_me,
    v_friends,
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_me and r.receiver_id = v_target.id and r.status = 'pending'
      limit 1
    ),
    (
      select r.id from public.friend_requests r
      where r.sender_id = v_target.id and r.receiver_id = v_me and r.status = 'pending'
      limit 1
    ),
    false,
    false,
    v_settings.allow_friend_requests,
    v_news_count,
    v_publisher,
    v_notify;
end;
$function$;

drop function if exists public.list_connections(uuid, text, integer, integer);

create or replace function public.list_connections(
  p_user_id uuid,
  p_kind    text,
  p_limit   integer default 30,
  p_offset  integer default 0
)
returns table (
  id              uuid,
  username        citext,
  first_name      text,
  last_name       text,
  bio             text,
  city            text,
  avatar_path     text,
  is_verified     boolean,
  is_supporter    boolean,
  is_founder      boolean,
  followers_count integer,
  is_following    boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_me       uuid := auth.uid();
  v_friends  boolean;
  v_settings public.profile_settings%rowtype;
  v_limit    integer := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_offset   integer := greatest(coalesce(p_offset, 0), 0);
begin
  if v_me is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;

  if p_kind not in ('followers', 'following') then
    raise exception 'invalid_kind' using errcode = '22023';
  end if;

  select s.* into v_settings from public.profile_settings s where s.user_id = p_user_id;

  if not found then
    v_settings.profile_visibility := 'public';
    v_settings.show_city := true;
  end if;

  v_friends := public.are_friends(v_me, p_user_id);

  -- Gizli hesabin baglantilari yalnizca kendisine ve arkadaslarina gorunur.
  if p_user_id <> v_me
     and not v_friends
     and coalesce(v_settings.profile_visibility, 'public') = 'private' then
    return;
  end if;

  return query
  select
    p.id,
    p.username,
    p.first_name,
    p.last_name,
    p.bio,
    case when coalesce(v_settings.show_city, true) then p.city else null end,
    p.avatar_path,
    p.is_verified,
    public.tz_is_supporter(p.id),
    public.tz_is_founder(p.id),
    p.followers_count,
    exists (
      select 1 from public.user_follows f2
      where f2.follower_id = v_me and f2.following_id = p.id
    )
  from public.profiles p
  where p.account_status = 'active'
    and not public.is_blocked(v_me, p.id)
    and (
      (p_kind = 'followers' and exists (
        select 1 from public.user_follows f
        where f.following_id = p_user_id and f.follower_id = p.id
      ))
      or
      (p_kind = 'following' and exists (
        select 1 from public.user_follows f
        where f.follower_id = p_user_id and f.following_id = p.id
      ))
    )
  order by p.followers_count desc, p.username asc
  limit v_limit offset v_offset;
end;
$$;


revoke all on function public.tz_comment_json(text, uuid, uuid) from public, anon;
grant execute on function public.tz_comment_json(text, uuid, uuid) to authenticated, service_role;

revoke all on function public.tz_post_json(uuid, uuid) from public, anon;
grant execute on function public.tz_post_json(uuid, uuid) to authenticated, service_role;

revoke all on function public.tz_reel_json(uuid, uuid) from public, anon;
grant execute on function public.tz_reel_json(uuid, uuid) to authenticated, service_role;

revoke all on function public.tz_reel_comment_json(uuid, uuid) from public, anon;
grant execute on function public.tz_reel_comment_json(uuid, uuid) to authenticated, service_role;

revoke all on function public.chat_list() from public, anon;
grant execute on function public.chat_list() to authenticated;

revoke all on function public.chat_members(uuid) from public, anon;
grant execute on function public.chat_members(uuid) to authenticated;

revoke all on function public.tz_message_json(uuid, uuid) from public, anon;
grant execute on function public.tz_message_json(uuid, uuid) to authenticated, service_role;

revoke all on function public.people_discover(text, text, text, integer, integer) from public, anon;
grant execute on function public.people_discover(text, text, text, integer, integer) to authenticated;

revoke all on function public.feed_list_comments(uuid, integer, integer, text) from public, anon;
grant execute on function public.feed_list_comments(uuid, integer, integer, text) to authenticated;

revoke all on function public.get_profile_view(text) from public, anon;
grant execute on function public.get_profile_view(text) to authenticated;

revoke all on function public.list_connections(uuid, text, integer, integer) from public, anon;
grant execute on function public.list_connections(uuid, text, integer, integer) to authenticated;
