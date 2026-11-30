-- chat_theme kolonu için update yetkisi: user_preferences tablosunda
-- kolon bazlı grant var (0003); yeni kolon açıkça eklenmeli.
grant update (chat_theme) on public.user_preferences to authenticated;
