import { usePublicSettings } from '@/features/flags/hooks/use-feature-flags';

export const KONSEY_DEFAULT_NAME = 'Konsey';

/**
 * Konsey alanının görünen adı. Yönetici paneli → Uygulama Ayarları →
 * `konsey.name` ile değişir; tanımsız/boşsa varsayılan ada düşer.
 */
export function useKonseyName(): string {
  const { data } = usePublicSettings();
  const raw = data?.['konsey.name'];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && trimmed.length <= 40) {
      return trimmed;
    }
  }
  return KONSEY_DEFAULT_NAME;
}

/** Başlık kısaltması: Türkçe büyük harf dönüşümüyle. */
export function useKonseyNameUpper(): string {
  return useKonseyName().toLocaleUpperCase('tr-TR');
}
