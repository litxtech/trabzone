-- 0346: Merkezi etiket sistemi — istemci RPC katmanı
--
-- Arama, etiket/konum sayfaları, takip, trend, konu kategorisi, konum etiketi,
-- mention yönetimi, görsel üzerinde kişi etiketi ve admin yönetimi.
-- feed_create_post p_topics + p_location parametreleriyle genişletilir.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- İçerik sahipliği yardımcısı (konu/konum/medya etiketi yazma kontrolleri)
-- ---------------------------------------------------------------------------
create or replace function public.tags_content_owner(p_content_type text, p_content_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case p_content_type
    when 'post' then (select p.author_id from public.posts p where p.id = p_content_id)
    when 'reel' then (select r.author_id from public.reels r where r.id = p_content_id)
    when 'story' then (select s.author_id from public.stories s where s.id = p_content_id)
  end;
$$;

revoke all on function public.tags_content_owner(text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Hashtag arama (öneri listesi + arama ekranı)
-- ---------------------------------------------------------------------------
create or replace function public.tag_search(p_query text default '', p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 20);
  v_slug  text := public.tz_tag_slug(p_query);
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(row_data order by rn)
      from (
        select
          row_number() over (
            order by (t.slug = v_slug) desc, t.usage_count desc, t.follower_count desc, t.slug
          ) as rn,
          jsonb_build_object(
            'id', t.id,
            'slug', t.slug,
            'display', t.display,
            'usage_count', t.usage_count,
            'follower_count', t.follower_count
          ) as row_data
        from public.tags t
        where not t.is_banned
          and not t.is_hidden
          and (
            v_slug is null
            or t.slug like v_slug || '%'
            or t.slug like '%' || v_slug || '%'
            or public.tz_tag_slug(t.display) like v_slug || '%'
          )
        order by (t.slug = v_slug) desc, t.usage_count desc, t.slug
        limit v_limit
      ) s
    ), '[]'::jsonb),
    'normalized', v_slug
  );
end;
$$;

