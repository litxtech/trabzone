-- Sohbet kişiselleştirme temaları: kullanıcı başına JSONB tercih.
-- { "default": ChatTheme|null, "overrides": { "<conversation_id>": ChatTheme } }
alter table public.user_preferences
  add column if not exists chat_theme jsonb;

comment on column public.user_preferences.chat_theme is
  'Kullanıcıya özel sohbet görünüm temaları (renkler, degrade, fotoğraf arka planı). Hesapla senkronize; karşı tarafı etkilemez.';
