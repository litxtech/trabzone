-- ---------------------------------------------------------------------------
-- 0397 — Hikâye Durumu Kontrolü ve Hikâye Yanıtı Geliştirmesi
-- ---------------------------------------------------------------------------
set search_path = public, extensions;

-- Bir hikâyenin şu anda aktif olup olmadığını (süresi dolmamış, silinmemiş) kontrol eden RPC
create or replace function public.check_story_active(p_story_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_story public.stories%rowtype;
begin
  select * into v_story
    from public.stories
   where id = p_story_id;

  if not found then
    return jsonb_build_object(
      'is_active', false,
      'reason', 'deleted'
    );
  end if;

  if v_story.expires_at <= now() then
    return jsonb_build_object(
      'is_active', false,
      'reason', 'expired'
    );
  end if;

  if v_story.moderation_status <> 'visible' then
    return jsonb_build_object(
      'is_active', false,
      'reason', 'removed'
    );
  end if;

  return jsonb_build_object(
    'is_active', true,
    'story_id', v_story.id,
    'author_id', v_story.author_id,
    'expires_at', v_story.expires_at
  );
end;
$$;

revoke all on function public.check_story_active(uuid) from public;
grant execute on function public.check_story_active(uuid) to authenticated, service_role;
