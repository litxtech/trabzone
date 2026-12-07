import type { AuthError, Session } from '@supabase/supabase-js';
import { Platform } from 'react-native';

import { env } from '@/config/env';
import { isApplePrivateRelayEmail, usernameFromEmail } from '@/features/auth/account-email';
import { openInAppOAuth } from '@/features/in-app-browser/oauth-store';
import { appError, mapAuthError, type AppError } from '@/services/errors';
import { fail, ok, type Result } from '@/utils/result';

import { supabase } from './client';
import { linkAppleIdentity } from './apple-identity';

const normalizeEmail = (email: string) => email.trim().toLowerCase();

const toFailure = (error: AuthError): Result<never> => fail(mapAuthError(error));

/**
 * Kullanıcı adı + şifre girişinin ilk adımı. Sunucu kullanıcı adını
 * e-postaya çözer; e-posta yalnızca şifre doğrulandıktan sonra döner.
 * Yanlış kullanıcı adı/şifre aynı 'invalid_credentials' hatasını verir.
 */
export async function resolveLoginEmail(
  identifier: string,
  password: string,
): Promise<Result<string>> {
  const { data, error } = await supabase.rpc('resolve_login_identifier', {
    p_identifier: identifier.trim(),
    p_password: password,
  });

  if (error) {
    const message = error.message ?? '';
    if (message.includes('invalid_credentials') || message.includes('password_required')) {
      return fail(appError('invalid_credentials', 'Kullanıcı adı veya şifre hatalı.'));
    }
    return fail(appError('network', 'Bağlantı kurulamadı. Tekrar dene.'));
  }
  if (typeof data !== 'string' || data.length === 0) {
    return fail(appError('invalid_credentials', 'Kullanıcı adı veya şifre hatalı.'));
  }
  return ok(data);
}

export async function signInWithPassword(
  email: string,
  password: string,
): Promise<Result<Session>> {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: normalizeEmail(email),
    password,
  });

  if (error) {
    return toFailure(error);
  }
  if (!data.session) {
    return fail(appError('email_not_confirmed'));
  }
  return ok(data.session);
}

export type SignUpPayload = {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  username: string;
  /** Kayıt formunda toplanan beyanlar; doğrulama sonrası uygulanır. */
  birthDate?: string | null;
  /**
   * Kayıt ekranındaki tek onay kutusu. `true` ise yayındaki tüm sözleşme ve
   * politikalar kabul edilmiş sayılır ve her belge için kabul kaydı yazılır.
   */
  acceptedTerms?: boolean;
  marketingOptIn?: boolean;
  analyticsOptIn?: boolean;
};

export async function signUpWithPassword(payload: SignUpPayload): Promise<Result<{ needsVerification: boolean }>> {
  const { data, error } = await supabase.auth.signUp({
    email: normalizeEmail(payload.email),
    password: payload.password,
    options: {
      data: {
        first_name: payload.firstName.trim(),
        last_name: payload.lastName.trim(),
        username: payload.username.trim().toLowerCase(),
        ...(payload.birthDate ? { birth_date: payload.birthDate } : {}),
        ...(payload.acceptedTerms ? { accepted_terms: true } : {}),
        ...(payload.marketingOptIn ? { marketing_opt_in: true } : {}),
        ...(payload.analyticsOptIn ? { analytics_opt_in: true } : {}),
      },
    },
  });

  if (error) {
    return toFailure(error);
  }

  // Supabase hides "email already registered" behind an empty identities array.
  if (data.user && data.user.identities?.length === 0) {
    return fail(appError('user_exists'));
  }

  return ok({ needsVerification: data.session === null });
}

export async function verifySignUpOtp(email: string, token: string): Promise<Result<Session>> {
  const { data, error } = await supabase.auth.verifyOtp({
    email: normalizeEmail(email),
    token,
    type: 'signup',
  });

  if (error) {
    return toFailure(error);
  }
  if (!data.session) {
    return fail(appError('otp_invalid'));
  }
  return ok(data.session);
}

export async function resendSignUpOtp(email: string): Promise<Result<null>> {
  const { error } = await supabase.auth.resend({ type: 'signup', email: normalizeEmail(email) });
  return error ? toFailure(error) : ok(null);
}

/**
 * Şifre sıfırlama kodu isteği. Tanımlayıcı e-posta veya kullanıcı adı
 * olabilir; e-posta adresi `password-reset` edge function'da çözülür ve
 * istemciye hiç dönmez. Hesap var/yok ayrımı yapılmaz.
 */
export async function requestPasswordReset(identifier: string): Promise<Result<null>> {
  const { error } = await supabase.functions.invoke('password-reset', {
    body: { action: 'request', identifier: identifier.trim() },
  });
  if (error) {
    return fail(appError('network', 'Bağlantı kurulamadı. Tekrar dene.'));
  }
  return ok(null);
}

type PasswordResetVerifyPayload = {
  ok?: boolean;
  error?: string;
  session?: { access_token?: string; refresh_token?: string };
};

/**
 * Şifre sıfırlama kodunu doğrular. Başarılıysa recovery oturumu açılır
 * (setSession); kullanıcı ardından `updatePassword` çağırır.
 */