revoke all on function public.tag_search(text, integer) from public, anon;
grant execute on function public.tag_search(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- @kişi arama (mention önerileri)
-- Engellenenler ve 'nobody' tercihli kullanıcılar listeden düşer; 'following'
-- tercihli kullanıcı yalnızca kendisini takip etmeyenlere gösterilmez.
-- ---------------------------------------------------------------------------
create or replace function public.tag_mention_search(p_query text default '', p_limit integer default 8)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 20);
  v_q     text := lower(trim(coalesce(p_query, '')));
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(row_data order by rn)
      from (
        select
          row_number() over (
            order by
              exists (
                select 1 from public.user_follows f
                where f.follower_id = v_uid and f.following_id = pr.id
              ) desc,
              (lower(pr.username::text) like v_q || '%') desc,
              pr.followers_count desc,
              pr.username
          ) as rn,
          jsonb_build_object(
            'id', pr.id,
            'username', pr.username,
            'display_name', nullif(trim(pr.first_name || ' ' || pr.last_name), ''),
            'avatar_path', pr.avatar_path,
            'is_verified', pr.is_verified
          ) as row_data
        from public.profiles pr
          left join public.profile_settings s on s.user_id = pr.id
        where pr.account_status = 'active'
          and pr.id <> v_uid
          and not public.is_blocked(v_uid, pr.id)
          and coalesce(s.allow_mentions, 'everyone') <> 'nobody'
          and (
            coalesce(s.allow_mentions, 'everyone') = 'everyone'
            or exists (
              select 1 from public.user_follows f
              where f.follower_id = pr.id and f.following_id = v_uid
            )
          )
          and (
            v_q = ''
            or lower(pr.username::text) like v_q || '%'
            or lower(pr.first_name || ' ' || pr.last_name) like '%' || v_q || '%'
          )
        order by rn
        limit v_limit
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.tag_mention_search(text, integer) from public, anon;
grant execute on function public.tag_mention_search(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Etiket sayfası başlığı + ilişkili etiketler
-- ---------------------------------------------------------------------------
create or replace function public.tag_page(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_tag public.tags;
  v_slug text := public.tz_tag_slug(p_slug);
begin
  if v_slug is null then
    return null;
  end if;

  select * into v_tag from public.tags t where t.slug = v_slug;
  if not found or (v_tag.is_banned and not public.is_admin()) then
    return null;
  end if;

  return jsonb_build_object(
    'id', v_tag.id,
    'slug', v_tag.slug,
    'display', v_tag.display,
    'usage_count', v_tag.usage_count,
    'follower_count', v_tag.follower_count,
    'post_count', (
      select count(*)
      from public.content_tags ct
        join public.posts p on p.id = ct.content_id
        join public.profiles pr on pr.id = p.author_id
      where ct.tag_id = v_tag.id
        and ct.content_type = 'post'
        and p.moderation_status = 'visible'
        and pr.account_status = 'active'
        and not public.is_blocked(v_uid, p.author_id)
        and (p.visibility = 'public' or p.author_id = v_uid or public.is_following(p.author_id))
    ),
    'is_following', exists (
      select 1 from public.tag_follows tf
      where tf.user_id = v_uid and tf.tag_id = v_tag.id
    ),
    'notify', coalesce((
      select tf.notify from public.tag_follows tf
      where tf.user_id = v_uid and tf.tag_id = v_tag.id
    ), false),
    'muted', coalesce((
      select tf.muted from public.tag_follows tf
      where tf.user_id = v_uid and tf.tag_id = v_tag.id
    ), false),
    'related', coalesce((
      select jsonb_agg(rel order by rel ->> 'shared' desc)
      from (
        select jsonb_build_object(
          'slug', rt.slug,
          'display', rt.display,
          'shared', count(*)
        ) as rel
        from public.content_tags mine
          join public.content_tags other
            on other.content_type = mine.content_type
           and other.content_id = mine.content_id
           and other.tag_id <> mine.tag_id
          join public.tags rt on rt.id = other.tag_id
        where mine.tag_id = v_tag.id
          and mine.content_type = 'post'
          and not rt.is_banned
          and not rt.is_hidden
        group by rt.slug, rt.display
        order by count(*) desc
        limit 8
      ) r
    ), '[]'::jsonb),
    'sipsak', coalesce((
      select jsonb_agg(item order by item ->> 'created_at' desc)
      from (
        select jsonb_build_object(
          'id', s.id,
          'author_id', s.author_id,
          'author_username', pr.username,
          'author_avatar_path', pr.avatar_path,
          'media_path', s.media_path,
          'media_type', s.media_type,
          'created_at', s.created_at
        ) as item
        from public.content_tags ct
          join public.stories s on s.id = ct.content_id
          join public.profiles pr on pr.id = s.author_id
        where ct.tag_id = v_tag.id
          and ct.content_type = 'story'
          and s.kind = 'sipsak'
          and s.moderation_status = 'visible'
          and s.expires_at > now()
          and public.can_view_profile_content(s.author_id)
        order by s.created_at desc
        limit 12
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.tag_page(text) from public, anon;
grant execute on function public.tag_page(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Etiket içerik akışı: sekmeler popular | latest | photos | videos
-- Offset sayfalama; has_more ile sonsuz kaydırma.
-- ---------------------------------------------------------------------------
create or replace function public.tag_feed(
  p_slug   text,
  p_tab    text default 'latest',
  p_offset integer default 0,
  p_limit  integer default 12
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_tab    text := coalesce(nullif(trim(p_tab), ''), 'latest');
  v_slug   text := public.tz_tag_slug(p_slug);
  v_tag_id uuid;
begin
  if v_tab not in ('popular', 'latest', 'photos', 'videos') then
    raise exception 'invalid_tab' using errcode = '22023';
  end if;
  if v_slug is null then
    return jsonb_build_object('items', '[]'::jsonb, 'has_more', false, 'next_offset', null);
  end if;

  select t.id into v_tag_id
  from public.tags t
  where t.slug = v_slug and not t.is_banned;

  if v_tag_id is null then
    return jsonb_build_object('items', '[]'::jsonb, 'has_more', false, 'next_offset', null);
  end if;

  return (
    with base as (
      select
        p.id,
        p.created_at,
        (p.like_count + p.comment_count * 2 + p.save_count * 2) as score
      from public.content_tags ct
        join public.posts p on p.id = ct.content_id
        join public.profiles pr on pr.id = p.author_id
      where ct.tag_id = v_tag_id
        and ct.content_type = 'post'
        and p.moderation_status = 'visible'
        and pr.account_status = 'active'
        and not public.is_blocked(v_uid, p.author_id)
        and (
          p.visibility = 'public'
          or p.author_id = v_uid
          or public.is_following(p.author_id)
        )
        and (
          v_tab in ('latest', 'popular')
          or exists (
            select 1 from public.post_media m
            where m.post_id = p.id
              and m.media_type = case v_tab when 'photos' then 'image' else 'video' end
          )
        )
        and (v_tab <> 'popular' or p.created_at > now() - interval '30 days')
      order by
        case when v_tab = 'popular' then (p.like_count + p.comment_count * 2 + p.save_count * 2) end desc nulls last,
        p.created_at desc
      limit v_limit + 1
      offset v_offset
    ),
    numbered as (
      select
        b.id,
        row_number() over (
          order by
            case when v_tab = 'popular' then b.score end desc nulls last,
            b.created_at desc
        ) as rn
      from base b
    )
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(public.tz_post_json(n.id, v_uid) order by n.rn)
        from numbered n where n.rn <= v_limit
      ), '[]'::jsonb),
      'has_more', (select count(*) from numbered) > v_limit,
      'next_offset', case
        when (select count(*) from numbered) > v_limit then v_offset + v_limit
        else null
      end
    )
  );
end;
$$;

revoke all on function public.tag_feed(text, text, integer, integer) from public, anon;
grant execute on function public.tag_feed(text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Etiket takibi
-- ---------------------------------------------------------------------------
create or replace function public.tag_follow(p_tag_id uuid, p_notify boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if not exists (select 1 from public.tags t where t.id = p_tag_id and not t.is_banned) then
    raise exception 'tag_not_found' using errcode = '22023';
  end if;
  insert into public.tag_follows (user_id, tag_id, notify)
  values (v_uid, p_tag_id, coalesce(p_notify, false))
  on conflict (user_id, tag_id) do update
    set muted = false;
  return jsonb_build_object('following', true);
end;
$$;

create or replace function public.tag_unfollow(p_tag_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.tag_follows where user_id = v_uid and tag_id = p_tag_id;
  return jsonb_build_object('following', false);
end;
$$;

-- Bildirim / sessize alma tercihi ayrı yönetilir: takip etmek bildirim açmaz.
create or replace function public.tag_follow_prefs(
  p_tag_id uuid,
  p_notify boolean default null,
  p_muted  boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.tag_follows
     set notify = coalesce(p_notify, notify),
         muted  = coalesce(p_muted, muted)
   where user_id = v_uid and tag_id = p_tag_id;
  if not found then
    raise exception 'not_following' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.tag_followed_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'slug', t.slug,
          'display', t.display,
          'usage_count', t.usage_count,
          'notify', tf.notify,
          'muted', tf.muted
        )
        order by t.usage_count desc
      )
      from public.tag_follows tf
        join public.tags t on t.id = tf.tag_id
      where tf.user_id = v_uid
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.tag_follow(uuid, boolean) from public, anon;
revoke all on function public.tag_unfollow(uuid) from public, anon;
revoke all on function public.tag_follow_prefs(uuid, boolean, boolean) from public, anon;
revoke all on function public.tag_followed_list() from public, anon;
grant execute on function public.tag_follow(uuid, boolean) to authenticated;
grant execute on function public.tag_unfollow(uuid) to authenticated;
grant execute on function public.tag_follow_prefs(uuid, boolean, boolean) to authenticated;
grant execute on function public.tag_followed_list() to authenticated;

-- ---------------------------------------------------------------------------
-- Trend etiketler: gerçek kullanım verisi; tekil yazar ve etkileşim ağırlıklı.
-- Yazar başına en fazla 5 gönderi sayılır → tek kişi trend şişiremez.
-- ---------------------------------------------------------------------------
create or replace function public.tag_trending(
  p_window text default 'day',
  p_limit  integer default 10
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 10), 1), 30);
  v_window interval := case coalesce(p_window, 'day')
    when 'week' then interval '7 days'
    else interval '1 day'
  end;
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(row_data order by (row_data ->> 'score')::numeric desc)
      from (
        select
          jsonb_build_object(
            'id', t.id,
            'slug', t.slug,
            'display', t.display,
            'post_count', count(distinct p.id),
            'author_count', count(distinct p.author_id),
            'score',
              count(distinct p.author_id) * 5
              + count(distinct p.id)
              + coalesce(sum(p.like_count + p.comment_count * 2 + p.save_count * 2), 0)
          ) as row_data
        from (
          -- Aynı etikete bir günde 5'ten fazla gönderi yığan yazarın
          -- TÜM katkısı düşülür: tek kişi trend manipüle edemez.
          select ct.tag_id, p.id, p.author_id, p.like_count, p.comment_count, p.save_count
          from public.content_tags ct
            join public.posts p on p.id = ct.content_id
            join public.profiles pr on pr.id = p.author_id
          where ct.content_type = 'post'
            and p.created_at > now() - v_window
            and p.moderation_status = 'visible'
            and pr.account_status = 'active'
            and not public.is_blocked(v_uid, p.author_id)
            and p.visibility = 'public'
            and not exists (
              select 1
              from public.content_tags cx
                join public.posts px on px.id = cx.content_id
              where cx.tag_id = ct.tag_id
                and cx.content_type = 'post'
                and px.author_id = p.author_id
                and px.created_at > now() - v_window
              group by px.author_id
              having count(*) > 5
            )
          limit 4000
        ) p
          join public.tags t on t.id = p.tag_id
        where not t.is_banned
          and not t.is_hidden
        group by t.id, t.slug, t.display
        order by
          count(distinct p.author_id) * 5
          + count(distinct p.id)
          + coalesce(sum(p.like_count + p.comment_count * 2 + p.save_count * 2), 0) desc
        limit v_limit
      ) s
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.tag_trending(text, integer) from public, anon;
grant execute on function public.tag_trending(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Konu kategorileri
-- ---------------------------------------------------------------------------
create or replace function public.tag_categories_list()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'slug', c.slug,
          'name', c.name,
          'icon', c.icon,
          'tone', c.tone,
          'sort_order', c.sort_order
        )
        order by c.sort_order, c.name
      )
      from public.tag_categories c
      where c.is_active
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.tag_categories_list() from public, anon;
grant execute on function public.tag_categories_list() to authenticated;

-- İçerik sahibi konu seçer (en fazla 3).
create or replace function public.tag_set_topics(
  p_content_type text,
  p_content_id   uuid,
  p_category_ids uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_owner uuid;
  v_ids   uuid[];
begin
  if p_content_type not in ('post', 'reel', 'story') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  v_owner := public.tags_content_owner(p_content_type, p_content_id);
  if v_owner is null then
    raise exception 'content_not_found' using errcode = '22023';
  end if;
  if v_owner <> v_uid then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  select array_agg(distinct c.id) into v_ids
  from public.tag_categories c
  where c.id = any (coalesce(p_category_ids, '{}'::uuid[]))
    and c.is_active;

  if coalesce(array_length(v_ids, 1), 0) > 3 then
    raise exception 'too_many_topics' using errcode = '22023';
  end if;

  delete from public.content_categories
  where content_type = p_content_type and content_id = p_content_id;

  insert into public.content_categories (category_id, content_type, content_id)
  select unnest(coalesce(v_ids, '{}'::uuid[])), p_content_type, p_content_id;

  return jsonb_build_object('ok', true, 'count', coalesce(array_length(v_ids, 1), 0));
end;
$$;

revoke all on function public.tag_set_topics(text, uuid, uuid[]) from public, anon;
grant execute on function public.tag_set_topics(text, uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- Konum etiketi: 'district' | 'neighborhood' | 'city' (mekân için
-- place_link_content zaten var). Tek konum/içerik; null temizler.
-- ---------------------------------------------------------------------------
create or replace function public.tag_set_location(
  p_content_type text,
  p_content_id   uuid,
  p_kind         text,
  p_id           text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_owner uuid;
begin
  if p_content_type not in ('post', 'reel', 'story') then
    raise exception 'invalid_content_type' using errcode = '22023';
  end if;

  v_owner := public.tags_content_owner(p_content_type, p_content_id);
  if v_owner is null then
    raise exception 'content_not_found' using errcode = '22023';
  end if;
  if v_owner <> v_uid then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  delete from public.content_locations
  where content_type = p_content_type and content_id = p_content_id;

  if p_kind is null or p_id is null then
    return jsonb_build_object('ok', true, 'cleared', true);
  end if;

  if p_kind = 'district' then
    if not exists (select 1 from public.districts d where d.id = p_id::bigint) then
      raise exception 'location_not_found' using errcode = '22023';
    end if;
    insert into public.content_locations (content_type, content_id, district_id)
    values (p_content_type, p_content_id, p_id::bigint);
  elsif p_kind = 'neighborhood' then
    if not exists (select 1 from public.neighborhoods n where n.id = p_id::bigint) then
      raise exception 'location_not_found' using errcode = '22023';
    end if;
    insert into public.content_locations (content_type, content_id, neighborhood_id)
    values (p_content_type, p_content_id, p_id::bigint);
  elsif p_kind = 'city' then
    if not exists (select 1 from public.cities c where c.id = p_id::uuid) then
      raise exception 'location_not_found' using errcode = '22023';
    end if;
    insert into public.content_locations (content_type, content_id, city_id)
    values (p_content_type, p_content_id, p_id::uuid);
  else
    raise exception 'invalid_location_kind' using errcode = '22023';
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.tag_set_location(text, uuid, text, text) from public, anon;
grant execute on function public.tag_set_location(text, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Konum sayfası + akışı (ilçe / mahalle / şehir / mekân)
-- ---------------------------------------------------------------------------
create or replace function public.location_page(p_kind text, p_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid  uuid := public.tz_require_uid();
  v_name text;
begin
  if p_kind = 'district' then
    select d.name || ', ' || c.name into v_name
    from public.districts d join public.cities c on c.id = d.city_id
    where d.id = p_id::bigint;
  elsif p_kind = 'neighborhood' then
    select n.name || ', ' || d.name || ' / ' || c.name into v_name
    from public.neighborhoods n
      join public.districts d on d.id = n.district_id
      join public.cities c on c.id = d.city_id
    where n.id = p_id::bigint;
  elsif p_kind = 'city' then
    select c.name into v_name from public.cities c where c.id = p_id::uuid;
  elsif p_kind = 'place' then
    select p.name || ', ' || d.name into v_name
    from public.places p join public.districts d on d.id = p.district_id
    where p.id = p_id::uuid and p.status = 'published';
  else
    raise exception 'invalid_location_kind' using errcode = '22023';
  end if;

  if v_name is null then
    return null;
  end if;

  return jsonb_build_object(
    'kind', p_kind,
    'id', p_id,
    'name', v_name,
    'post_count', (
      select count(*) from (
        select cl.content_id
        from public.content_locations cl
          join public.posts p on p.id = cl.content_id
        where cl.content_type = 'post'
          and p.moderation_status = 'visible'
          and (
            (p_kind = 'district' and cl.district_id = p_id::bigint)
            or (p_kind = 'neighborhood' and cl.neighborhood_id = p_id::bigint)
            or (p_kind = 'city' and cl.city_id = p_id::uuid)
          )
        union all
        select pcl.post_id
        from public.place_content_links pcl
          join public.posts p on p.id = pcl.post_id
        where p_kind = 'place'
          and pcl.place_id = p_id::uuid
          and p.moderation_status = 'visible'
      ) counted
    ),
    'is_following', exists (
      select 1 from public.location_follows lf
      where lf.user_id = v_uid
        and (
          (p_kind = 'district' and lf.district_id = p_id::bigint)
          or (p_kind = 'neighborhood' and lf.neighborhood_id = p_id::bigint)
          or (p_kind = 'city' and lf.city_id = p_id::uuid)
          or (p_kind = 'place' and lf.place_id = p_id::uuid)
        )
    )
  );
end;
$$;

create or replace function public.location_feed(
  p_kind   text,
  p_id     text,
  p_offset integer default 0,
  p_limit  integer default 12
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 12), 1), 30);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  if p_kind not in ('district', 'neighborhood', 'city', 'place') or p_id is null then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  return (
    with base as (
      select p.id, p.created_at
      from public.posts p
        join public.profiles pr on pr.id = p.author_id
      where p.moderation_status = 'visible'
        and pr.account_status = 'active'
        and not public.is_blocked(v_uid, p.author_id)
        and (
          p.visibility = 'public'
          or p.author_id = v_uid
          or public.is_following(p.author_id)
        )
        and (
          exists (
            select 1 from public.content_locations cl
            where cl.content_type = 'post'
              and cl.content_id = p.id
              and (
                (p_kind = 'district' and cl.district_id = p_id::bigint)
                or (p_kind = 'neighborhood' and cl.neighborhood_id = p_id::bigint)
                or (p_kind = 'city' and cl.city_id = p_id::uuid)
              )
          )
          or (
            p_kind = 'place'
            and exists (
              select 1 from public.place_content_links pcl
              where pcl.post_id = p.id and pcl.place_id = p_id::uuid
            )
          )
        )
      order by p.created_at desc
      limit v_limit + 1
      offset v_offset
    ),
    numbered as (select b.id, row_number() over () as rn from base b)
    select jsonb_build_object(
      'items', coalesce((
        select jsonb_agg(public.tz_post_json(n.id, v_uid) order by n.rn)
        from numbered n where n.rn <= v_limit
      ), '[]'::jsonb),
      'has_more', (select count(*) from numbered) > v_limit,
      'next_offset', case
        when (select count(*) from numbered) > v_limit then v_offset + v_limit
        else null
      end
    )
  );
end;
$$;

create or replace function public.location_follow(
  p_kind   text,
  p_id     text,
  p_notify boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if p_kind not in ('district', 'neighborhood', 'city', 'place') or p_id is null then
    raise exception 'invalid_location' using errcode = '22023';
  end if;

  insert into public.location_follows (user_id, city_id, district_id, neighborhood_id, place_id, notify)
  values (
    v_uid,
    case when p_kind = 'city' then p_id::uuid end,
    case when p_kind = 'district' then p_id::bigint end,
    case when p_kind = 'neighborhood' then p_id::bigint end,
    case when p_kind = 'place' then p_id::uuid end,
    coalesce(p_notify, false)
  )
  on conflict do nothing;

  return jsonb_build_object('following', true);
end;
$$;

create or replace function public.location_unfollow(p_kind text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  delete from public.location_follows lf
  where lf.user_id = v_uid
    and (
      (p_kind = 'district' and lf.district_id = p_id::bigint)
      or (p_kind = 'neighborhood' and lf.neighborhood_id = p_id::bigint)
      or (p_kind = 'city' and lf.city_id = p_id::uuid)
      or (p_kind = 'place' and lf.place_id = p_id::uuid)
    );
  return jsonb_build_object('following', false);
end;
$$;

revoke all on function public.location_page(text, text) from public, anon;
revoke all on function public.location_feed(text, text, integer, integer) from public, anon;
revoke all on function public.location_follow(text, text, boolean) from public, anon;
revoke all on function public.location_unfollow(text, text) from public, anon;
grant execute on function public.location_page(text, text) to authenticated;
grant execute on function public.location_feed(text, text, integer, integer) to authenticated;
grant execute on function public.location_follow(text, text, boolean) to authenticated;
grant execute on function public.location_unfollow(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Mention yönetimi: etiketlenen kişi kaldırabilir / itiraz edebilir
-- ---------------------------------------------------------------------------
create or replace function public.mention_remove(p_mention_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.mentions
     set status = 'removed', removed_at = now()
   where id = p_mention_id and mentioned_id = v_uid;
  if not found then
    raise exception 'mention_not_found' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.mention_list_mine(
  p_limit  integer default 30,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(row_data order by row_data ->> 'created_at' desc)
      from (
        select jsonb_build_object(
          'id', m.id,
          'content_type', m.content_type,
          'content_id', m.content_id,
          'status', m.status,
          'created_at', m.created_at,
          'author_username', pr.username,
          'author_avatar_path', pr.avatar_path
        ) as row_data
        from public.mentions m
          join public.profiles pr on pr.id = m.author_id
        where m.mentioned_id = v_uid
          and public.tags_content_visible(m.content_type, m.content_id)
        order by m.created_at desc
        limit least(greatest(p_limit, 1), 50) offset greatest(p_offset, 0)
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.mention_remove(uuid) from public, anon;
revoke all on function public.mention_list_mine(integer, integer) from public, anon;
grant execute on function public.mention_remove(uuid) to authenticated;
grant execute on function public.mention_list_mine(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- Şikâyet: etiket raporu
-- ---------------------------------------------------------------------------
create or replace function public.tag_report(p_tag_id uuid, p_reason text, p_details text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  if p_reason not in ('spam', 'fake', 'inappropriate', 'wrong_location', 'fraud', 'other') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if not exists (select 1 from public.tags t where t.id = p_tag_id) then
    raise exception 'tag_not_found' using errcode = '22023';
  end if;
  insert into public.content_reports (reporter_id, target_type, target_id, reason, details)
  values (v_uid, 'tag', p_tag_id, p_reason, nullif(trim(coalesce(p_details, '')), ''))
  on conflict do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.tag_report(uuid, text, text) from public, anon;
grant execute on function public.tag_report(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Görsel üzerinde kişi etiketi (normalize x/y)
-- ---------------------------------------------------------------------------
create or replace function public.media_tag_points_set(p_media_id uuid, p_points jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_owner  uuid;
  v_post   uuid;
  v_item   jsonb;
  v_target uuid;
  v_pref   text;
  v_actor  text;
  v_count  integer := 0;
begin
  select m.post_id, p.author_id into v_post, v_owner
  from public.post_media m join public.posts p on p.id = m.post_id
  where m.id = p_media_id;

  if v_owner is null then
    raise exception 'media_not_found' using errcode = '22023';
  end if;
  if v_owner <> v_uid then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  if jsonb_typeof(coalesce(p_points, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_points, '[]'::jsonb)) > 10 then
    raise exception 'invalid_points' using errcode = '22023';
  end if;

  delete from public.media_tag_points where media_id = p_media_id;

  select pr.username into v_actor from public.profiles pr where pr.id = v_uid;

  for v_item in select * from jsonb_array_elements(coalesce(p_points, '[]'::jsonb))
  loop
    begin
      v_target := nullif(v_item ->> 'user_id', '')::uuid;
    exception when others then
      v_target := null;
    end;

    if v_target is null or v_target = v_uid then
      continue;
    end if;

    if not exists (
      select 1 from public.profiles pr
      where pr.id = v_target and pr.account_status = 'active'
    ) or public.is_blocked(v_uid, v_target) then
      continue;
    end if;

    select s.allow_mentions into v_pref
    from public.profile_settings s where s.user_id = v_target;

    if coalesce(v_pref, 'everyone') = 'nobody' then
      continue;
    end if;
    if v_pref = 'following' and not exists (
      select 1 from public.user_follows f
      where f.follower_id = v_target and f.following_id = v_uid
    ) then
      continue;
    end if;

    if (v_item ->> 'x')::double precision not between 0 and 1
       or (v_item ->> 'y')::double precision not between 0 and 1 then
      continue;
    end if;

    insert into public.media_tag_points (media_id, user_id, x, y, created_by)
    values (p_media_id, v_target, (v_item ->> 'x')::double precision, (v_item ->> 'y')::double precision, v_uid)
    on conflict (media_id, user_id) do update
      set x = excluded.x, y = excluded.y;

    v_count := v_count + 1;

    -- Bildirim yalnızca ilk etikette: güncellemede zaten bildirilmiş kişiye tekrar gitmez.
    if not exists (
      select 1 from public.mentions m
      where m.content_type = 'post'
        and m.content_id = v_post
        and m.mentioned_id = v_target
    ) then
      perform public.tz_notify(
        v_target, v_uid, 'mention',
        coalesce(v_actor, 'Bir kullanıcı') || ' seni bir fotoğrafta etiketledi',
        null, 'post', v_post::text, '/post/' || v_post::text
      );
      insert into public.mentions (content_type, content_id, author_id, mentioned_id)
      values ('post', v_post, v_uid, v_target)
      on conflict (content_type, content_id, mentioned_id) do nothing;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'count', v_count);
end;
$$;

create or replace function public.media_tag_points_list(p_media_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', tp.id,
          'user_id', tp.user_id,
          'username', pr.username,
          'display_name', nullif(trim(pr.first_name || ' ' || pr.last_name), ''),
          'avatar_path', pr.avatar_path,
          'x', tp.x,
          'y', tp.y
        )
      )
      from public.media_tag_points tp
        join public.profiles pr on pr.id = tp.user_id
      where tp.media_id = p_media_id
    ), '[]'::jsonb)
  )
  where exists (
    select 1 from public.post_media m
    where m.id = p_media_id and public.can_view_post(m.post_id)
  );
$$;

revoke all on function public.media_tag_points_set(uuid, jsonb) from public, anon;
revoke all on function public.media_tag_points_list(uuid) from public, anon;
grant execute on function public.media_tag_points_set(uuid, jsonb) to authenticated;
grant execute on function public.media_tag_points_list(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: kategori ve etiket yönetimi
-- ---------------------------------------------------------------------------
create or replace function public.admin_tag_category_save(
  p_id         uuid default null,
  p_slug       text default null,
  p_name       text default null,
  p_icon       text default null,
  p_tone       text default null,
  p_sort_order integer default null,
  p_is_active  boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  if p_id is null then
    if p_slug is null or p_slug !~ '^[a-z0-9-]{2,48}$'
       or p_name is null or char_length(trim(p_name)) not between 2 and 60 then
      raise exception 'invalid_category' using errcode = '22023';
    end if;
    insert into public.tag_categories (slug, name, icon, tone, sort_order, is_active)
    values (
      p_slug,
      trim(p_name),
      coalesce(p_icon, 'pricetag-outline'),
      coalesce(p_tone, 'primary'),
      coalesce(p_sort_order, 0),
      coalesce(p_is_active, true)
    )
    returning id into v_id;
  else
    update public.tag_categories
       set name       = coalesce(nullif(trim(p_name), ''), name),
           icon       = coalesce(nullif(trim(p_icon), ''), icon),
           tone       = coalesce(p_tone, tone),
           sort_order = coalesce(p_sort_order, sort_order),
           is_active  = coalesce(p_is_active, is_active),
           updated_at = now()
     where id = p_id
     returning id into v_id;
    if v_id is null then
      raise exception 'category_not_found' using errcode = '22023';
    end if;
  end if;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.admin_tag_categories_list()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'slug', c.slug,
          'name', c.name,
          'icon', c.icon,
          'tone', c.tone,
          'sort_order', c.sort_order,
          'is_active', c.is_active,
          'content_count', (
            select count(*) from public.content_categories cc
            where cc.category_id = c.id
          )
        )
        order by c.sort_order, c.name
      )
      from public.tag_categories c
    ), '[]'::jsonb)
  )
  where public.is_admin();
$$;

create or replace function public.admin_tag_set_state(
  p_tag_id    uuid,
  p_is_banned boolean default null,
  p_is_hidden boolean default null,
  p_reason    text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  update public.tags
     set is_banned  = coalesce(p_is_banned, is_banned),
         is_hidden  = coalesce(p_is_hidden, is_hidden),
         ban_reason = case
           when coalesce(p_is_banned, false) then nullif(trim(coalesce(p_reason, '')), '')
           else ban_reason
         end
   where id = p_tag_id;
  if not found then
    raise exception 'tag_not_found' using errcode = '22023';
  end if;

  -- Yasaklanan etiketin bağları koparılır; içerikler silinmez.
  if coalesce(p_is_banned, false) then
    delete from public.content_tags where tag_id = p_tag_id;
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.admin_tag_list(p_query text default '', p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_slug text := public.tz_tag_slug(p_query);
begin
  if not public.is_admin() then
    raise exception 'not_admin' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'slug', t.slug,
          'display', t.display,
          'usage_count', t.usage_count,
          'follower_count', t.follower_count,
          'is_banned', t.is_banned,
          'is_hidden', t.is_hidden,
          'ban_reason', t.ban_reason,
          'last_used_at', t.last_used_at
        )
        order by t.usage_count desc
      )
      from (
        select * from public.tags t
        where v_slug is null or t.slug like '%' || v_slug || '%'
        order by t.usage_count desc
        limit least(greatest(p_limit, 1), 100)
      ) t
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_tag_category_save(uuid, text, text, text, text, integer, boolean) from public, anon;
revoke all on function public.admin_tag_categories_list() from public, anon;
revoke all on function public.admin_tag_set_state(uuid, boolean, boolean, text) from public, anon;
revoke all on function public.admin_tag_list(text, integer) from public, anon;
grant execute on function public.admin_tag_category_save(uuid, text, text, text, text, integer, boolean) to authenticated;
grant execute on function public.admin_tag_categories_list() to authenticated;
grant execute on function public.admin_tag_set_state(uuid, boolean, boolean, text) to authenticated;
grant execute on function public.admin_tag_list(text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- feed_create_post: p_topics (kategori uuid[]) + p_location (jsonb)
-- Gövde 0311'in temiz hali; yalnızca sona konu/konum yazımı eklendi.
-- ---------------------------------------------------------------------------
drop function if exists public.feed_create_post(text, jsonb, text, text);

create or replace function public.feed_create_post(
  p_body       text default null,
  p_media      jsonb default '[]'::jsonb,
  p_visibility text default 'public',
  p_city       text default null,
  p_topics     uuid[] default null,
  p_location   jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := public.tz_require_uid();
  v_body     text := nullif(trim(coalesce(p_body, '')), '');
  v_media    jsonb := coalesce(p_media, '[]'::jsonb);
  v_vis      text := coalesce(nullif(trim(p_visibility), ''), 'public');
  v_item     jsonb;
  v_count    integer := 0;
  v_post_id  uuid;
  v_type     text;
  v_thumb    text;
  v_index    integer := 0;
  v_loc_kind text;
  v_loc_id   bigint;
begin
  perform public.tz_require_supporter(v_uid);
  if v_vis not in ('public', 'followers') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  if v_body is not null and char_length(v_body) > 2000 then
    raise exception 'body_too_long' using errcode = '22023';
  end if;

  if jsonb_typeof(v_media) <> 'array' then
    raise exception 'invalid_media' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(v_media);
  if v_count > 10 then
    raise exception 'too_many_media' using errcode = '22023';
  end if;

  if v_body is null and v_count = 0 then
    raise exception 'empty_post' using errcode = '22023';
  end if;

  -- Çocuk hesabı: herkese açık paylaşım ve konum etiketi sunucuda kapatılır.
  if public.safety_is_child_protected(v_uid) then
    v_vis := 'followers';
    p_city := null;
    p_location := null;
  end if;

  perform public.safety_check_rate('post_create', 20, interval '1 day');

  insert into public.posts (author_id, body, visibility, city)
  values (v_uid, v_body, v_vis, nullif(trim(coalesce(p_city, '')), ''))
  returning id into v_post_id;

  for v_item in select * from jsonb_array_elements(v_media)
  loop
    v_type := v_item ->> 'media_type';
    if v_type not in ('image', 'video') then
      raise exception 'invalid_media_type' using errcode = '22023';
    end if;

    perform public.tz_validate_media_path(v_item ->> 'storage_path', v_uid);

    v_thumb := nullif(trim(coalesce(v_item ->> 'thumbnail_path', '')), '');
    if v_thumb is not null then
      perform public.tz_validate_media_path(v_thumb, v_uid);
    end if;

    insert into public.post_media (
      post_id, storage_path, thumbnail_path, media_type, width, height, duration_ms, sort_order
    )
    values (
      v_post_id,
      v_item ->> 'storage_path',
      v_thumb,
      v_type,
      nullif(v_item ->> 'width', '')::integer,
      nullif(v_item ->> 'height', '')::integer,
      nullif(v_item ->> 'duration_ms', '')::integer,
      v_index
    );

    v_index := v_index + 1;
  end loop;

  -- Konu kategorileri: en fazla 3 aktif kategori.
  insert into public.content_categories (category_id, content_type, content_id)
  select c.id, 'post', v_post_id
  from public.tag_categories c
  where c.id = any (coalesce(p_topics, '{}'::uuid[]))
    and c.is_active
  limit 3;

  -- Konum etiketi: {"kind":"district"|"neighborhood"|"city","id":<no>}
  if jsonb_typeof(coalesce(p_location, 'null'::jsonb)) = 'object' then
    v_loc_kind := p_location ->> 'kind';
    begin
      v_loc_id := nullif(p_location ->> 'id', '')::bigint;
    exception when others then
      v_loc_id := null;
    end;

    if v_loc_kind = 'city' then
      begin
        if exists (select 1 from public.cities c where c.id = (p_location ->> 'id')::uuid) then
          insert into public.content_locations (content_type, content_id, city_id)
          values ('post', v_post_id, (p_location ->> 'id')::uuid);
        end if;
      exception when others then null;
      end;
    elsif v_loc_id is not null then
      if v_loc_kind = 'district' and exists (select 1 from public.districts d where d.id = v_loc_id) then
        insert into public.content_locations (content_type, content_id, district_id)
        values ('post', v_post_id, v_loc_id);
      elsif v_loc_kind = 'neighborhood' and exists (select 1 from public.neighborhoods n where n.id = v_loc_id) then
        insert into public.content_locations (content_type, content_id, neighborhood_id)
        values ('post', v_post_id, v_loc_id);
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_post_id);
end;
$$;

revoke all on function public.feed_create_post(text, jsonb, text, text, uuid[], jsonb) from public, anon;
grant execute on function public.feed_create_post(text, jsonb, text, text, uuid[], jsonb) to authenticated;

notify pgrst, 'reload schema';
