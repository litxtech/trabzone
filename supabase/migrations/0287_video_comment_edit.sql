-- Video yorumu düzenleme: video_comments.is_edited sütunu zaten vardı ama
-- güncelleme RPC'si eksikti. Yetki video_delete_comment ile aynı:
-- yorum sahibi, video sahibi veya admin.

create or replace function public.video_edit_comment(
  p_comment_id uuid,
  p_body       text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := public.tz_require_uid();
  v_row public.video_comments;
begin
  if p_body is null or btrim(p_body) = '' then
    raise exception 'body_required' using errcode = '22023';
  end if;

  update public.video_comments c
     set body = left(btrim(p_body), 2000),
         is_edited = true,
         updated_at = now()
   where c.id = p_comment_id
     and c.deleted_at is null
     and (c.author_id = v_uid
          or public.is_admin()
          or exists (select 1 from public.videos v
                     where v.id = c.video_id and v.author_id = v_uid))
  returning * into v_row;

  if not found then
    raise exception 'comment_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'video_id', v_row.video_id,
    'author_id', v_row.author_id,
    'parent_id', v_row.parent_id,
    'body', v_row.body,
    'is_edited', v_row.is_edited,
    'updated_at', v_row.updated_at
  );
end;
$$;

revoke all on function public.video_edit_comment(uuid, text) from public, anon;
grant execute on function public.video_edit_comment(uuid, text) to authenticated;
