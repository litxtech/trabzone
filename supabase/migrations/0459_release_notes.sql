-- release-notes edge function'ı için yetki kontrolü.
-- deepseek-blog'daki admin_blog_ai_check deseninin aynısı: fonksiyon
-- kullanıcının JWT'siyle bu RPC'yi çağırır; içerik üretimi settings.manage
-- izni gerektirir (kaydetme zaten admin_settings_set üzerinden aynı izni
-- arıyor, ayrıca blog.ai_* ayarlarını okumuyoruz).

create or replace function public.admin_release_notes_check()
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.tz_admin_require('settings.manage', false);
  return true;
end;
$$;

grant execute on function public.admin_release_notes_check() to authenticated;
