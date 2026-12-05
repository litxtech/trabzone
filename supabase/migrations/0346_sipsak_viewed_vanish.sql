-- 0346: Şipşak "bir kez görülür" kuralı
--
-- İzleyen bir Şipşak'ı bir kez gördükten sonra o içerik onun için yok
-- olur: liste RPC'si artık izleyicinin görüntülediği başkasına ait
-- içerikleri döndürmez. İçerik sahibi kendi Şipşak'larını her zaman
-- görür (yönetebilmek için).

create or replace function public.tz_sipsak_items(p_author uuid, p_me uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'media_path', s.media_path,
        'media_type', s.media_type,
        'caption', s.caption,
        'overlay', s.overlay,
        'created_at', s.created_at,
        'expires_at', s.expires_at,
        'viewed', exists (
          select 1 from public.sipsak_views v
          where v.sipsak_id = s.id and v.viewer_id = p_me
        ),
        'view_count', case when p_author = p_me then (
          select count(*) from public.sipsak_views v where v.sipsak_id = s.id
        ) else null end
      )
      order by s.created_at asc
    ),
    '[]'::jsonb
  )
  from public.sipsaks s
  where s.author_id = p_author
    and s.expires_at > now()
    and s.moderation_status = 'visible'
    -- Bir kez görüntülenen içerik izleyene bir daha gösterilmez;
    -- yazar kendi içeriklerini her zaman görür.
    and (
      p_author = p_me
      or not exists (
        select 1 from public.sipsak_views v
        where v.sipsak_id = s.id and v.viewer_id = p_me
      )
    );
$$;

revoke all on function public.tz_sipsak_items(uuid, uuid) from public, anon, authenticated;
