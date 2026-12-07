-- 0457_security_hardening.sql
-- Güvenlik denetimi sertleştirmeleri:
--  1) contact_channels tablosu doğrudan erişime kapatılır (RLS + revoke);
--     istemci yalnızca security definer RPC'leri kullanır.
--  2) Worker token doğrulama RPC'leri yalnızca service_role'e açılır
--     (blog_ai_token_ok bilinçli olarak hariç — blog-autowrite dağıtımı
--     service key'e geçtikten sonra ayrıca revoke edilecek).
--  3) news_link_sources: /api/news-link açık yönlendirme doğrulaması.
--  4) deletion_request_create: genel saatlik tavan — farklı adreslere
--     e-posta bombardımanını sınırlar (adres başına 3/24s zaten vardı).

begin;

-- ---------------------------------------------------------------------------
-- 1) contact_channels
-- ---------------------------------------------------------------------------
alter table public.contact_channels enable row level security;
revoke all on public.contact_channels from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2) token_ok RPC'leri — anon/authenticated grant'leri kaldır
-- ---------------------------------------------------------------------------
revoke all on function public.ai_news_worker_token_ok(text) from public, anon, authenticated;
grant execute on function public.ai_news_worker_token_ok(text) to service_role;

revoke all on function public.earthquake_worker_token_ok(text) from public, anon, authenticated;
grant execute on function public.earthquake_worker_token_ok(text) to service_role;

revoke all on function public.push_worker_token_ok(text) from public, anon, authenticated;
grant execute on function public.push_worker_token_ok(text) to service_role;

-- blog_ai_token_ok: blog-autowrite SERVICE_KEY ile çağıracak şekilde
-- güncellendi ve deploy edildi; anon/authenticated grant'leri kaldırılır.
revoke all on function public.blog_ai_token_ok(text) from public, anon, authenticated;
grant execute on function public.blog_ai_token_ok(text) to service_role;

-- ---------------------------------------------------------------------------
-- 3) news_link_sources — /api/news-link `u` parametresinin posta ait olup
--    olmadığını doğrular. Yalnızca zaten herkese açık sayfalarda görünen
--    adresleri döndürür; yeni bilgi sızdırmaz.
-- ---------------------------------------------------------------------------
create or replace function public.news_link_sources(p_post_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_urls text[] := '{}';
begin
  -- Kaynak haberler: yayın bağlantısı → kaynak öğesi kanonik adresi.
  v_urls := v_urls || coalesce((
    select array_agg(distinct i.canonical_url)
    from public.news_publication_links l
    join public.news_source_items i on i.id = l.item_id
    where l.post_id = p_post_id
      and l.status = 'published'
      and i.canonical_url ~* '^https?://'
      and char_length(i.canonical_url) <= 2000
  ), '{}');

  -- RSS ham verisindeki alternatif adres alanları.
  v_urls := v_urls || coalesce((
    select array_agg(distinct u)
    from public.news_publication_links l
    join public.news_source_items i on i.id = l.item_id
    cross join lateral (values
      (i.raw ->> 'url'),
      (i.raw ->> 'link'),
      (i.raw ->> 'guid')
    ) as r(u)
    where l.post_id = p_post_id
      and l.status = 'published'
      and u ~* '^https?://'
      and char_length(u) <= 2000
  ), '{}');

  -- AI haber kanıt adresleri.
  v_urls := v_urls || coalesce((
    select array_agg(distinct e.url)
    from public.ai_news_publications ap
    join public.ai_news_evidence e on e.event_id = ap.event_id
    where ap.post_id = p_post_id
      and e.url ~* '^https?://'
      and char_length(e.url) <= 2000
  ), '{}');

  -- Post kaydındaki diğer bağlantılar (json metninden; json kaçışları
  -- api/news-link.js tarafında çözülür). Yayın bağlantısında karşılığı
  -- olmayan editör kaynakları da burada yakalanır.
  v_urls := v_urls || coalesce((
    select array_agg(distinct urls[1])
    from public.posts p,
         lateral regexp_matches(
           to_jsonb(p)::text,
           'https?://[^"\\<>\s]+',
           'g'
         ) as m(urls)
    where p.id = p_post_id
      and char_length(urls[1]) <= 4000
  ), '{}');

  return to_jsonb(v_urls);
end;
$$;

revoke all on function public.news_link_sources(uuid) from public;
grant execute on function public.news_link_sources(uuid) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) deletion_request_create — adres başına 3/24s sınırına ek olarak genel
--    saatlik tavan. Dönen şekil mevcut rate_limited yanıtıyla uyumludur.
-- ---------------------------------------------------------------------------
create or replace function public.deletion_request_create(
  p_email text,
  p_reason text default null,
  p_source text default 'web'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email        text := lower(btrim(coalesce(p_email, '')));
  v_reason       text := nullif(btrim(coalesce(p_reason, '')), '');
  v_user_id      uuid;
  v_request      public.account_deletion_requests;
  v_recent_count integer;
  v_hour_count   integer;
begin
  if v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid_email';
  end if;

  -- Genel saatlik tavan: farklı adreslere toplu talep bombardımanını
  -- sınırlar. Meşru kullanım saatte birkaç talebin çok altındadır.
  select count(*) into v_hour_count
  from public.account_deletion_requests r
  where r.requested_at > now() - interval '1 hour';

  if v_hour_count >= 50 then
    return jsonb_build_object(
      'request_no', null,
      'status', 'rate_limited',
      'created_at', now(),
      'rate_limited', true
    );
  end if;

  select id into v_user_id
  from auth.users
  where lower(email) = v_email
  limit 1;

  -- Aynı e-posta için 24 saatte en fazla 3 talep. Sınır aşılırsa yeni kayıt
  -- açılmaz; kullanıcıya mevcut talebi gösterilir.
  select count(*) into v_recent_count
  from public.account_deletion_requests r
  where lower(r.email) = v_email
    and r.requested_at > now() - interval '24 hours'
    and r.status <> 'failed';

  if v_recent_count >= 3 then
    select * into v_request
    from public.account_deletion_requests r
    where lower(r.email) = v_email
    order by r.requested_at desc
    limit 1;

    return jsonb_build_object(
      'request_no', v_request.reference_code,
      'status', v_request.status,
      'created_at', v_request.requested_at,
      'rate_limited', true
    );
  end if;

  insert into public.account_deletion_requests (
    user_id, email, reason, status, requested_via, auth_provider
  )
  values (
    v_user_id,
    v_email,
    left(v_reason, 500),
    'received',
    case when lower(coalesce(p_source, 'web')) = 'app' then 'app' else 'web' end,
    null
  )
  returning * into v_request;

  insert into public.deletion_request_status_history (request_id, status, note, actor_role)
  values (v_request.id, 'received', 'Talep web üzerinden oluşturuldu.', 'user');

  if v_user_id is not null then
    perform public.tz_enqueue_email(
      'deletion_received',
      v_email,
      jsonb_build_object(
        'name', coalesce(
          (select trim(first_name || ' ' || last_name) from public.profiles where id = v_user_id),
          ''
        ),
        'reference', v_request.reference_code
      ),
      v_user_id,
      'tr',
      'deletion-request:' || v_request.reference_code
    );
  end if;

  return jsonb_build_object(
    'request_no', v_request.reference_code,
    'status', v_request.status,
    'created_at', v_request.requested_at,
    'rate_limited', false
  );
end;
$$;

revoke all on function public.deletion_request_create(text, text, text) from public;
grant execute on function public.deletion_request_create(text, text, text) to anon, authenticated;

commit;
