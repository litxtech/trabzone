-- 0438_chat_archive_delete.sql — Sohbet yönetimi: arşiv, silme, toplu silme
--
-- conversation_members üzerine kullanıcıya özel üç damga eklenir:
--   * archived_at : sohbet ana listeden arşiv kutusuna taşınır. Yeni mesaj
--     arşivden çıkarmaz; kullanıcı elle geri alır (sabit organizasyon).
--   * hidden_at   : "Sohbeti sil" damgası. Son mesaj bu damgadan yeniyse
--     sohbet listede yeniden görünür (DM'de karşı taraf yazınca geri gelir).
--   * cleared_at  : bu andan önceki mesajlar yalnızca bu kullanıcıdan gizlenir.
--
-- Silme davranışı:
--   * DM    → hidden_at + cleared_at; üyelik durur, yeni mesaj sohbeti geri getirir.
--   * Grup  → aynı temizlik + left_at (grup sohbetini silmek gruptan da çıkarır).

alter table public.conversation_members
  add column if not exists archived_at timestamptz,
  add column if not exists hidden_at timestamptz,
  add column if not exists cleared_at timestamptz;

create index if not exists conversation_members_archived_idx
  on public.conversation_members (user_id, archived_at)
  where archived_at is not null and left_at is null;

-- ---------------------------------------------------------------------------
-- Arşivle / arşivden çıkar (kullanıcıya özel)
-- ---------------------------------------------------------------------------
create or replace function public.chat_set_archive(
  p_conversation_id uuid,
  p_archived boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
begin
  update public.conversation_members
     set archived_at = case when p_archived then now() else null end
   where conversation_id = p_conversation_id
     and user_id = v_uid
     and left_at is null;

  if not found then
    raise exception 'not_allowed' using errcode = '42501';
  end if;

  return coalesce(p_archived, false);
end;
$$;

revoke all on function public.chat_set_archive(uuid, boolean) from public, anon;
grant execute on function public.chat_set_archive(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Toplu sohbet silme. Tek silme ve "tümünü sil" aynı yoldan geçer; grup
-- sohbetleri için silme aynı zamanda ayrılmadır.
-- ---------------------------------------------------------------------------
create or replace function public.chat_delete_many(p_conversation_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := public.tz_require_uid();
  v_id    uuid;
  v_kind  text;
  v_count integer := 0;
begin
  foreach v_id in array coalesce(p_conversation_ids, '{}'::uuid[]) loop
    select c.kind into v_kind from public.conversations c where c.id = v_id;

    update public.conversation_members m
       set cleared_at  = now(),
           hidden_at   = now(),
           archived_at = null,
           pinned_at   = null,
           left_at     = case when v_kind = 'group' then now() else m.left_at end
     where m.conversation_id = v_id
       and m.user_id = v_uid
       and m.left_at is null;

    if found then
      v_count := v_count + 1;
    end if;
  end loop;

  return v_count;
end;
$$;

revoke all on function public.chat_delete_many(uuid[]) from public, anon;
grant execute on function public.chat_delete_many(uuid[]) to authenticated;

create or replace function public.chat_delete(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.chat_delete_many(array[p_conversation_id]::uuid[]);
end;
$$;

revoke all on function public.chat_delete(uuid) from public, anon;
grant execute on function public.chat_delete(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- chat_list: is_archived alanı, gizli sohbet filtresi, cleared_at sonrası
-- okunmamış sayımı. 0399 gövdesi korunur.
-- ---------------------------------------------------------------------------
create or replace function public.chat_list()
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
    'items', coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'kind', c.kind,
            'title', case
              when c.kind = 'group' then c.title
              else coalesce(nullif(btrim(concat(peer.first_name, ' ', peer.last_name)), ''), peer.username)
            end,
            'avatar_path', case
              when c.kind = 'group' then c.avatar_path
              else peer.avatar_path
            end,
            'peer_id', peer.id,
            'peer_username', peer.username,
            'peer_verified', public.tz_show_verified_badge(peer.id),
            'peer_is_supporter', public.tz_show_supporter_badge(peer.id),
            'peer_is_founder', public.tz_show_founder_badge(peer.id),
            'last_message_at', c.last_message_at,
            'last_message_preview', c.last_message_preview,
            'last_message_sender_id', c.last_message_sender_id,
            'last_message_status', case
              when lm.id is null or lm.sender_id is distinct from v_uid then null
              when not exists (
                select 1
                from public.conversation_members om
                where om.conversation_id = c.id
                  and om.user_id <> v_uid
                  and om.left_at is null
                  and not exists (
                    select 1
                    from public.message_receipts r
                    where r.message_id = lm.id
                      and r.user_id = om.user_id
                  )
              ) then (
                case
                  when exists (
                    select 1
                    from public.conversation_members om
                    where om.conversation_id = c.id
                      and om.user_id <> v_uid
                      and om.left_at is null
                      and exists (
                        select 1
                        from public.message_receipts r
                        where r.message_id = lm.id
                          and r.user_id = om.user_id
                          and r.read_at is not null
                      )
                  ) then 'read'
                  else 'delivered'
                end
              )
              else 'sent'
            end,
            'is_muted', coalesce(cm.is_muted, false),
            'is_pinned', cm.pinned_at is not null,
            'is_archived', cm.archived_at is not null,
            'unread_count', (
              select count(*)::integer
              from public.messages m
              where m.conversation_id = c.id
                and m.created_at > greatest(
                      coalesce(cm.last_read_at, '1970-01-01'::timestamptz),
                      coalesce(cm.cleared_at, '1970-01-01'::timestamptz)
                    )
                and m.sender_id <> v_uid
                and m.deleted_at is null
            )
          )
          order by cm.pinned_at desc nulls last, c.last_message_at desc nulls last
        )
        from public.conversations c
          join public.conversation_members cm on cm.conversation_id = c.id and cm.user_id = v_uid and cm.left_at is null
          left join lateral (
            select p.*
            from public.conversation_members m
              join public.profiles p on p.id = m.user_id
            where m.conversation_id = c.id
              and m.user_id <> v_uid
              and m.left_at is null
            limit 1
          ) peer on c.kind = 'direct'
          left join lateral (
            select m.id, m.sender_id
            from public.messages m
            where m.conversation_id = c.id
              and m.deleted_at is null
            order by m.created_at desc
            limit 1
          ) lm on true
        where (
          -- Silinen sohbet listede durmaz; damgadan yeni bir mesaj gelirse
          -- (karşı taraf yazdıysa) sohbet kendiliğinden geri görünür.
          cm.hidden_at is null
          or c.last_message_at > cm.hidden_at
        )
        and (
          c.kind <> 'direct'
          or peer.id is null
          or not public.is_blocked(v_uid, peer.id)
        )
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.chat_list() from public, anon;
grant execute on function public.chat_list() to authenticated;

-- ---------------------------------------------------------------------------
-- chat_messages: cleared_at öncesi mesajlar bu kullanıcıya gösterilmez.
-- ---------------------------------------------------------------------------
create or replace function public.chat_messages(
  p_conversation_id uuid,
  p_before          timestamptz default null,
  p_limit           integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_limit  integer := least(greatest(coalesce(p_limit, 30), 1), 60);
  v_cutoff timestamptz;
begin
  perform public.tz_conversation_guard(p_conversation_id, v_uid);

  select m.cleared_at into v_cutoff
    from public.conversation_members m
   where m.conversation_id = p_conversation_id
     and m.user_id = v_uid;

  return jsonb_build_object(
    'items', coalesce(
      (
        select jsonb_agg(public.tz_message_json(x.id, v_uid) order by x.created_at asc)
        from (
          select m.id, m.created_at
          from public.messages m
          where m.conversation_id = p_conversation_id
            and m.created_at > coalesce(v_cutoff, '-infinity'::timestamptz)
            and (p_before is null or m.created_at < p_before)
          order by m.created_at desc
          limit v_limit
        ) x
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.chat_messages(uuid, timestamptz, integer) from public, anon;
grant execute on function public.chat_messages(uuid, timestamptz, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- chat_start_direct: silinmiş/ayrılınmış DM yeniden açıldığında üyelik
-- canlanır (eskiden left_at geri alınmıyor, kullanıcı sohbete dönemiyordu).
-- ---------------------------------------------------------------------------
create or replace function public.chat_start_direct(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := public.tz_require_uid();
  v_key    text;
  v_id     uuid;
  v_exists boolean := true;
begin
  if p_user_id is null or p_user_id = v_uid then
    raise exception 'invalid_target' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = p_user_id and p.account_status = 'active'
  ) then
    raise exception 'user_not_found' using errcode = '22023';
  end if;

  if public.is_blocked(v_uid, p_user_id) then
    raise exception 'blocked' using errcode = '42501';
  end if;

  if not public.safety_can_message(v_uid, p_user_id) then
    raise exception 'messaging_not_allowed' using errcode = '42501';
  end if;

  v_key := least(v_uid::text, p_user_id::text) || ':' || greatest(v_uid::text, p_user_id::text);

  select c.id into v_id from public.conversations c where c.direct_key = v_key;

  if v_id is null then
    insert into public.conversations (kind, created_by, direct_key)
    values ('direct', v_uid, v_key)
    returning id into v_id;

    insert into public.conversation_members (conversation_id, user_id, role)
    values (v_id, v_uid, 'member'), (v_id, p_user_id, 'member')
    on conflict do nothing;

    v_exists := false;
  else
    -- Gizlenen/silinen sohbet yeniden açılıyor: üyeliği ve görünürlüğü geri al.
    update public.conversation_members m
       set left_at = null, hidden_at = null, archived_at = null
     where m.conversation_id = v_id
       and m.user_id = v_uid
       and (m.left_at is not null or m.hidden_at is not null or m.archived_at is not null);
  end if;

  return jsonb_build_object('id', v_id, 'existing', v_exists);
end;
$$;

revoke all on function public.chat_start_direct(uuid) from public, anon;
grant execute on function public.chat_start_direct(uuid) to authenticated;
