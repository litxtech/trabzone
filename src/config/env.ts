/**
 * Expo inlines `process.env.EXPO_PUBLIC_*` at build time, so every variable is
 * read through a static property access (never a dynamic key).
 *
 * Doğrulama elle yapılır: `env` neredeyse her modül tarafından içe aktarıldığı
 * için şema kütüphanesi (zod) tüm uygulamanın ortak paketine giriyordu.
 */
const rawEnv = {
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  EXPO_PUBLIC_APP_URL: process.env.EXPO_PUBLIC_APP_URL,
  EXPO_PUBLIC_LIVEKIT_URL: process.env.EXPO_PUBLIC_LIVEKIT_URL,
  EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN: process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN,
  EXPO_PUBLIC_ENABLE_SOCIAL_AUTH: process.env.EXPO_PUBLIC_ENABLE_SOCIAL_AUTH,
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  EXPO_PUBLIC_GOOGLE_NATIVE_LOGIN: process.env.EXPO_PUBLIC_GOOGLE_NATIVE_LOGIN,
  EXPO_PUBLIC_APPLE_NATIVE_LOGIN: process.env.EXPO_PUBLIC_APPLE_NATIVE_LOGIN,
  EXPO_PUBLIC_R2_PUBLIC_URL: process.env.EXPO_PUBLIC_R2_PUBLIC_URL,
  EXPO_PUBLIC_PLACE_SEARCH_URL: process.env.EXPO_PUBLIC_PLACE_SEARCH_URL,
};

const issues: string[] = [];

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
};

const optionalString = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

/** `true` dışında her değer false sayılır. */
const booleanFlag = (value: string | undefined) => value === 'true';

/**
 * Üç durumlu bayrak: **tanımsız** ile **false** farklıdır.
 *
 * Tanımsız bırakıldığında platform varsayılanı uygulanır (Google native giriş
 * Android'de varsayılan olarak açıktır); `false` açıkça kapatır.
 */
const optionalBooleanFlag = (value: string | undefined) => {
  const trimmed = value?.trim().toLowerCase();
  if (!trimmed) {
    return undefined;
  }
  return trimmed === 'true';
};

/** Boş bırakılan istemci kimlikleri "tanımsız" sayılır; buton gizlenir. */
const optionalClientId = optionalString;

const requiredUrl = (key: keyof typeof rawEnv, message: string) => {
  const value = rawEnv[key];
  if (!value || !isHttpUrl(value)) {
    issues.push(`- ${key}: ${message}`);
    return '';
  }
  return value;
};

const optionalUrl = (key: keyof typeof rawEnv) => {
  const value = optionalString(rawEnv[key]);
  if (value === undefined) {
    return undefined;
  }
  if (!isHttpUrl(value)) {
    issues.push(`- ${key}: Geçerli bir URL olmalı`);
    return undefined;
  }
  return value;
};

const supabaseUrl = requiredUrl(
  'EXPO_PUBLIC_SUPABASE_URL',
  'EXPO_PUBLIC_SUPABASE_URL geçerli bir URL olmalı',
);

const supabasePublishableKey = rawEnv.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
if (supabasePublishableKey.length < 20) {
  issues.push('- EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: eksik veya geçersiz');
}

const appUrl = (() => {
  const value = rawEnv.EXPO_PUBLIC_APP_URL;
  if (value === undefined || value === '') {
    return 'https://www.trabzoneapp.com';
  }
  return isHttpUrl(value) ? value : (issues.push('- EXPO_PUBLIC_APP_URL: Geçerli bir URL olmalı'), value);
})();

if (issues.length > 0) {
  throw new Error(`Ortam değişkenleri eksik veya hatalı:\n${issues.join('\n')}`);
}

const placeSearchUrl =
  optionalUrl('EXPO_PUBLIC_PLACE_SEARCH_URL') ??
  `${appUrl.replace(/\/+$/, '')}/api/place-search`;

export const env = {
  supabaseUrl,
  supabasePublishableKey,
  appUrl,
  livekitUrl: rawEnv.EXPO_PUBLIC_LIVEKIT_URL ?? null,
  mapboxToken: rawEnv.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? null,
  enableSocialAuth: booleanFlag(rawEnv.EXPO_PUBLIC_ENABLE_SOCIAL_AUTH),
  /** Google native giriş istemci kimlikleri (yalnızca native akış için). */
  googleWebClientId: optionalClientId(rawEnv.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID) ?? null,
  googleIosClientId: optionalClientId(rawEnv.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID) ?? null,
  /** Native Google hesap seçicisi (Android'de varsayılan: açık). */
  enableNativeGoogleLogin: optionalBooleanFlag(rawEnv.EXPO_PUBLIC_GOOGLE_NATIVE_LOGIN),
  /**
   * iOS'ta native Apple girişi (varsayılan: kapalı). Kapalıyken Apple girişi
   * tarayıcı (PKCE) akışıyla yapılır ve derleme `Sign in with Apple` yetkisi
   * gerektirmez.
   */
  enableNativeAppleLogin: booleanFlag(rawEnv.EXPO_PUBLIC_APPLE_NATIVE_LOGIN),
  /**
   * R2 public taban adresi. Tanımlıysa bütün medya R2'ye yüklenir ve herkese
   * açık kovalar bu adresten sunulur; gizli sohbet medyası private bucket'ta
   * kalır ve imzalı GET ile okunur.
   */
  r2PublicUrl: optionalUrl('EXPO_PUBLIC_R2_PUBLIC_URL') ?? null,
  /** Harici (Google/Apple) işletme araması uç noktası. */
  placeSearchUrl,
  /** Fotoğrafı olmayan işletmeler için Google fotoğrafı uç noktası (arama ucunun kardeşi). */
  placePhotoUrl: /\/place-search\/?$/.test(placeSearchUrl)
    ? placeSearchUrl.replace(/\/place-search\/?$/, '/place-photo')
    : `${appUrl.replace(/\/+$/, '')}/api/place-photo`,
  /** Metin sorgusuz çevre işletme keşfi uç noktası (check-in). */
  placeNearbyUrl: /\/place-search\/?$/.test(placeSearchUrl)
    ? placeSearchUrl.replace(/\/place-search\/?$/, '/place-nearby')
    : `${appUrl.replace(/\/+$/, '')}/api/place-nearby`,
  isDev: __DEV__,
} as const;
