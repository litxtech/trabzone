-- ---------------------------------------------------------------------------
-- 0396 — Merkezi Güncelleme Kampanyaları Yönetim Sistemi
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- 1. Güncelleme Kampanyaları Tablosu
create table if not exists public.update_campaigns (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null,
  image_url text,
  target_version text not null default '1.0.0',
  min_version text,
  platform text not null default 'all' check (platform in ('all', 'ios', 'android')),
  user_segment text not null default 'all' check (user_segment in ('all', 'staff', 'founders', 'supporters')),
  is_forced boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'published', 'paused', 'archived')),
  action_label text not null default 'Güncelle',
  postpone_hours integer not null default 24,
  ios_url text default 'https://apps.apple.com/tr/app/trabzone/id6825082780?l=tr',
  android_url text default 'https://play.google.com/store/apps/details?id=com.litxtech.trabzone',
  starts_at timestamptz default now(),
  ends_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_update_campaigns_status
  on public.update_campaigns(status, starts_at, ends_at);

-- 2. Kullanıcı Etkileşimleri / Gizleme ve Erteleme Kayıtları
create table if not exists public.update_campaign_interactions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.update_campaigns(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dismissed boolean not null default false,
  postponed_until timestamptz,
  updated_version_seen text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_update_campaign_user unique (campaign_id, user_id)
);

create index if not exists idx_update_interactions_user
  on public.update_campaign_interactions(user_id, campaign_id);

-- RLS
alter table public.update_campaigns enable row level security;
alter table public.update_campaign_interactions enable row level security;

-- Kampanyalar: Herkes yayınlanmış kampanyaları RPC üzerinden okur veya anon/auth okuyabilir
create policy update_campaigns_read on public.update_campaigns
  for select using (
    status = 'published'
    or public.has_permission('settings.manage')
    or public.has_permission('settings.view')
  );

create policy update_campaigns_admin on public.update_campaigns
  for all using (
    public.has_permission('settings.manage')
  );

-- Etkileşimler: Kullanıcı kendi etkileşimini okur/yazar, admin hepsi
create policy update_interactions_user on public.update_campaign_interactions
  for all using (
    auth.uid() = user_id or public.has_permission('settings.manage')
  );

