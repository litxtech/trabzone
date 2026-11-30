import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

import type { SupporterStatus } from './types';

export async function fetchMySupporterStatus(): Promise<Result<SupporterStatus | null>> {
  const { data, error } = await supabase.rpc('supporter_my_status');
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as SupporterStatus | null) ?? null);
}

export type VerifiedPurchasePayload = {
  platform: 'ios' | 'android';
  product_id: string;
  transaction_id: string;
  original_transaction_id: string | null;
  environment: string | null;
  expires_at: string | null;
  status: 'active' | 'expired' | 'refunded' | 'payment_pending' | 'canceled';
  auto_renew: boolean;
  amount_cents: number;
  currency: string;
  purchased_at: string | null;
};

/**
 * Mağaza satın alımını sunucuya doğrulatır. Edge function mağaza API'siyle
 * teyit eder ve premium_subscriptions kaydını günceller.
 */
export async function verifyPurchaseWithServer(
  payload: VerifiedPurchasePayload,
): Promise<Result<{ is_supporter: boolean; status: string }>> {
  const { data, error } = await supabase.functions.invoke('subscription-verify', {
    body: payload,
  });
  if (error) {
    return fail(appError('unknown', 'Satın alma doğrulanamadı. Bağlantını kontrol edip tekrar dene.'));
  }
  const body = data as { ok?: boolean; is_supporter?: boolean; status?: string; error?: string } | null;
  if (!body?.ok) {
    return fail(appError('unknown', body?.error ?? 'Satın alma doğrulanamadı.'));
  }
  return ok({ is_supporter: Boolean(body.is_supporter), status: String(body.status ?? '') });
}
