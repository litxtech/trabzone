import { Platform } from 'react-native';
import {
  endConnection,
  ErrorCode,
  fetchProducts,
  finishTransaction,
  getAvailablePurchases,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  restorePurchases,
  type Purchase,
  type PurchaseError,
} from 'expo-iap';

import { appError, type AppError } from '@/services/errors';
import { fail, ok, type Result } from '@/utils/result';

import { SUPPORTER_PRODUCT_ID } from './types';
import { verifyPurchaseWithServer } from './subscription-service';
import type { VerifiedPurchasePayload } from './subscription-service';

let listenersStarted = false;
let connectionPromise: Promise<boolean> | null = null;
let connectionOpen = false;

export async function ensureIapConnection(): Promise<boolean> {
  if (connectionOpen) {
    return true;
  }
  if (!connectionPromise) {
    connectionPromise = initConnection()
      .then(() => {
        connectionOpen = true;
        return true;
      })
      .catch(() => {
        connectionOpen = false;
        return false;
      })
      .finally(() => {
        connectionPromise = null;
      });
  }
  return connectionPromise;
}

function mapPurchaseError(error: PurchaseError): AppError {
  switch (error.code) {
    case ErrorCode.UserCancelled:
      return appError('cancelled');
    case ErrorCode.NetworkError:
      return appError('network');
    case ErrorCode.ItemUnavailable:
      return appError('not_found', 'Abonelik ürünü mağazada bulunamadı.');
    case ErrorCode.AlreadyOwned:
      return appError('duplicate', 'Bu aboneliğe zaten sahipsin.');
    default:
      return appError('unknown', error.message || undefined);
  }
}

function toVerifyPayload(purchase: Purchase): VerifiedPurchasePayload {
  const ios = purchase.store === 'apple';
  const expiresAt = ios && 'expirationDateIOS' in purchase ? purchase.expirationDateIOS ?? null : null;
  return {
    platform: ios ? 'ios' : 'android',
    product_id: purchase.productId,
    transaction_id: String(purchase.transactionId ?? purchase.id),
    original_transaction_id:
      ios && 'originalTransactionIdentifierIOS' in purchase
        ? ((purchase.originalTransactionIdentifierIOS as string | null) ?? null)
        : (purchase.purchaseToken ?? null),
    environment: ios && 'environmentIOS' in purchase ? String(purchase.environmentIOS ?? '') || null : null,
    expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
    status: purchase.purchaseState === 'pending' ? 'payment_pending' : 'active',
    auto_renew: Boolean(
      purchase.isAutoRenewing ??
        ('autoRenewingAndroid' in purchase ? purchase.autoRenewingAndroid : null) ??
        true,
    ),
    amount_cents: 0,
    currency: 'TRY',
    purchased_at: purchase.transactionDate ? new Date(purchase.transactionDate).toISOString() : null,
  };
}

/** Mağaza satın alımını sunucuya doğrulatıp işlemi tamamlar. Başarılıysa true. */
export async function verifyAndFinishPurchase(
  purchase: Purchase,
  onDone?: () => void,
): Promise<Result<{ is_supporter: boolean; status: string }>> {
  if (purchase.productId !== SUPPORTER_PRODUCT_ID) {
    return fail(appError('invalid_input', 'Bilinmeyen ürün.'));
  }
  // Ask to Buy / ertelenmiş ödemeler 'pending' gelir; onaylanmadan hak verilmez.
  if (purchase.purchaseState !== 'purchased') {
    return fail(appError('unknown', 'Ödeme onayı bekleniyor.'));
  }
  const verified = await verifyPurchaseWithServer(toVerifyPayload(purchase));
  if (!verified.ok) {
    return verified;
  }
  try {
    await finishTransaction({ purchase, isConsumable: false });
  } catch {
    // Transaction kapanamazsa bir sonraki açılışta yeniden denenir.
  }
  onDone?.();
  return verified;
}

