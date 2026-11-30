-- 0264: Mağaza bağlantıları — App Store + Google Play
-- Footer'daki indir butonları website_settings.apps üzerinden beslenir.

update public.website_settings
   set value = jsonb_build_object(
         'ios_url', 'https://apps.apple.com/tr/app/trabzone/id6825082780?l=tr',
         'android_url', 'https://play.google.com/store/apps/details?id=com.litxtech.trabzone',
         'status', 'live',
         'note', 'App Store ve Google Play yayında.'
       ),
       updated_at = now()
 where key = 'apps';