export async function verifyRecoveryCode(
  identifier: string,
  code: string,
): Promise<Result<Session>> {
  const { data, error } = await supabase.functions.invoke<PasswordResetVerifyPayload>(
    'password-reset',
    { body: { action: 'verify', identifier: identifier.trim(), code: code.trim() } },
  );

  if (error) {
    return fail(appError('network', 'Bağlantı kurulamadı. Tekrar dene.'));
  }

  const accessToken = data?.session?.access_token;
  const refreshToken = data?.session?.refresh_token;
  if (!data?.ok || !accessToken || !refreshToken) {
    return fail(appError('otp_invalid', 'Kod hatalı veya süresi dolmuş. Yeni kod isteyebilirsin.'));
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (sessionError || !sessionData.session) {
    return fail(appError('otp_invalid', 'Kod hatalı veya süresi dolmuş. Yeni kod isteyebilirsin.'));
  }
  return ok(sessionData.session);
}

export async function updatePassword(password: string): Promise<Result<null>> {
  const { error } = await supabase.auth.updateUser({ password });
  return error ? toFailure(error) : ok(null);
}

export async function signOut(): Promise<Result<null>> {
  const { error } = await supabase.auth.signOut();
  return error ? toFailure(error) : ok(null);
}

export type SocialProvider = 'apple' | 'google';

const SOCIAL_DISABLED_MESSAGE =
  'Sosyal giriş şu anda kullanılamıyor. E-posta ile giriş yapabilir veya hesap oluşturabilirsin.';
const OAUTH_SESSION_MESSAGE =
  'Sosyal giriş tamamlanamadı. Bağlantını kontrol edip tekrar dene.';
const SOCIAL_CLIENT_STALE_MESSAGE =
  'Sosyal giriş için uygulamanın güncel sürümü gerekli. E-posta ile devam edebilirsin.';
const OAUTH_CODE_EXPIRED_MESSAGE =
  'Giriş bağlantısının süresi doldu ya da daha önce kullanıldı. Tekrar deneyebilirsin.';
const GOOGLE_NOT_CONFIGURED_MESSAGE =
  'Google ile giriş henüz yapılandırılmadı. E-posta ile devam edebilirsin.';
const APPLE_NOT_CONFIGURED_MESSAGE =
  'Apple ile giriş henüz Apple Developer tarafında hazır değil. Services ID ve dönüş adresi tanımlandığında otomatik etkinleşir. E-posta ile devam edebilirsin.';

/**
 * Native PKCE akışının uygulamaya döneceği adres.
 *
 * `app.config.ts` içindeki `scheme` ile birebir aynı olmalı ve Supabase'in
 * yönlendirme izin listesinde (`trabzone://auth/callback`) bulunmalıdır.
 * `Linking.createURL` geliştirme derlemelerinde sunucu adresini araya
 * ekleyebildiği için sabit şema kullanılır.
 */
const NATIVE_AUTH_REDIRECT_URL = 'trabzone://auth/callback';

/**
 * Web'de sağlayıcıdan dönülecek yol.
 *
 * Tarayıcıda PKCE doğrulayıcısı `localStorage`da saklanır; farklı bir
 * kaynağa (ör. `trabzoneapp.com` → `www.trabzoneapp.com`) dönmek
 * doğrulayıcıyı kaybettirir ve kod değişimi başarısız olur. Bu yüzden dönüş
 * adresi her zaman girişin **başladığı** kaynakla aynı origin'de üretilir.
 *
 * Supabase > Authentication > URL Configuration > Redirect URLs listesinde
 * `https://www.trabzoneapp.com/auth/callback` ve
 * `https://trabzoneapp.com/auth/callback` bulunmalıdır.
 */
const WEB_AUTH_CALLBACK_PATH = '/auth/callback';

function webAuthRedirectUrl(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return null;
  }
  return `${window.location.origin}${WEB_AUTH_CALLBACK_PATH}`;
}

/** Bu platformda PKCE akışının döneceği adres (web'de mutlak URL). */
function authRedirectUrl(): string {
  return webAuthRedirectUrl() ?? NATIVE_AUTH_REDIRECT_URL;
}

type AppleAuthenticationModule = typeof import('expo-apple-authentication');
type CryptoModule = typeof import('expo-crypto');
type GoogleSigninModule = typeof import('@react-native-google-signin/google-signin');
type WebBrowserModule = typeof import('expo-web-browser');

/**
 * Sosyal giriş native modülleri yalnızca gerektiğinde yüklenir. Eski bir
 * dev-client derlemesinde modül bulunmasa bile uygulama açılmaya devam eder;
 * sosyal butonlar kontrollü bir mesajla devre dışı kalır.
 */
async function loadNativeModule<T>(loader: () => Promise<T>): Promise<T | null> {
  try {
    return await loader();
  } catch {
    return null;
  }
}

function providerFailure(error: AuthError): Result<never> {
  const message = error.message.toLowerCase();
  if (
    message.includes('provider is not enabled') ||
    message.includes('missing oauth secret') ||
    message.includes('unsupported provider') ||
    message.includes('oauth secret')
  ) {
    return fail(appError('oauth_unavailable', SOCIAL_DISABLED_MESSAGE));
  }
  return toFailure(error);
}

/**
 * Yönlendirme adresinden parametre okur.
 *
 * React Native'in `URL` polyfill'i her sürümde `searchParams` sunmadığı için
 * basit bir regex kullanılır; değer hem sorgu hem parça (hash) kısmından gelir.
 */
