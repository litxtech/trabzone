-- 0256: Multi-city haber — şehir adı çözümü + admin detayında şehir bilgisi.
--
-- api/news?city=<slug> sayfası şehir adını anon RPC ile çözer; cities tablosu
-- zaten anon erişime kapalı. admin_ai_news_review_get'e city_slug/city_name
-- eklenir (panel detay görünümü).

begin;

create or replace function public.public_news_city(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('slug', c.slug, 'name', c.name)
  from public.cities c
  where c.slug = lower(btrim(coalesce(p_slug, '')))
    and c.news_enabled
  limit 1;
$$;

revoke all on function public.public_news_city(text) from public;
grant execute on function public.public_news_city(text) to anon, authenticated;

create or replace function public.admin_ai_news_review_get(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_admin uuid := public.tz_admin_require('news.view', false);
  v_event public.ai_news_events%rowtype;
  v_draft public.ai_news_drafts%rowtype;
  v_queue public.ai_news_review_queue%rowtype;
  v_publication public.ai_news_publications%rowtype;
  v_city_name text;
begin
  select * into v_event from public.ai_news_events where id = p_event_id;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  select * into v_draft from public.ai_news_drafts
  where event_id = p_event_id and is_current
  order by version desc limit 1;

  select * into v_queue from public.ai_news_review_queue where event_id = p_event_id;
  select * into v_publication from public.ai_news_publications where event_id = p_event_id;

  select c.name into v_city_name from public.cities c where c.id = v_event.city_id;

  return jsonb_build_object(
    'event', jsonb_build_object(
      'id', v_event.id,
      'title', v_event.title,
      'status', v_event.status,
      'risk_level', v_event.risk_level,
      'category_slug', coalesce(v_draft.category_slug, v_event.category_slug),
      'district', coalesce(v_draft.district, v_event.district),
      'event_date', coalesce(v_draft.event_date, v_event.event_date),
      'city_slug', coalesce(v_event.city_slug, 'trabzon'),
      'city_name', coalesce(v_city_name, 'Trabzon'),
      'summary', v_event.summary,
      'primary_source', v_event.primary_source,
      'independent_sources', v_event.independent_sources,
      'conflict', v_event.conflict,
      'auto_block_reasons', to_jsonb(v_event.auto_block_reasons),
      'created_at', v_event.created_at
    ),
    'draft', case when v_draft.id is null then null else jsonb_build_object(
      'id', v_draft.id,
      'version', v_draft.version,
      'title', v_draft.title,
      'spot', v_draft.spot,
      'body', v_draft.body,
      'social_copy', v_draft.social_copy,
      'quality_score', v_draft.quality_score,
      'plagiarism_score', v_draft.plagiarism_score,
      'word_count', v_draft.word_count,
      'ai_model', v_draft.ai_model,
      'status', v_draft.status,
      'updated_at', v_draft.updated_at
    ) end,
    'queue', case when v_queue.id is null then null else jsonb_build_object(
      'id', v_queue.id,
      'reasons', to_jsonb(v_queue.reasons),
      'priority', v_queue.priority,
      'state', v_queue.state,
      'notes', v_queue.notes,
      'created_at', v_queue.created_at
    ) end,
    'publication', case when v_publication.id is null then null else jsonb_build_object(
      'id', v_publication.id,
      'post_id', v_publication.post_id,
      'mode', v_publication.mode,
      'status', v_publication.status,
      'published_at', v_publication.published_at,
      'retracted_at', v_publication.retracted_at,
      'retract_reason', v_publication.retract_reason
    ) end,
    'verification', coalesce((
      select jsonb_agg(jsonb_build_object(
        'checks', v.checks,
        'conflicts', v.conflicts,
        'passed', v.passed,
        'risk_level', v.risk_level,
        'model', v.model,
        'created_at', v.created_at
      ) order by v.created_at desc)
      from (
        select * from public.ai_news_verification_results
        where event_id = p_event_id order by created_at desc limit 3
      ) v
    ), '[]'::jsonb),
    'evidence', coalesce((
      select jsonb_agg(jsonb_build_object(
        'domain', v.source_domain::text,
        'kind', v.source_kind,
        'url', v.url,
        'title', v.title,
        'excerpt', v.excerpt,
        'facts', v.facts,
        'is_primary', v.is_primary,
        'independent', v.independent,
        'retrieved_at', v.retrieved_at
      ) order by v.is_primary desc, v.retrieved_at desc)
      from public.ai_news_evidence v
      where v.event_id = p_event_id
    ), '[]'::jsonb),
    'media', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id,
        'storage_path', m.storage_path,
        'license_code', m.license_code,
        'license_name', l.name_tr,
        'license_reference', m.license_reference,
        'attribution', m.attribution,
        'is_placeholder', m.is_placeholder,
        'event_match_score', m.event_match_score,
        'status', m.status,
        'alt_text', m.alt_text,
        'source_url', m.source_url,
        'reject_reason', m.removal_reason
      ) order by m.created_at desc)
      from public.ai_news_media_assets m
        left join public.ai_news_media_licenses l on l.code = m.license_code
      where m.event_id = p_event_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_ai_news_review_get(uuid) from public, anon;
grant execute on function public.admin_ai_news_review_get(uuid) to authenticated;

commit;
