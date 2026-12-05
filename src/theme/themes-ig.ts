import { Platform, type TextStyle } from 'react-native';

import { brandGradients } from './colors';
import { durations, easings, springs } from './animations';
import { darkShadows, lightShadows } from './shadows';
import { layout, minTouchSize, radius, spacing } from './spacing';
import { fontFamilies } from './typography';
import type { Theme, ThemeColors } from './themes';

/**
 * Instagram tarzı tema sürümü (v2).
 *
 * `themes.ts`'teki klasik tema yerinde durur; bu dosya yalnızca renk ve
 * tipografi token'larını yeniden tanımlar — ekran yerleşimi, bileşen
 * yapısı ve navigasyon aynı kalır. `active-theme.ts` hangi setin
 * kullanıldığını seçer.
 */

// -----------------------------------------------------------------------------
// Renkler — Instagram referansı
// -----------------------------------------------------------------------------

const igDarkColors: ThemeColors = {
  background: '#000000',
  backgroundAlt: '#0D0D0D',
  surface: '#121212',
  surfaceElevated: '#1C1C1C',
  surfaceMuted: '#1A1A1A',
  surfaceInverse: '#FFFFFF',
  inputBackground: '#262626',
  border: '#262626',
  borderStrong: '#3A3A3A',
  divider: '#262626',
  text: '#FFFFFF',
  textSecondary: '#A8A8A8',
  textTertiary: '#737373',
  textInverse: '#000000',
  // Marka mavisi mevcut Trabzone mavisi olarak korunur.
  primary: '#4169F5',
  primaryDeep: '#6284FF',
  primarySoft: 'rgba(65, 105, 245, 0.16)',
  accent: '#8057F4',
  accentSoft: '#2B2350',
  accentBright: '#A78BFA',
  success: '#3DD68C',
  successSoft: '#0F2A1C',
  warning: '#FBBF24',
  warningSoft: '#2A2110',
  danger: '#FF6B70',
  dangerSoft: '#2C1418',
  info: '#38BDF8',
  onPrimary: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.72)',
  skeleton: '#1A1A1A',
  skeletonHighlight: '#262626',
  tabBar: 'rgba(0, 0, 0, 0.88)',
  tabBarBorder: '#262626',
  glass: 'rgba(18, 18, 18, 0.82)',
  glassBorder: 'rgba(255, 255, 255, 0.12)',
  glassHighlight: 'rgba(255, 255, 255, 0.08)',
  shadow: '#000000',
};

const igLightColors: ThemeColors = {
  background: '#FFFFFF',
  backgroundAlt: '#FAFAFA',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  surfaceMuted: '#F5F5F5',
  surfaceInverse: '#000000',
  inputBackground: '#EFEFEF',
  border: '#DBDBDB',
  borderStrong: '#C7C7C7',
  divider: '#DBDBDB',
  text: '#000000',
  textSecondary: '#737373',
  textTertiary: '#8E8E8E',
  textInverse: '#FFFFFF',
  // Marka mavisi mevcut haliyle korunur.
  primary: '#4169F5',
  primaryDeep: '#2F55D4',
  primarySoft: '#E8EEFF',
  accent: '#8057F4',
  accentSoft: '#F1EBFF',
  accentBright: '#7C4DFF',
  success: '#16A34A',
  successSoft: '#E7F7EE',
  warning: '#F59E0B',
  warningSoft: '#FEF3E2',
  danger: '#E5484D',
  dangerSoft: '#FDECEE',
  info: '#0EA5E9',
  onPrimary: '#FFFFFF',
  overlay: 'rgba(0, 0, 0, 0.5)',
  skeleton: '#EFEFEF',
  skeletonHighlight: '#F5F5F5',
  tabBar: 'rgba(255, 255, 255, 0.95)',
  tabBarBorder: '#DBDBDB',
  glass: 'rgba(255, 255, 255, 0.82)',
  glassBorder: 'rgba(0, 0, 0, 0.08)',
  glassHighlight: 'rgba(255, 255, 255, 0.9)',
  shadow: '#000000',
};

// -----------------------------------------------------------------------------
// Tipografi — Instagram benzeri sade hiyerarşi
//
// Aynı varyant anahtarları korunur; yalnızca aile/ağırlık/boyut ayarlanır.
// Gösterişli display fontu (Sora) ve aşırı kalın varyantlar sade Manrope
// ağırlıklarına çekilir.
// -----------------------------------------------------------------------------

type TypeToken = Pick<TextStyle, 'fontFamily' | 'fontSize' | 'lineHeight' | 'letterSpacing'>;

const igRegular = fontFamilies.regular;
const igMedium = fontFamilies.medium;
const igSemibold = fontFamilies.semibold;
const igBold = fontFamilies.bold;

export const igTypography = {
  displayXl: {
    fontFamily: igBold,
    fontSize: 32,
    lineHeight: 38,
    letterSpacing: -0.5,
  },
  display: {
    fontFamily: igBold,
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.3,
  },
  h1: {
    fontFamily: igSemibold,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.2,
  },
  h2: {
    fontFamily: igSemibold,
    fontSize: 20,
    lineHeight: 26,
    letterSpacing: -0.1,
  },
  h3: {
    fontFamily: igBold,
    fontSize: 17,
    lineHeight: 23,
    letterSpacing: -0.1,
  },
  title: {
    fontFamily: igSemibold,
    fontSize: 16,
    lineHeight: 22,
    letterSpacing: 0,
  },
  body: {
    fontFamily: igRegular,
    fontSize: 15,
    lineHeight: 22,
    letterSpacing: 0,
  },
  bodyStrong: {
    fontFamily: igSemibold,
    fontSize: 15,
    lineHeight: 22,
    letterSpacing: 0,
  },
  label: {
    fontFamily: igSemibold,
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0,
  },
  caption: {
    fontFamily: igMedium,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0,
  },
  button: {
    fontFamily: igBold,
    fontSize: 15,
    lineHeight: 20,
    letterSpacing: Platform.select({ ios: 0.1, default: 0.2 }),
  },
  overline: {
    fontFamily: igBold,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 1,
  },
} satisfies Record<string, TypeToken>;

// -----------------------------------------------------------------------------
// Tema nesneleri
// -----------------------------------------------------------------------------

const igShared = {
  gradients: brandGradients,
  typography: igTypography,
  spacing,
  radius,
  layout,
  minTouchSize,
  animations: { durations, easings, springs },
};

export const igLightTheme: Theme = {
  ...igShared,
  scheme: 'light',
  colors: igLightColors,
  shadows: lightShadows,
};

export const igDarkTheme: Theme = {
  ...igShared,
  scheme: 'dark',
  colors: igDarkColors,
  shadows: darkShadows,
};

export const igThemes: Record<'light' | 'dark', Theme> = {
  light: igLightTheme,
  dark: igDarkTheme,
};