function readUrlParam(url: string, key: string): string | null {
  const match = new RegExp(`[?&#]${key}=([^&#]*)`).exec(url);
  const value = match?.[1];
  if (value === undefined) {
    return null;
  }
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return null;
  }
}

/**
 * Yetkilendirme sayfasının açıldığı yüzey.
 *
 * - `in-app`: uygulamanın içindeki WebView kartı (`InAppOAuthHost`). Kullanıcı
 *   uygulamadan çıkmaz. Apple (Android) ve Google yedek akışı bu yolu kullanır.
 * - `browser`: sistemin güvenli oturum penceresi (iOS'ta
 *   `ASWebAuthenticationSession`, Android'de Custom Tabs). Yalnızca Apple'ın
 *   iOS'ta native modülü olmadığında kullanılır; bu pencere işletim sisteminin
 *   kendi oturum sayfasıdır ve uygulamadan çıkılmaz.
 */
type OAuthSurface = 'in-app' | 'browser';

type OpenOAuthOptions = {
  /**
   * Uygulama içi kart açılamadığında sistem tarayıcısına düşülsün mü?
   *
   * Sosyal girişte **false**: kullanıcı uygulamadan çıkmaz. WebView modülü
   * eski bir derlemede yoksa giriş, anlaşılır bir mesajla uygulama içinde
   * kalır.
   */
  allowBrowserFallback?: boolean;
  /** Uygulama içi kartın başlığı (ör. "Google ile giriş"). */
  title?: string;
};

/**
 * Tarayıcı tabanlı (PKCE) OAuth oturumunu açar ve dönen adresi verir.
 *
 * `in-app` seçildiğinde adres uygulama içi WebView kartında açılır; kart
 * `trabzone://auth/callback` adresine ulaştığı anda kapanır ve yetki kodu
 * çağırana döner.
 */
async function openOAuthSession(
  url: string,
  surface: OAuthSurface,
  { allowBrowserFallback = true, title = 'Giriş yap' }: OpenOAuthOptions = {},
): Promise<Result<string>> {
  if (surface === 'in-app') {
    const inApp = await openInAppOAuth(url, NATIVE_AUTH_REDIRECT_URL, title);
    if (inApp.type === 'success') {
      return ok(inApp.url);
    }
    if (inApp.type === 'cancel') {
      return fail(appError('oauth_cancelled'));
    }
    // `unavailable`: WebView modülü derlemede yok. Giriş akışında tarayıcıya
    // çıkılmaz; kullanıcıya derlemeyi güncellemesi söylenir.
    if (!allowBrowserFallback) {
      return fail(appError('oauth_unavailable', SOCIAL_CLIENT_STALE_MESSAGE));
    }
  }

  const WebBrowser = await loadNativeModule<WebBrowserModule>(() => import('expo-web-browser'));
  if (!WebBrowser) {
    return fail(appError('oauth_unavailable', SOCIAL_CLIENT_STALE_MESSAGE));
  }

  try {
    const result = await WebBrowser.openAuthSessionAsync(url, NATIVE_AUTH_REDIRECT_URL);
    if (result.type !== 'success') {
      return fail(appError('oauth_cancelled'));
    }
    return ok(result.url);
  } catch {
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }
}

/**
 * Tarayıcıdan dönen yetki kodunu oturuma çevirir.
 *
 * `flowId`, `signInWithOAuth`/`linkIdentity` çağrısının ürettiği PKCE akışını
 * gösterir; aynı anda başka bir akış (ör. şifre sıfırlama) açılmışsa doğru
 * doğrulayıcının kullanılmasını sağlar.
 */
async function completeOAuthCallback(
  callbackUrl: string,
  flowId?: string | null,
): Promise<Result<Session>> {
  const providerError =
    readUrlParam(callbackUrl, 'error_description') ?? readUrlParam(callbackUrl, 'error');
  if (providerError) {
    // Sağlayıcının gerçek mesajı (ör. Apple'ın "invalid_client") kullanıcıya
    // gösterilmez ama geliştirmede loglanır; aksi halde yapılandırma hatası
    // "tekrar dene" mesajının arkasında kayboluyordu.
    if (__DEV__) {
      console.warn('[auth] saglayici hatasi:', providerError, callbackUrl);
    }
    const code =
      readUrlParam(callbackUrl, 'error_code') ?? readUrlParam(callbackUrl, 'error');
    // Supabase, Apple'ın kimlik bilgisi hatasını `error=server_error` +
    // `error_code=unexpected_failure` olarak sarar ve gerçek nedeni yalnızca
    // `error_description` içinde ("Unable to exchange external code") taşır.
    // Bu yüzden açıklama da kontrol edilir.
    if (
      code === 'invalid_client' ||
      code === 'invalid_grant' ||
      /invalid_client|exchange external code/i.test(providerError)
    ) {
      return fail(appError('oauth_unavailable', APPLE_NOT_CONFIGURED_MESSAGE));
    }
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }

  const code = readUrlParam(callbackUrl, 'code');
  if (!code) {
    if (__DEV__) {
      console.warn('[auth] callback adresinde kod yok:', callbackUrl);
    }
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }

  const { data, error } = await supabase.auth.exchangeCodeForSession(
    code,
    flowId ? { flowId } : undefined,
  );
  if (error) {
    if (__DEV__) {
      console.warn('[auth] kod degisimi basarisiz:', error.message, error.status);
    }
    // Tek kullanımlık kod ya da eksik PKCE doğrulayıcısı: kullanıcıya
    // "bilinmeyen hata" yerine ne olduğunu söyleyen bir mesaj verilir.
    const exchangeCode = error.code ?? '';
    if (
      exchangeCode === 'flow_state_not_found' ||
      exchangeCode === 'bad_code_verifier' ||
      exchangeCode === 'pkce_code_verifier_not_found' ||
      exchangeCode === 'bad_oauth_callback' ||
      exchangeCode === 'otp_expired'
    ) {
      return fail(appError('oauth_unavailable', OAUTH_CODE_EXPIRED_MESSAGE));
    }
    return providerFailure(error);
  }
  if (!data.session) {
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }
  return ok(data.session);
}

