import { usePublicSettings } from '@/features/flags/hooks/use-feature-flags';

export const COMMUNITY_DEFAULT_NAME = 'Topluluk Masası';

/**
 * Topluluk Masası'nın görünen adı. Yönetici paneli → Uygulama Ayarları →
 * `community.name` ile değişir; tanımsız/boşsa varsayılan ada düşer.
 */
export function useCommunityName(): string {
  const { data } = usePublicSettings();
  const raw = data?.['community.name'];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && trimmed.length <= 40) {
      return trimmed;
    }
  }
  return COMMUNITY_DEFAULT_NAME;
}

/**
 * Türkçe yönelme hâli (-a/-e, ünlü uyumu + kaynaştırma).
 * "Topluluk Masası'na", "Mahalle'ye", "Bulvar'a" gibi doğru eki üretir.
 * Adın sahiplik ekiyle bitmesi ("…sı/si/su/sü") durumunda -na/-ne kullanılır.
 */
export function communityNameDative(name: string): string {
  const lastVowel = [...name.toLocaleLowerCase('tr-TR')].reverse().find((ch) =>
    'aeıioöuü'.includes(ch),
  );
  const back = lastVowel !== undefined && 'aıou'.includes(lastVowel);
  if (/s[ıiuü]$/i.test(name)) {
    return `${name}’${back ? 'na' : 'ne'}`;
  }
  const endsVowel = /[aeıioöuüAEIİOÖUÜ]$/u.test(name);
  return `${name}’${endsVowel ? 'y' : ''}${back ? 'a' : 'e'}`;
}
