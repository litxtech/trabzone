import { themes } from './themes';
import { igThemes } from './themes-ig';
import type { ColorScheme, Theme } from './themes';

/**
 * Aktif tema seti seçici.
 *
 * 'ig' → Instagram tarzı v2 tema (siyah zemin, beyaz/gri metin, sade
 * tipografi). 'classic' → `themes.ts`'teki mevcut tema.
 *
 * Yeni tema tüm uygulamada doğrulanıp onaylandıktan sonra bu sabit
 * 'ig' olarak kalır ve klasik tema dosyaları temizlenebilir.
 */
export const ACTIVE_THEME_SET: 'classic' | 'ig' = 'ig';

export const activeThemes: Record<ColorScheme, Theme> =
  ACTIVE_THEME_SET === 'ig' ? igThemes : themes;