/**
 * PKCE yetki kodu akışıyla sosyal giriş.
 *
 * Kimlik anahtarı yerine yetki kodu kullanıldığı için nonce doğrulaması
 * gerekmez. `surface` ile aynı akış ya uygulama içi WebView kartında ya da
 * sistemin güvenli oturum penceresinde yürütülür.
 */
async function signInWithOAuthCodeFlow(
  provider: SocialProvider,
  surface: OAuthSurface = 'browser',
  options: OpenOAuthOptions = {},
): Promise<Result<Session>> {
  const redirectTo = authRedirectUrl();

  // NOT: Buraya bir "sağlayıcı hazır mı" ön isteği konmaz. O istek
  // `/auth/v1/authorize` ucunu çağırıp Apple'ın giriş sayfasını da indirdiği
  // için Apple sayfası açılmadan yarım saniyeden fazla gecikme ekliyordu.
  // Sağlayıcı yapılandırması eksikse hata `completeOAuthCallback` içinde
  // `error_description` olarak geri döner ve aşağıda anlaşılır mesaja çevrilir.

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      ...(provider === 'google' ? { queryParams: { prompt: 'select_account' } } : {}),
    },
  });
  if (error) {
    return providerFailure(error);
  }
  if (!data.url) {
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }

  // Web'de sayfa sağlayıcıya tam sayfa yönlendirilir; `signInWithOAuth`
  // tarayıcıda `window.location.assign` çağrısını kendisi yapar. Dönüşte
  // `/auth/callback` rotası kodu oturuma çevirir.
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') {
      window.location.assign(data.url);
    }
    // Sayfa değiştiği için çağıran taraf hata göstermez: `oauth_cancelled`
    // sonucu butonu meşgul bırakmadan akışı sessizce kapatır.
    return fail(appError('oauth_cancelled'));
  }

  const opened = await openOAuthSession(data.url, surface, options);
  if (!opened.ok) {
    return opened;
  }
  if (__DEV__) {
    // Donusu adresini logla: saglayici hatasi (error=...), kod eksikligi ya da
    // yanlis sema burada tek bakista gorulur.
    console.warn('[auth] ' + provider + ' donusu:', opened.data);
  }
  return completeOAuthCallback(opened.data, data.flowId);
}

/**
 * Mevcut hesaba PKCE akışıyla sosyal kimlik bağlar.
 *
 * `linkIdentity` sağlayıcı adresini sunucudan alır; Apple/Google yapılandırması
 * eksikse hata hiçbir pencere açılmadan döner.
 */
async function linkWithOAuthCodeFlow(
  provider: SocialProvider,
  surface: OAuthSurface = 'browser',
  options: OpenOAuthOptions = {},
): Promise<Result<null>> {
  const { data, error } = await supabase.auth.linkIdentity({
    provider,
    options: { redirectTo: authRedirectUrl() },
  });
  if (error) {
    return linkingFailure(error);
  }
  if (!data?.url) {
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }

  const opened = await openOAuthSession(data.url, surface, options);
  if (!opened.ok) {
    return fail<null>(opened.error);
  }
  const completed = await completeOAuthCallback(opened.data, data.flowId);
  return completed.ok ? ok(null) : fail<null>(completed.error);
}

/**
 * Web'de sağlayıcıdan dönen adresteki yetki kodunu oturuma çevirir.
 *
 * Tarayıcıda akış tam sayfa yönlendirmeyle yürüdüğü için `/auth/callback`
 * rotası yeniden yüklenmiş uygulamada bu fonksiyonu çağırır. PKCE
 * doğrulayıcısı `localStorage`dan okunur; `flowId` yönlendirme adresinde
 * taşınmadığı için akışın son doğrulayıcısı (legacy anahtar) kullanılır.
 */
export async function completeOAuthRedirect(url: string): Promise<Result<Session>> {
  return completeOAuthCallback(url);
}

/**
 * Google ile giriş tarayıcıya çıkmadan, işletim sisteminin native Google
 * oturumuyla yapılır.
 *
 * `signInWithIdToken` akışı PKCE yönlendirmesi gerektirmez; bu sayede ne
 * Custom Tab ne de Safari açılır. Google tarafında `webClientId` (id token
 * audience) ve platforma özel istemci kimlikleri tanımlı olmalıdır.
 */
function googleClientIds(): { webClientId: string; iosClientId?: string } | null {
  if (!env.googleWebClientId) {
    return null;
  }
  return {
    webClientId: env.googleWebClientId,
    ...(env.googleIosClientId ? { iosClientId: env.googleIosClientId } : {}),
  };
}

