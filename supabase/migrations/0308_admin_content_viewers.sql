-- ---------------------------------------------------------------------------
-- 0308 — Yöneticiye özel içerik görüntüleyen listesi
--
-- `content_unique_views` zaten her tekil görüntüleme için viewer_user_id
-- tutuyor; bu migration o veriyi yöneticiye açan tek RPC'yi ekler.
-- İzin `report.view`'dir: admin_view_analytics ile aynı yetki yüzeyi.
-- Sahiplik veya içerik görünürlüğü kontrolü YAPILMAZ — yönetici gizli,
-- kaldırılmış veya kendisine ait olmayan her içeriğin görüntüleyenlerini
-- görebilir. Anonim görüntülemeler hesapla ilişkilendirilemediği için
-- listede yer almaz (video_viewers ile aynı kural).
--
-- Ayrıca `video_viewers` yöneticiye de açılır; video_views tablosu
-- content_unique_views'tan bağımsız tutulduğu için ayrı fonksiyon gerekir.
-- ---------------------------------------------------------------------------

set search_path = public, extensions;

create or replace function public.content_view_viewers(
  p_content_type text,
  p_content_id   uuid,
  p_limit        integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_admin_require('report.view');
  v_type  text := lower(btrim(coalesce(p_content_type, '')));
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 200);
begin
  if p_content_id is null then
    return jsonb_build_object('items', '[]'::jsonb);
  end if;

  if not exists (
    select 1 from public.view_content_types t where t.code = v_type
  ) then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(item order by (item->>'viewed_at')::timestamptz desc)
        from (
          select jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'is_verified', p.is_verified,
            'account_status', p.account_status,
            'is_self', p.id = v_uid,
            'viewed_at', v.first_viewed_at,
            'surface', v.surface
          ) as item
          from public.content_unique_views v
            join public.profiles p on p.id = v.viewer_user_id
          where v.content_type = v_type
            and v.content_id = p_content_id
          order by v.first_viewed_at desc
          limit v_limit
        ) t
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.content_view_viewers(text, uuid, integer) from public, anon;
grant execute on function public.content_view_viewers(text, uuid, integer) to authenticated;

-- video_viewers: sahiplik kontrolüne yönetici istisnası eklenir ve
-- izleme süresi/ tamamlama bilgisi döner (yönetici incelemesi için).
create or replace function public.video_viewers(
  p_video_id uuid,
  p_limit    integer default 60
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 60), 1), 100);
begin
  if not exists (
    select 1
    from public.videos v
    where v.id = p_video_id
      and (v.author_id = v_uid or public.is_admin())
  ) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(item order by (item->>'viewed_at')::timestamptz desc)
        from (
          select jsonb_build_object(
            'user_id', p.id,
            'username', p.username,
            'first_name', p.first_name,
            'last_name', p.last_name,
            'avatar_path', p.avatar_path,
            'is_verified', p.is_verified,
            'viewed_at', vv.last_seen_at,
            'watch_seconds', vv.watch_seconds,
            'completed', vv.completed
          ) as item
          from (
            select vv2.video_id,
                   vv2.viewer_id,
                   max(vv2.last_seen_at) as last_seen_at,
                   sum(vv2.watch_seconds) as watch_seconds,
                   bool_or(vv2.completed) as completed
            from public.video_views vv2
            where vv2.video_id = p_video_id
              and vv2.viewer_id is not null
              and (vv2.viewer_id <> v_uid or public.is_admin())
            group by vv2.video_id, vv2.viewer_id
            order by max(vv2.last_seen_at) desc
            limit v_limit
          ) vv
            join public.profiles p on p.id = vv.viewer_id
          where p.account_status = 'active'
            and (public.is_admin() or not public.is_blocked(v_uid, p.id))
        ) t
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.video_viewers(uuid, integer) from public, anon;
grant execute on function public.video_viewers(uuid, integer) to authenticated;
