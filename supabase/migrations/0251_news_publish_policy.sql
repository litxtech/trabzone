-- ---------------------------------------------------------------------------
-- 0251 — Haber yayın politikası: telif, risk, tazelik ve editoryal bekletme
--
-- Neden?
--   * Otomatik yayın kapıları "gevşek" varsayılanlarla çalışıyordu: telif
--     hakkı doğrulanmamış ('unverified') kaynaklar, risk C haberler, AI
--     sınıflandırıcının reddettiği içerikler ve yayın tarihi doğrulanamayan
--     kayıtlar otomatik yayına gidebiliyordu.
--   * `news_worker_publish_queue` (drain yolu) yalnızca 'prohibited' lisansı
--     ve izin bayrağını kontrol ediyordu; worker'ın risk/AI/tazelik kararları
--     kuyruğa yansımıyordu.
--   * Kaynak görselleri `can_use_images` izni olmasa da yayınlanabiliyordu
--     (`media_publish_requires_permission` varsayılanı false idi).
--
-- Bu migration:
--   1) `news_source_items`'a `risk_level` ve `auto_hold_reason` ekler.
--   2) `news_worker_item_classify`'ın risk ve otomatik-yayın bekletme
--      nedenini kaydetmesini sağlar.
--   3) `news_worker_publish_queue`'yu aynı editoryal politikayla günceller:
--      yalnızca 'permitted' (ve gevşek modda 'restricted') lisans, risk C
--      dışı, bekletme nedeni olmayan, yayın tarihi doğrulanmış ve taze
--      kayıtlar kuyruğa girer.
--   4) Görsel/video yayınında kaynak izin bayrağını varsayılan olarak zorunlu
--      kılar; izinli görsel yoksa gönderi görselsiz yayımlanır.
-- ---------------------------------------------------------------------------

begin;

set search_path = public, extensions;

-- 1) Kaynak haber: risk ve otomatik yayın bekletme nedeni -------------------
alter table public.news_source_items
  add column if not exists risk_level text
    check (risk_level in ('A', 'B', 'C')),
  add column if not exists auto_hold_reason text;

create index if not exists news_source_items_auto_hold_idx
  on public.news_source_items (auto_hold_reason)
  where auto_hold_reason is not null;

-- 2) Worker sınıflandırması: risk + bekletme nedeni -------------------------
create or replace function public.news_worker_item_classify(p_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.news_source_items%rowtype;
  v_cat text := nullif(btrim(coalesce(p_payload->>'category_slug', '')), '');
  v_district text := nullif(btrim(coalesce(p_payload->>'district', '')), '');
  v_keep boolean := coalesce((p_payload->>'keep')::boolean, true);
  v_reason text := nullif(btrim(coalesce(p_payload->>'reason', '')), '');
  v_risk text := upper(coalesce(nullif(btrim(coalesce(p_payload->>'risk', '')), ''), ''));
  v_hold text := nullif(btrim(coalesce(p_payload->>'auto_hold_reason', '')), '');
  v_status text;
begin
  select * into v_item from public.news_source_items where id = p_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'item_not_found');
  end if;

  if v_cat is not null and not exists (select 1 from public.news_categories where slug = v_cat) then
    v_cat := null;
  end if;
  if v_risk not in ('A', 'B', 'C') then
    v_risk := null;
  end if;

  if v_item.status in ('published','removed','rejected') then
    return jsonb_build_object('ok', true, 'skipped', true);
  end if;

  if not v_keep then
    v_status := 'blocked';
  elsif v_item.status = 'new' then
    v_status := 'pending_review';
  else
    v_status := v_item.status;
  end if;

  update public.news_source_items
     set category_slug = coalesce(v_cat, category_slug),
         district = coalesce(public.news_detect_district(
           coalesce(v_district, '') || ' ' || v_item.title || ' ' || coalesce(v_item.summary, '')
         ), district),
         risk_level = coalesce(v_risk, risk_level),
         -- Anahtar gönderildiyse değer doğrudan yazılır; null gönderilmesi
         -- önceki bekletme nedenini temizler.
         auto_hold_reason = case
           when p_payload ? 'auto_hold_reason' then v_hold
           else auto_hold_reason
         end,
         status = v_status,
         block_reason = case when v_status = 'blocked' then coalesce(v_reason, 'ai_rejected') else block_reason end
   where id = p_id;

  return jsonb_build_object('ok', true, 'status', v_status, 'category_slug', v_cat);
