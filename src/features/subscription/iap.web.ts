import { appError } from '@/services/errors';
import { fail, ok, type Result } from '@/utils/result';

/**
 * Web için IAP stub'ı — expo-iap yalnızca native modül sağlar, web'de
 * top-level import uygulamayı çökertir. Metro bu dosyayı web'de ./iap
 * yerine seçer; tüm çağrılar güvenli şekilde başarısız döner.
 */

export type SupporterProduct = {
  productId: string;
  title: string;
  description: string;
  displayPrice: string;
  currency: string;
};

const unavailable = () =>
  fail(appError('oauth_unavailable', 'Mağaza satın alımı yalnızca mobil uygulamada kullanılabilir.'));

export async function ensureIapConnection(): Promise<boolean> {
  return false;
}

export async function verifyAndFinishPurchase(
  _purchase: unknown,
  _onDone?: () => void,
): Promise<Result<{ is_supporter: boolean; status: string }>> {
  return unavailable();
}

export function startIapListeners(_onPurchaseVerified: () => void) {
  // Web'de dinleyici yok.
}

export async function fetchSupporterProduct(): Promise<Result<SupporterProduct>> {
  return unavailable();
}

export async function buySupporterSubscription(): Promise<Result<null>> {
  return unavailable();
}

export async function restoreSupporterPurchases(
  _onDone?: () => void,
): Promise<Result<{ restored: boolean }>> {
  return ok({ restored: false });
}

export async function disconnectIap() {
  // Bağlantı yok.
}
