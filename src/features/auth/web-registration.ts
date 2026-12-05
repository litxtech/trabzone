import { Platform } from 'react-native';

import { recordRegistrationConsents } from '@/features/legal/registration-consent';
import { setConsent } from '@/features/legal/services/legal-service';
import { setBirthDate } from '@/features/safety/services/safety-service';
import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

/**
 * Kayıt formunda toplanan sözleşme, yaş ve isteğe bağlı rıza beyanlarını
 * oturum oluştuktan sonra sunucuya yazar.
 *
 * Kayıt ekranındaki tek onay kutusu yayındaki TÜM sözleşme ve politikaları
 * kapsar. Bu nedenle onay verildiğinde her belge için ayrı `accepted` kaydı
 * oluşturulur; kullanıcı giriş yaptığında veya sonraki ekranlarda sözleşme
 * onayı yeniden sorulmaz.
 *
 * E-posta doğrulaması açıksa kayıt anında oturum olmaz; bu nedenle beyanlar
 * kullanıcı metadata'sında taşınır ve doğrulama sonrası bu fonksiyon çalışır.
 * Aynı işlem tekrar çağrılsa bile kayıtlar idempotenttir.
 */
export async function applyWebRegistrationMetadata(): Promise<Result<null>> {
  // Oturum yerelden okunur: `/auth/v1/user` isteği doğrulama sonrası
  // yönlendirmeyi bir gidiş-dönüş kadar geciktiriyordu.
  let user = (await supabase.auth.getSession()).data.session?.user ?? null;
  if (!user) {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return fail(appError('unknown', error?.message));
    }
    user = data.user;
  }
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const userAgent =
    Platform.OS === 'web' && typeof navigator !== 'undefined' ? navigator.userAgent : null;
  const source = Platform.OS === 'web' ? 'web_register' : 'mobile_register';
  // İsteğe bağlı rızaların kaynak listesi `consent_set` ile sınırlı:
  // mobil kayıt 'mobile_settings', web kayıt 'web_register' olarak yazılır.
  const consentSource = Platform.OS === 'web' ? 'web_register' : 'mobile_settings';

  const birthDate = typeof meta.birth_date === 'string' ? meta.birth_date : null;

  // Bağımsız yazımlar paralel gider: doğum tarihi, sözleşme kabul kayıtları
  // ve isteğe bağlı rızalar birbirini beklemeden sunucuya yazılır.
  const tasks: Promise<Result<unknown> | null>[] = [
    birthDate ? setBirthDate(birthDate) : Promise.resolve(null),
    // Kayıt ekranında "tüm politikaları kabul ediyorum" işaretlendiyse bütün
    // yayındaki belgeler için kabul kaydı yazılır. Eski istemcilerden gelen
    // `accepted_guidelines` bayrağı da aynı kapsamı tetikler.
    meta.accepted_terms === true || meta.accepted_guidelines === true
      ? recordRegistrationConsents({ source, userAgent })
      : Promise.resolve(null),
  ];
  if (meta.marketing_opt_in === true) {
    tasks.push(setConsent({ purpose: 'marketing_email', granted: true, source: consentSource }));
  }
  if (meta.analytics_opt_in === true) {
    tasks.push(setConsent({ purpose: 'product_analytics', granted: true, source: consentSource }));
  }

  const [birthResult, consentResult] = await Promise.all(tasks);
  if (birthResult && !birthResult.ok) {
    return fail(birthResult.error);
  }
  if (consentResult && !consentResult.ok) {
    return fail(consentResult.error);
  }

  return ok(null);
}