/**
 * Native Google hesap seçicisi bu platformda kullanılabilir mi?
 *
 * **İki platformda da varsayılan yoldur**: istemci kimliği tanımlıysa bayrak
 * verilmese de denenir, böylece giriş tarayıcıya çıkmadan uygulama içinde
 * tamamlanır. `EXPO_PUBLIC_GOOGLE_NATIVE_LOGIN=false` ile kapatılabilir.
 *
 * iOS'ta native akış ayrıca bir iOS istemci kimliği (`EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID`)
 * gerektirir; tanımlı değilse native modül açılamaz ve uygulama içi karta
 * düşülür.
 */
function canUseNativeGoogle(): boolean {
  if (!env.googleWebClientId || env.enableNativeGoogleLogin === false) {
    return false;
  }
  if (Platform.OS === 'android') {
    return true;
  }
  return Platform.OS === 'ios' && !!env.googleIosClientId;
}

/** Uygulama içi OAuth kartının başlığı. */
function providerTitle(provider: SocialProvider): string {
  return provider === 'google' ? 'Google ile giriş' : 'Apple ile giriş';
}

/** Google oturumundaki iptal/hata kodunu tek yerden okur. */
function googleErrorCode(error: unknown): string | null {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : null;
  }
  return null;
}

function googleFailure(error: unknown): Result<never> {
  const code = googleErrorCode(error);
  if (code === 'SIGN_IN_CANCELLED' || code === '12501') {
    return fail(appError('oauth_cancelled'));
  }
  if (code === 'PLAY_SERVICES_NOT_AVAILABLE') {
    return fail(
      appError(
        'oauth_unavailable',
        'Google Play Hizmetleri güncel değil. Güncelleyip tekrar dene.',
      ),
    );
  }
  if (code === 'DEVELOPER_ERROR' || code === '10') {
    return fail(
      appError(
        'oauth_unavailable',
        'Google girişi bu derleme için yapılandırılmamış. E-posta ile devam edebilirsin.',
      ),
    );
  }
  return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
}

function isAppleCancellation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'ERR_REQUEST_CANCELED'
  );
}

type AppleCredential = {
  identityToken: string;
  nonce: string;
  /**
   * Apple yetki kodu. Yalnızca ilk yetkilendirmede gelir ve tek kullanımlıktır;
   * hesap silmede jetonu iptal edebilmek için yenileme jetonuna çevrilip
   * `apple-token` edge function'ında saklanır.
   */
  authorizationCode: string | null;
  firstName: string | null;
  lastName: string | null;
};

/**
 * iOS'un native Apple oturum modülünün **bu derlemede** gerçekten kullanılıp
 * kullanılamayacağını söyler.
 *
 * İki koşul birden gerekir:
 *  1. `EXPO_PUBLIC_ENABLE_APPLE_NATIVE_LOGIN=true` (yani derleme
 *     `com.apple.developer.applesignin` yetkisiyle ve yetkiyi içeren bir
 *     provisioning profile ile imzalanmış olmalı),
 *  2. `ExpoAppleAuthentication` native modülü ikili dosyada bulunmalı.
 *
 * `expo-apple-authentication` bağımlılıkta olsa bile native modül
 * `autolinking` listesinden çıkarılmış ya da config plugin hiç eklenmemiş bir
 * derlemede yer almaz. Bu durumda paket hata fırlatmaz: sahte bir modül
 * döndürür ve `isAvailableAsync()` sessizce `false` olur (bkz.
 * expo-apple-authentication/ExpoAppleAuthentication). Bu `false` değeri "cihaz
 * desteklemiyor" demek değildir; yalnızca modülün ikili dosyada olmadığını
 * gösterir. Çağıranlar bu ayrımı kullanarak tarayıcı (PKCE) akışına düşer.
 */
async function isAppleNativeAvailable(): Promise<boolean> {
  // Native akış kapalıyken (varsayılan) Apple girişi tarayıcı akışındadır:
  // bu derlemede `com.apple.developer.applesignin` yetkisi yok, bu yüzden
  // `signInAsync` çağrılırsa hata verir. Doğrudan false dönülür.
  if (Platform.OS !== 'ios' || !env.enableNativeAppleLogin) {
    return false;
  }
  const AppleAuthentication = await loadNativeModule<AppleAuthenticationModule>(() =>
    import('expo-apple-authentication'),
  );
  if (!AppleAuthentication) {
    return false;
  }
  return AppleAuthentication.isAvailableAsync().catch(() => false);
}

/**
 * iOS'un native Apple oturumunu açar.
 *
 * Apple kimlik anahtarı (identity token) nonce ile Supabase tarafında
 * doğrulanır; arada tarayıcı ya da web görünümü yoktur. Apple, Android için
 * native bir SDK sunmadığı için bu yöntem yalnızca iOS'ta çalışır.
 *
 * Çağırmadan önce `isAppleNativeAvailable()` ile modülün derlemede olduğu
 * doğrulanmalıdır.
 */