-- ---------------------------------------------------------------------------
-- 3. İstemci İçin Etkin Güncelleme Kampanyası Kontrol RPC'si
-- ---------------------------------------------------------------------------
create or replace function public.get_active_update_campaign(
  p_platform text default 'all',
  p_current_version text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_campaign record;
  v_interaction record;
  v_now timestamptz := now();
  v_is_staff boolean := false;
  v_is_founder boolean := false;
  v_is_supporter boolean := false;
begin
  if v_uid is not null then
    v_is_staff := public.tz_is_staff(v_uid);
    v_is_founder := exists (
      select 1 from public.profiles p where p.id = v_uid and p.is_founder_member
    );
    v_is_supporter := exists (
      select 1 from public.premium_subscriptions s
      where s.user_id = v_uid and s.status in ('active', 'past_due', 'canceled')
        and s.current_period_end is not null and s.current_period_end > v_now
    ) or exists (
      select 1 from public.profiles p where p.id = v_uid and p.supporter_expires_at is not null and p.supporter_expires_at > v_now
    );
  end if;

  -- En yüksek öncelikli yayınlanmış aktif kampanyayı bul
  for v_campaign in
    select c.*
      from public.update_campaigns c
     where c.status = 'published'
       and (c.starts_at is null or c.starts_at <= v_now)
       and (c.ends_at is null or c.ends_at > v_now)
       and (c.platform = 'all' or c.platform = lower(trim(p_platform)))
     order by c.is_forced desc, c.created_at desc
  loop
    -- Segment kontrolü
    if v_campaign.user_segment = 'staff' and not v_is_staff then
      continue;
    elsif v_campaign.user_segment = 'founders' and not v_is_founder then
      continue;
    elsif v_campaign.user_segment = 'supporters' and not v_is_supporter then
      continue;
    end if;

    -- Kullanıcı etkileşim kontrolü (giriş yapmışsa)
    if v_uid is not null then
      select * into v_interaction
        from public.update_campaign_interactions
       where campaign_id = v_campaign.id
         and user_id = v_uid;

      if found then
        -- Zorunlu güncelleme değilse:
        if not v_campaign.is_forced then
          -- Kalıcı gizlenmiş mi?
          if v_interaction.dismissed then
            continue;
          end if;
          -- Ertelenmiş ve henüz süresi dolmamış mı?
          if v_interaction.postponed_until is not null and v_interaction.postponed_until > v_now then
            continue;
          end if;
        end if;
      end if;
    end if;

    -- Kampanya bulundu ve koşulları geçti
    return jsonb_build_object(
      'id', v_campaign.id,
      'title', v_campaign.title,
      'description', v_campaign.description,
      'image_url', v_campaign.image_url,
      'target_version', v_campaign.target_version,
      'min_version', v_campaign.min_version,
      'platform', v_campaign.platform,
      'is_forced', v_campaign.is_forced,
      'action_label', v_campaign.action_label,
      'postpone_hours', v_campaign.postpone_hours,
      'ios_url', v_campaign.ios_url,
      'android_url', v_campaign.android_url,
      'starts_at', v_campaign.starts_at,
      'ends_at', v_campaign.ends_at
    );
  end loop;

  return null;
end;
$$;

revoke all on function public.get_active_update_campaign(text, text) from public;
grant execute on function public.get_active_update_campaign(text, text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Kullanıcı Gizleme / Erteleme RPC'si
-- ---------------------------------------------------------------------------
create or replace function public.record_update_campaign_interaction(
  p_campaign_id uuid,
  p_action text, -- 'dismiss', 'postpone'
  p_app_version text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_hours integer;
  v_postponed_until timestamptz := null;
  v_dismissed boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object('ok', true, 'guest', true);
  end if;

  select postpone_hours into v_hours
    from public.update_campaigns
   where id = p_campaign_id;

  v_hours := coalesce(v_hours, 24);

  if p_action = 'dismiss' then
    v_dismissed := true;
  elsif p_action = 'postpone' then
    v_postponed_until := now() + (v_hours || ' hours')::interval;
  end if;

  insert into public.update_campaign_interactions (
    campaign_id,
    user_id,
    dismissed,
    postponed_until,
    updated_version_seen,
    updated_at
  )
  values (
    p_campaign_id,
    v_uid,
    v_dismissed,
    v_postponed_until,
    p_app_version,
    now()
  )
  on conflict (campaign_id, user_id) do update
    set dismissed = case when p_action = 'dismiss' then true else update_campaign_interactions.dismissed end,
        postponed_until = case when p_action = 'postpone' then excluded.postponed_until else update_campaign_interactions.postponed_until end,
        updated_version_seen = coalesce(excluded.updated_version_seen, update_campaign_interactions.updated_version_seen),
        updated_at = now();

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.record_update_campaign_interaction(uuid, text, text) from public;
grant execute on function public.record_update_campaign_interaction(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Admin Kampanya Yönetim RPC'leri
-- ---------------------------------------------------------------------------

-- 5.1 Admin Kampanya Listesi ve İstatistikleri
create or replace function public.admin_get_update_campaigns()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  perform public.tz_admin_require('settings.view');

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'title', c.title,
        'description', c.description,
        'image_url', c.image_url,
        'target_version', c.target_version,
        'min_version', c.min_version,
        'platform', c.platform,
        'user_segment', c.user_segment,
        'is_forced', c.is_forced,
        'status', c.status,
        'action_label', c.action_label,
        'postpone_hours', c.postpone_hours,
        'ios_url', c.ios_url,
        'android_url', c.android_url,
        'starts_at', c.starts_at,
        'ends_at', c.ends_at,
        'created_at', c.created_at,
        'dismissed_count', (
          select count(*) from public.update_campaign_interactions i
           where i.campaign_id = c.id and i.dismissed = true
        ),
        'postponed_count', (
          select count(*) from public.update_campaign_interactions i
           where i.campaign_id = c.id and i.postponed_until is not null
        )
      ) order by c.created_at desc
    ),
    '[]'::jsonb
  ) into v_result
  from public.update_campaigns c;

  return v_result;
end;
$$;

revoke all on function public.admin_get_update_campaigns() from public;
grant execute on function public.admin_get_update_campaigns() to authenticated, service_role;

-- 5.2 Kampanya Oluştur / Düzenle
create or replace function public.admin_save_update_campaign(p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_target_id uuid := (p_data->>'id')::uuid;
begin
  perform public.tz_admin_require('settings.manage');

  if v_target_id is not null then
    update public.update_campaigns
       set title = coalesce(p_data->>'title', title),
           description = coalesce(p_data->>'description', description),
           image_url = p_data->>'image_url',
           target_version = coalesce(p_data->>'target_version', target_version),
           min_version = p_data->>'min_version',
           platform = coalesce(p_data->>'platform', platform),
           user_segment = coalesce(p_data->>'user_segment', user_segment),
           is_forced = coalesce((p_data->>'is_forced')::boolean, is_forced),
           status = coalesce(p_data->>'status', status),
           action_label = coalesce(p_data->>'action_label', action_label),
           postpone_hours = coalesce((p_data->>'postpone_hours')::integer, postpone_hours),
           ios_url = coalesce(p_data->>'ios_url', ios_url),
           android_url = coalesce(p_data->>'android_url', android_url),
           starts_at = case when p_data ? 'starts_at' then (p_data->>'starts_at')::timestamptz else starts_at end,
           ends_at = case when p_data ? 'ends_at' then (p_data->>'ends_at')::timestamptz else ends_at end,
           updated_at = now()
     where id = v_target_id
     returning id into v_id;
  else
    insert into public.update_campaigns (
      title,
      description,
      image_url,
      target_version,
      min_version,
      platform,
      user_segment,
      is_forced,
      status,
      action_label,
      postpone_hours,
      ios_url,
      android_url,
      starts_at,
      ends_at,
      created_by
    )
    values (
      p_data->>'title',
      p_data->>'description',
      p_data->>'image_url',
      coalesce(p_data->>'target_version', '1.0.0'),
      p_data->>'min_version',
      coalesce(p_data->>'platform', 'all'),
      coalesce(p_data->>'user_segment', 'all'),
      coalesce((p_data->>'is_forced')::boolean, false),
      coalesce(p_data->>'status', 'draft'),
      coalesce(p_data->>'action_label', 'Güncelle'),
      coalesce((p_data->>'postpone_hours')::integer, 24),
      coalesce(p_data->>'ios_url', 'https://apps.apple.com/tr/app/trabzone/id6825082780?l=tr'),
      coalesce(p_data->>'android_url', 'https://play.google.com/store/apps/details?id=com.litxtech.trabzone'),
      case when p_data ? 'starts_at' then (p_data->>'starts_at')::timestamptz else now() end,
      case when p_data ? 'ends_at' then (p_data->>'ends_at')::timestamptz else null end,
      auth.uid()
    )
    returning id into v_id;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.admin_save_update_campaign(jsonb) from public;
grant execute on function public.admin_save_update_campaign(jsonb) to authenticated, service_role;

-- 5.3 Kampanyanın Durumunu Değiştir (Durdur/Yayınla/Arşivle)
create or replace function public.admin_set_update_campaign_status(
  p_campaign_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('settings.manage');

  if p_status not in ('draft', 'published', 'paused', 'archived') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  update public.update_campaigns
     set status = p_status,
         updated_at = now()
   where id = p_campaign_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_set_update_campaign_status(uuid, text) from public;
grant execute on function public.admin_set_update_campaign_status(uuid, text) to authenticated, service_role;

-- 5.4 Kampanyayı Sil
create or replace function public.admin_delete_update_campaign(
  p_campaign_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('settings.manage');

  delete from public.update_campaigns
   where id = p_campaign_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_delete_update_campaign(uuid) from public;
grant execute on function public.admin_delete_update_campaign(uuid) to authenticated, service_role;

-- 5.5 Kampanya Etkileşimlerini / Gizleme Tercihlerini Sıfırla
create or replace function public.admin_reset_update_campaign_interactions(
  p_campaign_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('settings.manage');

  delete from public.update_campaign_interactions
   where campaign_id = p_campaign_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.admin_reset_update_campaign_interactions(uuid) from public;
grant execute on function public.admin_reset_update_campaign_interactions(uuid) to authenticated, service_role;
