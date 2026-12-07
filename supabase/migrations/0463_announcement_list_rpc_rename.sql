-- =====================================================================
-- 0463 — Duyuru listesi RPC adlandırma düzeltmesi
--
-- 0462'de eklenen `admin_announcements_list(p_status, p_type, p_search,
-- p_limit, p_offset)` (tamamı DEFAULT'lu) eski `admin_announcements_list()`
-- ile aynı adı paylaşıyor. PostgREST argüman adlarıyla çözümleme yaptığı
-- için argümansız çağrılar (eski /admin/content sayfası) PGRST203
-- "Could not choose the best candidate function" hatasıyla iki
-- fonksiyon arasında kalıyordu.
--
-- Çözüm: yeni (zengin içerikli) liste RPC'sini yeniden adlandırmak.
-- `alter function ... rename` gövdeyi, SECURITY DEFINER niteliğini ve
-- grant'leri korur; eski `()` imzası /admin/content için olduğu gibi
-- kalır. İstemci tarafı `fetchRichAnnouncements` yeni adı çağırır.
-- =====================================================================
begin;

alter function public.admin_announcements_list(text, text, text, integer, integer)
  rename to admin_rich_announcements_list;

commit;