async function requestAppleCredential(): Promise<Result<AppleCredential>> {
  if (Platform.OS !== 'ios') {
    return fail(appError('oauth_unavailable', SOCIAL_CLIENT_STALE_MESSAGE));
  }

  const AppleAuthentication = await loadNativeModule<AppleAuthenticationModule>(() =>
    import('expo-apple-authentication'),
  );
  const Crypto = await loadNativeModule<CryptoModule>(() => import('expo-crypto'));
  if (!AppleAuthentication || !Crypto) {
    return fail(appError('oauth_unavailable', SOCIAL_CLIENT_STALE_MESSAGE));
  }

  try {
    const rawNonce = Crypto.randomUUID();
    const hashedNonce = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      rawNonce,
    );
    const credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    });

    if (!credential.identityToken) {
      return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
    }

    return ok({
      identityToken: credential.identityToken,
      nonce: rawNonce,
      authorizationCode: credential.authorizationCode ?? null,
      firstName: credential.fullName?.givenName?.trim() || null,
      lastName: credential.fullName?.familyName?.trim() || null,
    });
  } catch (error) {
    return isAppleCancellation(error)
      ? fail(appError('oauth_cancelled'))
      : fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }
}

/**
 * Google kimlik anahtarını native oturumdan alır.
 *
 * Google, gömülü web görünümlerinde OAuth'u reddeder; bu yüzden tarayıcı
 * yerine platformun Google oturum modülü kullanılır ve dönen id token
 * Supabase'e doğrudan iletilir.
 */
async function requestGoogleIdToken(): Promise<Result<string>> {
  if (Platform.OS === 'web') {
    return fail(
      appError(
        'oauth_unavailable',
        'Google ile giriş mobil uygulamada kullanılabilir. Tarayıcıda e-posta ile devam edebilirsin.',
      ),
    );
  }

  const clientIds = googleClientIds();
  if (!clientIds) {
    return fail(appError('oauth_unavailable', GOOGLE_NOT_CONFIGURED_MESSAGE));
  }

  const Google = await loadNativeModule<GoogleSigninModule>(() =>
    import('@react-native-google-signin/google-signin'),
  );
  if (!Google) {
    return fail(appError('oauth_unavailable', SOCIAL_CLIENT_STALE_MESSAGE));
  }

  try {
    Google.GoogleSignin.configure({
      webClientId: clientIds.webClientId,
      ...(clientIds.iosClientId ? { iosClientId: clientIds.iosClientId } : {}),
      offlineAccess: false,
    });

    if (Platform.OS === 'android') {
      await Google.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    }

    const response = await Google.GoogleSignin.signIn();
    if (response.type !== 'success') {
      return fail(appError('oauth_cancelled'));
    }

    const idToken = response.data.idToken;
    if (!idToken) {
      return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
    }
    return ok(idToken);
  } catch (error) {
    return googleFailure(error);
  }
}

/** Apple yetki kodu varsa yenileme jetonunu arka planda saklar. */
function persistAppleToken(code: string | null): void {
  if (!code) {
    return;
  }
  // Giriş akışını yavaşlatmamak için beklenmez; hata oturumu etkilemez.
  void linkAppleIdentity(code);
}

/**
 * Apple'ın web yetkilendirmesi hangi yüzeyde açılır?
 *
 * Apple, Android için native bir SDK sunmaz. Android'de yetkilendirme sayfası
 * uygulama içi WebView kartında açılır: kullanıcı tarayıcıya çıkmaz, uygulama
 * değişmez. iOS'ta native modül yoksa Apple'ın kendi kuralı gereği sistemin
 * güvenli oturum penceresi (ASWebAuthenticationSession) kullanılır.
 */
const appleWebSurface = (): OAuthSurface => (Platform.OS === 'android' ? 'in-app' : 'browser');

/**
 * Apple ile giriş.
 *
 * iOS'ta sistemin native oturum sayfası kullanılır. Apple, Android için native
 * bir SDK sunmadığı için Android'de aynı yetkilendirme **uygulama içi WebView
 * kartında** (PKCE) yürütülür; sunucuda Apple web yapılandırması (Services ID +
 * anahtar) hazır olduğunda ek derleme gerekmeden etkinleşir.
 *
 * Native modül eski bir derlemede yer almıyorsa (`isAppleNativeAvailable`
 * false) iOS'ta da web akışı kullanılır. Bu sayede kullanıcı, yeni derleme
 * yüklemek zorunda kalmadan Apple ile giriş yapabilir.
 */
export async function signInWithApple(): Promise<Result<Session>> {
  if (!env.enableSocialAuth) {
    return fail(appError('oauth_unavailable', SOCIAL_DISABLED_MESSAGE));
  }

  if (!(await isAppleNativeAvailable())) {
    return signInWithOAuthCodeFlow('apple', appleWebSurface(), {
      title: providerTitle('apple'),
      // Giriş akışında sistem tarayıcısına çıkılmaz (iOS'ta zaten Apple'ın
      // kendi güvenli oturum penceresi kullanılır).
      allowBrowserFallback: false,
    });
  }

  const credential = await requestAppleCredential();
  if (!credential.ok) {
    return credential;
  }

  const { identityToken, nonce, authorizationCode, firstName, lastName } = credential.data;
  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: identityToken,
    nonce,
  });

  if (error) {
    return providerFailure(error);
  }
  if (!data.session) {
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }

  // Hesap silmede Apple jetonunu iptal edebilmek için yetki kodu saklanır.
  persistAppleToken(authorizationCode);

  // Apple ad-soyadi yalnizca ilk yetkilendirmede dondurur. Profil tamamlama
  // adiminda on doldurabilmek icin metadata'ya yazilir.
  if (firstName || lastName) {
    await supabase.auth.updateUser({
      data: {
        ...(firstName ? { first_name: firstName } : {}),
        ...(lastName ? { last_name: lastName } : {}),
      },
    });
  }

  return ok(data.session);
}