/** Yeni satın alma + restore için tek seferlik dinleyicileri kurar. */
export function startIapListeners(onPurchaseVerified: () => void) {
  if (listenersStarted) {
    return;
  }
  listenersStarted = true;

  purchaseUpdatedListener(async (purchase) => {
    if (purchase.productId !== SUPPORTER_PRODUCT_ID) {
      return;
    }
    await verifyAndFinishPurchase(purchase, onPurchaseVerified);
  });

  purchaseErrorListener(() => {
    // Hatalar ekran tarafında requestPurchase promise'i üzerinden de gelir.
  });
}

export type SupporterProduct = {
  productId: string;
  title: string;
  description: string;
  displayPrice: string;
  currency: string;
};

export async function fetchSupporterProduct(): Promise<Result<SupporterProduct>> {
  const connected = await ensureIapConnection();
  if (!connected) {
    return fail(appError('network', 'Mağazaya bağlanılamadı. Bağlantını kontrol edip tekrar dene.'));
  }
  const products = await fetchProducts({ skus: [SUPPORTER_PRODUCT_ID], type: 'subs' }).catch(
    () => [],
  );
  const product = products?.[0];
  if (!product) {
    return fail(appError('not_found', 'Abonelik ürünü henüz mağazada tanımlı değil.'));
  }
  const offerPrice = product.subscriptionOffers?.[0]?.displayPrice;
  const displayPrice = product.displayPrice || offerPrice || '109,99 TL';
  return ok({
    productId: product.id,
    title: product.title,
    description: product.description,
    displayPrice: String(displayPrice),
    currency: 'currency' in product && product.currency ? String(product.currency) : 'TRY',
  });
}

/** Satın alma akışını başlatır; sonuç purchaseUpdatedListener üzerinden gelir. */
export async function buySupporterSubscription(): Promise<Result<null>> {
  const connected = await ensureIapConnection();
  if (!connected) {
    return fail(appError('network', 'Mağazaya bağlanılamadı.'));
  }
  const products = await fetchProducts({ skus: [SUPPORTER_PRODUCT_ID], type: 'subs' }).catch(
    () => [],
  );
  const product = products?.[0];
  if (!product) {
    return fail(appError('not_found', 'Abonelik ürünü mağazada bulunamadı.'));
  }

  try {
    if (Platform.OS === 'ios') {
      await requestPurchase({
        request: { apple: { sku: SUPPORTER_PRODUCT_ID } },
        type: 'subs',
      });
    } else {
      const offers = product.subscriptionOffers;
      const offerToken = offers?.[0]?.offerTokenAndroid ?? undefined;
      await requestPurchase({
        request: {
          google: {
            skus: [SUPPORTER_PRODUCT_ID],
            ...(offerToken ? { subscriptionOffers: [{ sku: SUPPORTER_PRODUCT_ID, offerToken }] } : {}),
          },
        },
        type: 'subs',
      });
    }
    return ok(null);
  } catch (error) {
    return fail(mapPurchaseError(error as PurchaseError));
  }
}

/** Restore Purchases: mağazadaki aktif aboneliği sunucuya yeniden doğrulatır. */
export async function restoreSupporterPurchases(
  onDone?: () => void,
): Promise<Result<{ restored: boolean }>> {
  const connected = await ensureIapConnection();
  if (!connected) {
    return fail(appError('network', 'Mağazaya bağlanılamadı.'));
  }
  await restorePurchases().catch(() => undefined);
  const purchases = await getAvailablePurchases().catch(() => [] as Purchase[]);
  const own = (purchases ?? []).filter(
    (p) => p.productId === SUPPORTER_PRODUCT_ID && p.purchaseState === 'purchased',
  );
  let restored = false;
  for (const purchase of own) {
    const result = await verifyAndFinishPurchase(purchase, onDone);
    if (result.ok) {
      restored = true;
    }
  }
  return ok({ restored });
}

export async function disconnectIap() {
  if (!connectionOpen) {
    return;
  }
  connectionOpen = false;
  await endConnection().catch(() => undefined);
}
