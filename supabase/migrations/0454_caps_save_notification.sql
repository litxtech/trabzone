-- 0454 Caps kaydetme bildirimi
--
-- Bir kullanıcı başkasının caps'ini kaydettiğinde (caps_saves'a ilk kez
-- eklediğinde) sahibine `caps_saved` bildirimi gider. Hem tekli kaydetme
-- (caps_save_toggle) hem koleksiyona ekleme (caps_collection_add) aynı
-- kaydetme tablosuna yazar; bildirim yalnızca satır gerçekten ilk kez
-- oluştuğunda gider — koleksiyonlar arası taşımada veya tekrarlı
-- kaydetmede spam oluşmaz. Kayıt geri alındığında bildirim silinmez
-- (diğer etkileşim bildirimleriyle aynı davranış).

create or replace function public.caps_save_toggle(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_saved boolean;
  v_author uuid;
begin
  select author_id into v_author
    from public.caps_posts
   where id = p_id and status = 'active';
  if v_author is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  if exists (select 1 from public.caps_saves where post_id = p_id and user_id = v_uid) then
    delete from public.caps_saves where post_id = p_id and user_id = v_uid;
    v_saved := false;
  else
    insert into public.caps_saves (post_id, user_id) values (p_id, v_uid)
    on conflict (post_id, user_id) do nothing;
    v_saved := true;
  end if;

  update public.caps_posts
     set save_count = (select count(*) from public.caps_saves where post_id = p_id)
   where id = p_id;

  if v_saved and v_author <> v_uid then
    perform public.tz_notify(
      v_author, v_uid, 'caps_saved', 'Caps’ini kaydetti',
      'Bir kullanıcı caps’ini Caps’lerine ekledi.',
      'caps', p_id::text, '/caps/' || p_id::text
    );
  end if;

  return jsonb_build_object('saved', v_saved);
end;
$$;

revoke all on function public.caps_save_toggle(uuid) from public, anon, authenticated;
grant execute on function public.caps_save_toggle(uuid) to authenticated;

create or replace function public.caps_collection_add(p_collection uuid, p_post uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_author uuid;
  v_saved_post uuid;
begin
  if not exists (
    select 1 from public.caps_collections where id = p_collection and user_id = v_uid
  ) then
    raise exception 'collection_not_found' using errcode = 'P0002';
  end if;
  select author_id into v_author
    from public.caps_posts
   where id = p_post and status = 'active';
  if v_author is null then
    raise exception 'caps_not_found' using errcode = 'P0002';
  end if;

  insert into public.caps_collection_items (collection_id, post_id)
  values (p_collection, p_post)
  on conflict (collection_id, post_id) do nothing;

  -- Koleksiyona eklemek aynı zamanda kaydetmek demektir; bildirim yalnızca
  -- kayıt satırı ilk kez oluşuyorsa gider (zaten kayıtlıysa spam olmaz).
  insert into public.caps_saves (post_id, user_id) values (p_post, v_uid)
  on conflict (post_id, user_id) do nothing
  returning post_id into v_saved_post;

  update public.caps_posts
     set save_count = (select count(*) from public.caps_saves where post_id = p_post)
   where id = p_post;

  if v_saved_post is not null and v_author <> v_uid then
    perform public.tz_notify(
      v_author, v_uid, 'caps_saved', 'Caps’ini kaydetti',
      'Bir kullanıcı caps’ini Caps’lerine ekledi.',
      'caps', p_post::text, '/caps/' || p_post::text
    );
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.caps_collection_add(uuid, uuid) from public, anon, authenticated;
grant execute on function public.caps_collection_add(uuid, uuid) to authenticated;