/** Google kimlik anahtarını Supabase oturumuna çevirir (native akış). */
async function signInWithNativeGoogle(): Promise<Result<Session>> {
  const token = await requestGoogleIdToken();
  if (!token.ok) {
    return token;
  }

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'google',
    token: token.data,
  });

  if (error) {
    // Native Google SDK nonce göndermez. Supabase Google sağlayıcısında
    // "Skip nonce check" kapalıysa id token reddedilir; bu bir yapılandırma
    // eksikliğidir, kullanıcı hatası değildir: uygulama içi karta düşülür.
    if (/nonce/i.test(error.message)) {
      if (__DEV__) {
        console.warn(
          '[auth] google native nonce hatasi (Supabase > Auth > Providers > Google > ' +
            '"Skip nonce check" acilmali):',
          error.message,
        );
      }
      return fail(appError('oauth_unavailable', GOOGLE_NOT_CONFIGURED_MESSAGE));
    }
    return providerFailure(error);
  }
  if (!data.session) {
    return fail(appError('oauth_unavailable', OAUTH_SESSION_MESSAGE));
  }
  return ok(data.session);
}

/**
 * Google ile giriş.
 *
 * Native (iOS/Android) uygulamada akış **uygulamadan çıkmaz**:
 *  1. tercih native Google hesap seçicisidir (tarayıcı hiç açılmaz),
 *  2. yapılandırma eksikse (ör. Google Cloud'da Android OAuth istemcisi /
 *     imza parmak izi tanımlı değilse) sistemin güvenli oturum penceresi
 *     (Custom Tab / ASWebAuthenticationSession) denenir — Google, gömülü
 *     WebView'da OAuth'u engellediği için uygulama içi kart kullanılmaz,
 *  3. sistem tarayıcısına **hiçbir koşulda** düşülmez.
 *
 * Web'de akış zorunlu olarak tarayıcıdaki sağlayıcı sayfasından geçer;
 * dönüşte `/auth/callback` rotası oturumu kurar.
 */
export async function signInWithGoogle(): Promise<Result<Session>> {
  if (!env.enableSocialAuth) {
    return fail(appError('oauth_unavailable', SOCIAL_DISABLED_MESSAGE));
  }

  if (Platform.OS === 'web') {
    return signInWithOAuthCodeFlow('google');
  }

  if (canUseNativeGoogle()) {
    const native = await signInWithNativeGoogle();
    if (native.ok || native.error.code !== 'oauth_unavailable') {
      return native;
    }
    if (__DEV__) {
      console.warn(
        '[auth] google native acilamadi, uygulama ici karta dusuldu (Google Cloud Android ' +
          'OAuth istemcisi + SHA-1 kontrol edilmeli):',
        native.error.message,
      );
    }
  }

  // Google, gömülü WebView'da OAuth'u engeller (disallowed_useragent);
  // yedek akış uygulama içi kart yerine sistemin güvenli oturum
  // penceresini (Android'de Custom Tab, iOS'ta ASWebAuthenticationSession)
  // kullanır — kullanıcı uygulamadan çıkmaz, sonuç yine
  // `trabzone://auth/callback` ile döner.
  return signInWithOAuthCodeFlow('google', 'browser', {
    title: providerTitle('google'),
    allowBrowserFallback: false,
  });
}

/** Proje ayarinda hesap bağlama kapalıysa anlaşılır mesaj üretir. */
function linkingFailure(error: AuthError): Result<never> {
  if (error.message.toLowerCase().includes('manual linking')) {
    return fail(
      appError('forbidden', 'Hesap bağlama, proje ayarlarında etkin değil. Destek ile iletişime geç.'),
    );
  }
  return providerFailure(error);
}

/**
 * Mevcut hesaba sosyal kimlik bağlar.
 *
 * iOS'ta Apple native oturumla; Android'de Apple uygulama içi WebView kartıyla,
 * Google ise native hesap seçiciyle (yapılandırma eksikse uygulama içi kartla)
 * bağlanır. Native Apple modülü derlemede yoksa girişte olduğu gibi web
 * akışına düşülür. Başka bir hesabın kimliği dönerse Supabase isteği reddeder.
 */
export async function linkSocialIdentity(provider: SocialProvider): Promise<Result<null>> {
  if (!env.enableSocialAuth) {
    return fail(appError('oauth_unavailable', SOCIAL_DISABLED_MESSAGE));
  }

  if (provider === 'apple') {
    if (!(await isAppleNativeAvailable())) {
      return linkWithOAuthCodeFlow('apple', appleWebSurface(), {
        title: providerTitle('apple'),
        allowBrowserFallback: false,
      });
    }
    const credential = await requestAppleCredential();
    if (!credential.ok) {
      return fail<null>(credential.error);
    }
    const { error } = await supabase.auth.linkIdentity({
      provider: 'apple',
      token: credential.data.identityToken,
      nonce: credential.data.nonce,
    });
    if (error) {
      return linkingFailure(error);
    }
    persistAppleToken(credential.data.authorizationCode);
    return ok(null);
  }

  if (canUseNativeGoogle()) {
    const token = await requestGoogleIdToken();
    if (token.ok) {
      const { error } = await supabase.auth.linkIdentity({
        provider: 'google',
        token: token.data,
      });
      if (!error) {
        return ok(null);
      }
      if (error.code !== 'provider_disabled' && !/nonce/i.test(error.message)) {
        return linkingFailure(error);
      }
    }
  }

  // Native Google bağlama de WebView'a düşmez (Google OAuth'u WebView'da
  // engeller); sistemin güvenli oturum penceresi kullanılır.
  return linkWithOAuthCodeFlow('google', 'browser', {
    title: providerTitle('google'),
    allowBrowserFallback: false,
  });
}

