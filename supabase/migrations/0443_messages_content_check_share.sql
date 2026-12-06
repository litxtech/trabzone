-- messages_content_check: caps paylaşımı body/media_path olmadan düşer;
-- içerik media_meta.share içinde yaşar. Kısıt share taşıyıcısını da sayar.
alter table public.messages drop constraint messages_content_check;
alter table public.messages add constraint messages_content_check
  check (
    kind = 'system'
    or body is not null
    or media_path is not null
    or deleted_at is not null
    or media_meta -> 'share' is not null
  );
