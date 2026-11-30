-- 0258: Multi-city haber — eski fonksiyon imzalarının temizlenmesi.
--
-- 0254/0255'te yeni parametreli sürümler oluşturulurken eski imzalar
-- (ai_news_public_list 3-arg, ai_news_run_begin 1-arg, ai_news_tick 0-arg,
-- admin_ai_news_run_now 0-arg) geride kalmıştı; PostgREST overload
-- çözümlemesi belirsizliği (PGRST203) ve pg_cron çağrılarının yanlış
-- sürüme gitmesi riski vardı. Varsayılan parametreli yeni sürümler
-- eski çağrı biçimleriyle geriye dönük uyumludur.

begin;

drop function if exists public.ai_news_public_list(integer, integer, text);
drop function if exists public.ai_news_run_begin(text);
drop function if exists public.ai_news_tick();
drop function if exists public.admin_ai_news_run_now();

notify pgrst, 'reload schema';

commit;
