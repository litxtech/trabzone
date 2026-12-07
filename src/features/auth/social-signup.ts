import type { QueryClient } from '@tanstack/react-query';
import { Platform } from 'react-native';

import type { SignUpDestination, SignUpPrefetch } from '@/features/auth/signup-completion';
import { recordRegistrationConsents } from '@/features/legal/registration-consent';
import { profileQueryKeys } from '@/features/profile/hooks/use-my-profile';
import { completeRegistration, fetchMyProfile } from '@/features/profile/services/profile-service';
import { getSignUpMetadata } from '@/services/supabase/auth';

/** Sunucudaki `is_username_available` ile aynı ayrılmış adlar. */
const RESERVED_USERNAMES = new Set([
  'admin',
  'trabzone',
  'support',
  'help',
  'marketplace',
  'official',
  'moderator',
  'root',
  'system',
]);

function foldAscii(value: string): string {
  return value
    .replace(/ğ/g, 'g')
    .replace(/Ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/Ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/Ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/Ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/Ç/g, 'c');
}

function sanitizeUsername(value: string): string | null {
  const slug = foldAscii(value)
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '')
    .replace(/^[._]+/, '')
    .replace(/[._]+$/, '');
  return /^[a-z0-9_.]{3,24}$/.test(slug) ? slug : null;
}

/**
 * Sosyal (Google/Apple) hesapla gelen kullanıcı adı önerisi.
 *
 * Sağlayıcı `username` göndermez; ad-soyaddan ya da e-postanın yerel
 * kısmından üretilir. Apple gizli e-postasında yerel kısım rastgele olduğu
 * için (`suggestedUsername` boş) isimden türetilir.
 */
function usernameBase(metadata: {
  username: string | null;
  suggestedUsername: string | null;
  firstName: string | null;
  lastName: string | null;
}): string | null {
  const fromName = [metadata.firstName, metadata.lastName].filter(Boolean).join('');
  const options = [
    metadata.username,
    metadata.suggestedUsername,
    fromName || null,
  ];
  for (const option of options) {
    const slug = option ? sanitizeUsername(option) : null;
    if (slug && !RESERVED_USERNAMES.has(slug)) {
      return slug;
    }
  }
  return null;
}

/**
 * Aday kullanıcı adları: önce taban, sonra kısa sayısal ekler. Kayıt biçimi
 * 24 karakterle sınırlı olduğu için taban kısaltılır.
 */
function candidates(base: string): string[] {
  const trimmed = base.slice(0, 20).replace(/[._]+$/, '') || base;
  const seed = 1000 + (Date.now() % 8000);
  const out = [trimmed];
  for (let index = 0; index < 4; index += 1) {
    const suffix = String(seed + index);
    out.push(`${trimmed.slice(0, 24 - suffix.length)}${suffix}`);
  }
  return out;
}

/**
 * Sosyal giriş sonrası yönlendirme.
 *
 * Profil tamamlama ekranı kaldırıldı: sağlayıcıdan gelen ya da profildeki
 * mevcut bilgilerle kayıt sunucuda tamamlanır ve kullanıcı doğrudan akışa
 * girer. Eksik isteğe bağlı alanlar (doğum, cinsiyet, şehir, şifre) sonradan
 * profil ayarlarından doldurulur. Kayıt onayları (`oauth_register`) ilk
 * tamamlamada yazılır.
 */
export async function finishSocialSignUp(input: {
  prefetch?: SignUpPrefetch;
  queryClient?: QueryClient;
  /** Kayıt onaylarını yazma; e-posta akışı onayı kayıt formunda zaten alır. */
  recordConsents?: boolean;
}): Promise<SignUpDestination> {
  const profileResult = input.prefetch?.profile ?? (await fetchMyProfile());
  const profile = profileResult.ok ? profileResult.data : null;
  const recordConsents = input.recordConsents ?? true;

  if (profile?.onboarding_completed) {
    const pendingResult = input.prefetch?.pending;
    if (pendingResult?.ok && pendingResult.data.length > 0) {
      return '/legal/consent';
    }
    return '/feed';
  }

  const metadata = await getSignUpMetadata();

  // İsimler: sağlayıcı → profildeki gerçek değer → yer tutucu.
  const profileFirst =
    profile?.first_name && profile.first_name !== 'Trabzone' ? profile.first_name : null;
  const profileLast =
    profile?.last_name && profile.last_name !== 'Üyesi' ? profile.last_name : null;
  const firstName = metadata.firstName ?? profileFirst ?? 'Trabzone';
  const lastName = metadata.lastName ?? profileLast ?? 'Üyesi';

  // Gerçek bir kullanıcı adı varsa korunur. Yer tutucu (`u_`) ad varsa
  // sağlayıcı bilgisinden adaylar denenir; son çare mevcut adla tamamlanır
  // (onboarding_completed'in false kalması akış görünürlüğünü bozardı).
  const hasRealUsername = Boolean(profile?.username) && !profile?.username?.startsWith('u_');
  const base = usernameBase(metadata);
  const tries = hasRealUsername
    ? [profile!.username]
    : [...(base ? candidates(base) : []), profile?.username ?? ''].filter(Boolean);

  for (const candidate of tries) {
    const completed = await completeRegistration({
      username: candidate,
      firstName,
      lastName,
    });
    if (completed.ok) {
      if (recordConsents) {
        // Kayıt ekranındaki onayla aynı kapsam: yayındaki tüm belgeler için
        // tek seferde kabul yazılır. Hata olursa sözleşme kapısı devreye girer.
        await recordRegistrationConsents({
          source: 'oauth_register',
          userAgent:
            Platform.OS === 'web' && typeof navigator !== 'undefined'
              ? navigator.userAgent
              : null,
        }).catch(() => undefined);
      }
      await input.queryClient?.invalidateQueries({ queryKey: profileQueryKeys.me });
      return '/feed';
    }
    // Ad alınmışsa sıradaki aday denenir; gerçek ad için tek deneme yeterli.
    if (hasRealUsername || !/alınmış/i.test(completed.error.message)) {
      break;
    }
  }

  // Kayıt yine de tamamlanamadıysa kullanıcı bloklanmaz: akışa girer,
  // kullanıcı adını ve eksik alanları profil ayarlarından doldurur.
  return '/feed';
}
