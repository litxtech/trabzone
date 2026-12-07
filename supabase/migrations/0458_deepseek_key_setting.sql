-- ---------------------------------------------------------------------------
-- 0458 — DeepSeek API anahtarı: admin panelinden yönetilebilir secret
--
-- Sorun: anahtar yalnızca edge function secret'ıydı (DEEPSEEK_API_KEY);
-- değiştirmek CLI/secret deploy gerektiriyordu. Artık app_settings'te
-- `ai.deepseek_api_key` olarak tutulur (is_public=false → yalnızca
-- service_role okur), edge function'lar önce DB'ye bakar, yoksa env'e düşer.
--
-- Güvenlik:
--   • admin_settings_get değeri maskeler (settings.view admini bile tam
--     anahtarı göremez).
--   • admin_settings_set bu anahtarı reddeder — tek yazma yolu
--     admin_ai_key_set'tir ve audit'e yalnızca maskeli hâli yazılır.
--   • app_public_settings is_public=false satırı zaten döndürmez.
-- ---------------------------------------------------------------------------

insert into public.app_settings (key, value, description_tr, is_public)
values (
  'ai.deepseek_api_key',
  '{"key": ""}'::jsonb,
  'DeepSeek API anahtarı — AI haber, blog, canlı haber ve sürüm notları kullanır. Yalnızca admin_ai_key_set ile değiştirilir.',
  false
)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Maskeli okuma (settings.view)
-- ---------------------------------------------------------------------------
create or replace function public.admin_ai_key_status()
returns jsonb
language plpgsql
stable security definer
set search_path = public
as $$
declare
  v_key text;
  v_at  timestamptz;
begin
  perform public.tz_admin_require('settings.view');

  select value ->> 'key', updated_at
    into v_key, v_at
    from public.app_settings
   where key = 'ai.deepseek_api_key';

  return jsonb_build_object(
    'is_set', coalesce(length(v_key), 0) > 0,
    'masked', case
      when coalesce(length(v_key), 0) > 0
        then left(v_key, 3) || '…' || right(v_key, 4)
      else null end,
    'updated_at', v_at
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Güvenli güncelleme (settings.manage + gerekçe; audit maskeli)
-- ---------------------------------------------------------------------------
create or replace function public.admin_ai_key_set(p_key text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_admin_require('settings.manage', true);
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_key    text := trim(coalesce(p_key, ''));
  v_old    text;
  v_mask   text;
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if v_key !~ '^[A-Za-z0-9_\-]{10,200}$' then
    raise exception 'invalid_key_format' using errcode = '22023';
  end if;

  select value ->> 'key' into v_old
    from public.app_settings
   where key = 'ai.deepseek_api_key';

  insert into public.app_settings (key, value, updated_by, updated_at)
  values ('ai.deepseek_api_key', jsonb_build_object('key', v_key), v_uid, now())
  on conflict (key) do update
    set value = excluded.value,
        updated_by = excluded.updated_by,
        updated_at = now();

  v_mask := case
    when coalesce(length(v_old), 0) > 0 then left(v_old, 3) || '…' || right(v_old, 4)
    else null end;

  perform public.tz_admin_audit(
    'ai_key.updated',
    'DeepSeek API anahtarı güncellendi',
    'app_setting',
    'ai.deepseek_api_key',
    jsonb_build_object(
      'old_masked', v_mask,
      'new_masked', left(v_key, 3) || '…' || right(v_key, 4),
      'reason', left(v_reason, 400)
    )
  );

  return jsonb_build_object(
    'ok', true,
    'masked', left(v_key, 3) || '…' || right(v_key, 4)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Genel ayar RPC'lerini secret anahtara karşı koru
-- ---------------------------------------------------------------------------

-- admin_settings_get: bu anahtarın değerini maskele.
create or replace function public.admin_settings_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.tz_admin_require('settings.view');

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', s.key,
        'value', case
          when s.key = 'ai.deepseek_api_key'
            then jsonb_build_object('key',
              case when coalesce(s.value ->> 'key', '') <> ''
                then left(s.value ->> 'key', 3) || '…' || right(s.value ->> 'key', 4)
                else '' end)
          else s.value
        end,
        'description', s.description_tr,
        'is_public', s.is_public,
        'updated_at', s.updated_at,
        'updated_by_name', p.display_name
      ) order by s.key)
      from public.app_settings s
      left join public.profiles p on p.id = s.updated_by
    ), '[]'::jsonb)
  );
end;
$$;

-- admin_settings_set: secret anahtarı reddet — tek yol admin_ai_key_set.
create or replace function public.admin_settings_set(
  p_key text,
  p_value jsonb,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_admin_require('settings.manage', true);
  v_old jsonb;
  v_old_row public.app_settings%rowtype;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if v_reason is null or char_length(v_reason) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_old_row from public.app_settings where key = p_key;
  if not found then
    raise exception 'setting_not_found' using errcode = '22023';
  end if;

  if p_key = 'ai.deepseek_api_key' then
    raise exception 'use_admin_ai_key_set' using errcode = '22023';
  end if;

  if p_key = 'security.require_admin_mfa'
     and (p_value #>> '{}')::boolean is true
     and not public.is_super_admin() then
    raise exception 'insufficient_privilege' using errcode = '42501';
  end if;

  v_old := v_old_row.value;

  update public.app_settings
     set value = coalesce(p_value, '{}'::jsonb),
         updated_by = v_uid,
         updated_at = now()
   where key = p_key;

  perform public.tz_admin_audit(
    'settings.updated',
    'Uygulama ayarı güncellendi',
    'app_setting',
    p_key,
    jsonb_build_object('old', v_old, 'new', p_value, 'reason', left(v_reason, 400))
  );

  return jsonb_build_object('key', p_key, 'value', p_value);
end;
$$;

-- ---------------------------------------------------------------------------
-- Yetkiler
-- ---------------------------------------------------------------------------
revoke all on function public.admin_ai_key_status() from public, anon;
revoke all on function public.admin_ai_key_set(text, text) from public, anon;

grant execute on function public.admin_ai_key_status() to authenticated;
grant execute on function public.admin_ai_key_set(text, text) to authenticated;
