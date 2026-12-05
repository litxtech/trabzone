-- ---------------------------------------------------------------------------
-- 0404 — comment_list: eski overload'u düşür
--
-- 0386'da p_sort 3. parametreye taşındı (text, uuid, text, int, int) ama eski
-- imza (text, uuid, int, int, text) düşürülmedi. İki overload'un argüman adları
-- aynı olduğu için PostgREST rpc('comment_list', {p_content_type, p_content_id,
-- p_limit, p_offset, p_sort}) çağrısında "could not choose the best candidate"
-- (PGRST203) dönüyor → uygulamada "Yorumlar yüklenemedi" hatası.
--
-- Düşürülen: eski (p_content_type, p_content_id, p_limit, p_offset, p_sort)
-- Kalan:     yeni (p_content_type, p_content_id, p_sort, p_limit, p_offset)
-- ---------------------------------------------------------------------------

drop function if exists public.comment_list(text, uuid, integer, integer, text);
