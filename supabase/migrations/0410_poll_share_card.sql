-- ---------------------------------------------------------------------------
-- 0410 — Anket paylaşım kartı (`/p/anket/{id}`)
--
-- `/api/share` endpoint'i `share_card` RPC'siyle OG kartı üretir. 'poll' türü
-- için soru, seçenek sayısı, oy sayısı ve sahibiyle kart döner; kartın
-- hedefi uygulama içi `/poll/{id}` rotasıdır.
-- ---------------------------------------------------------------------------

create or replace function public.share_card(p_type text, p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_card jsonb;
  v_detail jsonb;
  v_slug text;
  v_poll public.polls;
  v_options text;
begin
  -- Kullanıcı anketi ---------------------------------------------------------
  if p_type = 'poll' then
    begin
      select * into v_poll from public.polls where id = p_key::uuid;
    exception when others then
      return null;
    end;
    if v_poll.id is null then
      return null;
    end if;

    select string_agg(o.label, ' · ' order by o.position)
      into v_options
      from public.poll_options o
     where o.poll_id = v_poll.id;

    return jsonb_build_object(
      'type', 'poll',
      'label', 'Anket',
      'title', left(v_poll.question, 200),
      'description', coalesce(v_options, ''),
      'path', '/poll/' || v_poll.id::text,
      'deep_link', 'trabzone://poll/' || v_poll.id::text,
      'author_name', (
        select coalesce(nullif(trim(concat_ws(' ', pr.first_name, pr.last_name)), ''), pr.username)
          from public.profiles pr where pr.id = v_poll.created_by
      ),
      'author_username', (
        select pr.username::text from public.profiles pr where pr.id = v_poll.created_by
      ),
      'metrics', concat(
        v_poll.total_votes, ' oy · ',
        (select count(*) from public.poll_options o where o.poll_id = v_poll.id), ' seçenek'
      ),
      'published_at', v_poll.created_at
    );
  end if;

  v_card := public._share_card_legacy(p_type, p_key);
  if v_card is null or coalesce(v_card ->> 'type', '') <> 'post' then
    return v_card;
  end if;

  begin
    v_detail := public.news_post_detail(p_key::uuid);
  exception when others then
    v_detail := null;
  end;

  if v_detail is null then
    return v_card;
  end if;

  select coalesce(
    (select slug from public.ai_news_publications
      where post_id = p_key::uuid and status = 'published' limit 1),
    (select 'kaynak-' || post_id::text from public.news_publication_links
      where post_id = p_key::uuid and status = 'published' limit 1)
  ) into v_slug;

  return v_card || jsonb_build_object(
    'title', v_detail ->> 'title',
    'label', 'Haber',
    'description', coalesce(nullif(v_detail ->> 'summary', ''), v_detail ->> 'title'),
    'path', case when v_slug is not null then '/haber/' || v_slug else v_card ->> 'path' end,
    'bucket', 'posts',
    'image_path', v_detail -> 'media' -> 0 ->> 'storage_path',
    'author_name', coalesce(v_detail -> 'publisher' ->> 'display_name', 'Trabzone Haber'),
    'author_username', v_detail -> 'publisher' ->> 'username',
    'published_at', v_detail ->> 'published_at',
    'location', v_detail ->> 'district',
    'metrics', concat(
      coalesce((v_detail -> 'counts' ->> 'like')::integer, 0), ' beğeni · ',
      coalesce((v_detail -> 'counts' ->> 'comment')::integer, 0), ' yorum'
    ),
    'news', true
  );
end;
$$;

revoke all on function public.share_card(text, text) from public;
grant execute on function public.share_card(text, text)
  to anon, authenticated, service_role;