export async function getCurrentSession(): Promise<Session | null> {
  const readStored = async (): Promise<Session | null> => {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        return null;
      }
      return data.session;
    } catch {
      // Ağ hatası oturumu silmez: depodaki kayıt bir sonraki açılışta okunur.
      return null;
    }
  };

  const session = await readStored();
  if (!session) {
    return null;
  }

  // Süresi dolmuş/yakında dolacak oturumda yenileme anahtarı varsa sessizce
  // yenile. Kullanıcı uygulamayı kapatıp açtığında da oturum açık kalır;
  // yalnızca "Çıkış Yap" oturumu sonlandırır.
  const expiresAt = (session.expires_at ?? 0) * 1000;
  if (expiresAt > 0 && expiresAt - Date.now() < 120_000) {
    try {
      const { data } = await supabase.auth.refreshSession();
      if (data.session) {
        return data.session;
      }
    } catch {
      // Yenileme başarısızsa süresi dolmuş oturum yerine mevcut oturum döner;
      // AuthGate kullanıcıyı çıkışa zorlamaz, ilk istekte yeniden dener.
      return session;
    }
  }

  return session;
}

export type SignUpMetadata = {
  /** Kayıt sırasında formda seçilen kullanıcı adı (yalnızca e-posta kaydında). */
  username: string | null;
  /** Profil tamamlama formunu ön dolduracak öneri (ör. e-postadan türetilir). */
  suggestedUsername: string | null;
  firstName: string | null;
  lastName: string | null;
  /** Hesabın gerçek e-posta adresi (Apple'da gizli relay adresi olabilir). */
  email: string | null;
  /** Apple "E-postamı Gizle" seçildi mi? O zaman gerçek adres elde edilemez. */
  emailIsAppleRelay: boolean;
  /** Hesapta e-posta/şifre kimliği var mı? Yoksa profil kartı şifre önerebilir. */
  hasPassword: boolean;
};

/**
 * Registration metadata captured at sign-up. Apple only returns the name on the
 * first authorization, so it is read from the stored user metadata afterwards.
 *
 * Google/Apple sağlayıcıları adı `given_name`/`family_name` ya da tek parça
 * `full_name` olarak yazabildiği için bu anahtarlar da okunur; böylece ad-soyad
 * kullanıcıya ikinci kez sorulmaz.
 */
export async function getSignUpMetadata(): Promise<SignUpMetadata> {
  // Yerel oturum okunur: `/auth/v1/user` isteği, giriş sonrası yönlendirmeyi
  // gereksiz bir gidiş-dönüş kadar geciktiriyordu. Metadata zaten oturum
  // jetonuyla birlikte gelir.
  let metadata: Record<string, unknown> = {};
  let email: string | null = null;
  let identities: { provider?: string }[] = [];
  const { data: sessionData } = await supabase.auth.getSession();
  const localUser = sessionData.session?.user;
  if (localUser) {
    metadata = (localUser.user_metadata ?? {}) as Record<string, unknown>;
    email = localUser.email ?? null;
    identities = (localUser.identities ?? []) as { provider?: string }[];
  } else {
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      metadata = (data.user.user_metadata ?? {}) as Record<string, unknown>;
      email = data.user.email ?? null;
      identities = (data.user.identities ?? []) as { provider?: string }[];
    }
  }

  const read = (key: string): string | null => {
    const value = metadata[key];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };

  const fullName = read('full_name') ?? read('name');
  const fullNameParts = fullName ? fullName.split(/\s+/) : [];
  const fallbackFirst = fullNameParts.length > 0 ? fullNameParts[0] : null;
  const fallbackLast = fullNameParts.length > 1 ? fullNameParts.slice(1).join(' ') : null;

  // Apple ad-soyadı yalnızca ilk yetkilendirmede `user` alanında döndürür ve
  // Supabase bunu metadata'ya yazmaz; bu yüzden kullanıcı adı da boş kalıyordu.
  // Adres gerçekse (relay değilse) yerel kısımdan bir öneri üretilir: form
  // boş gelmez, kullanıcı yalnızca onaylar. Öneri otomatik kayıt için
  // kullanılmaz; kullanıcı adını kullanıcı onaylar.
  const metadataUsername = read('username')?.toLowerCase() ?? null;

  return {
    username: metadataUsername,
    suggestedUsername: metadataUsername ?? usernameFromEmail(email),
    firstName: read('first_name') ?? read('given_name') ?? fallbackFirst ?? null,
    lastName: read('last_name') ?? read('family_name') ?? fallbackLast ?? null,
    email,
    emailIsAppleRelay: isApplePrivateRelayEmail(email),
    // E-posta+şifre kaydında 'email' kimliği bulunur; salt sosyal hesaplarda
    // yoktur. `updateUser({password})` çağrısı da aynı kimliği ekler.
    hasPassword: identities.some((identity) => identity.provider === 'email'),
  };
}

export type { AppError };