end;
$$;

revoke all on function public.news_worker_item_classify(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.news_worker_item_classify(uuid, jsonb) to service_role;

-- 3) Otomatik yayın kuyruğu: editoryal kapılar ------------------------------
create or replace function public.news_worker_publish_queue(p_limit integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_settings public.news_api_settings%rowtype;
begin
  select * into v_settings from public.news_api_settings where id;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'item_id', q.id,
      'connection_id', q.connection_id,
      'mode', q.publish_mode,
      'title', q.title
    ) order by q.first_seen_at)
    from (
      select i.id, i.connection_id, i.title, i.first_seen_at, c.publish_mode
      from public.news_source_items i
      join public.news_api_connections c on c.id = i.connection_id
      left join public.news_source_permissions p on p.connection_id = c.id
      left join public.news_api_filters f on f.connection_id = c.id
      where i.status = 'pending_review'
        and i.post_id is null
        and c.status = 'active'
        and c.auto_publish_enabled
        -- Telif: 'unverified' ve 'prohibited' asla; 'restricted' yalnızca
        -- yönetici izin kapısını gevşek tuttuğunda.
        and (
          c.license_status = 'permitted'
          or (c.license_status = 'restricted'
              and not coalesce(v_settings.auto_publish_requires_license, false))
        )
        and (
          c.publish_mode in ('source_profile', 'trabzone_digest', 'editor_approval')
          or (c.publish_mode = 'discovery' and coalesce(v_settings.allow_discovery_publish, true))
        )
        and (
          not coalesce(v_settings.auto_publish_requires_permission, false)
          or public.news_publish_mode_permitted(
            c.publish_mode,
            c.license_status,
            coalesce(p.can_republish_text, false),
            coalesce(p.can_republish_summary, false)
          )
        )
        -- Risk C (hassas haber) asla otomatik yayına girmez; sıkı modda yalnız
        -- risk A kabul edilir. Riski bilinmeyen eski kayıtlar (null) yalnızca
        -- gevşek modda kuyruğa girebilir.
        and (i.risk_level is null or i.risk_level <> 'C')
        and (not coalesce(v_settings.strict_risk_gate, false) or i.risk_level = 'A')
        -- Worker'ın yazdığı bekletme nedenleri (AI reddi, risk, eski haber)
        -- otomatik yayını durdurur.
        and i.auto_hold_reason is null
        -- Tazelik: yayın tarihi olmayan veya pencereyi aşan/eski kayıtlar
        -- otomatik yayınlanmaz; editör kuyruğunda bekler.
        and i.published_at is not null
        and i.published_at <= now() + interval '24 hours'
        and i.published_at >= now() - make_interval(
          hours => greatest(coalesce(f.date_window_hours, 72), 1)
        )
        and not exists (
          select 1 from public.news_source_items d
          where d.connection_id = i.connection_id
            and d.status = 'published'
            and d.published_at is not null
            and c.min_publish_interval_seconds > 0
            and d.published_at > now() - make_interval(secs => c.min_publish_interval_seconds)
        )
      order by i.first_seen_at
      limit least(greatest(coalesce(p_limit, 20), 1), 100)
    ) q
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.news_worker_publish_queue(integer) from public, anon, authenticated;
grant execute on function public.news_worker_publish_queue(integer) to service_role;

-- 4) Görsel/video izin kapısı varsayılanı sıkı -------------------------------
alter table public.news_api_settings
  alter column media_publish_requires_permission set default true,
  alter column video_publish_requires_permission set default true;

update public.news_api_settings
   set media_publish_requires_permission = true,
       video_publish_requires_permission = true
 where id;

commit;
