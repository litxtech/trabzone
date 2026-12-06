import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

/**
 * Cüzdan/kazanç: `account_statement` RPC'si pazar, emlak ve yolculuk
 * dikeylerindeki tamamlanmış işlemleri tek listede birleştirir.
 */

export type WalletEntryKind =
  | 'market_sale'
  | 'market_purchase'
  | 'ride_earning'
  | 'ride_spend'
  | 'realestate_sale';

export type WalletEntry = {
  id: string;
  kind: WalletEntryKind;
  direction: 'in' | 'out';
  title: string;
  subtitle: string;
  amount_cents: number;
  gross_cents: number;
  commission_cents: number;
  currency: string;
  status: string;
  occurred_at: string;
  ref_id: string;
};

export const WALLET_KIND_LABEL: Record<WalletEntryKind, string> = {
  market_sale: 'Pazar satışı',
  market_purchase: 'Pazar alışverişi',
  ride_earning: 'Yolculuk kazancı',
  ride_spend: 'Yolculuk ödemesi',
  realestate_sale: 'Emlak satışı',
};

export const WALLET_KIND_ICON: Record<WalletEntryKind, string> = {
  market_sale: 'pricetag-outline',
  market_purchase: 'bag-handle-outline',
  ride_earning: 'car-outline',
  ride_spend: 'car-outline',
  realestate_sale: 'home-outline',
};

export type WalletTotals = {
  incomeCents: number;
  expenseCents: number;
  monthIncomeCents: number;
  monthExpenseCents: number;
};

export function summarizeWallet(entries: WalletEntry[]): WalletTotals {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const totals: WalletTotals = {
    incomeCents: 0,
    expenseCents: 0,
    monthIncomeCents: 0,
    monthExpenseCents: 0,
  };
  for (const entry of entries) {
    const at = new Date(entry.occurred_at);
    if (entry.direction === 'in') {
      totals.incomeCents += entry.amount_cents;
      if (at >= monthStart) totals.monthIncomeCents += entry.amount_cents;
    } else {
      totals.expenseCents += entry.amount_cents;
      if (at >= monthStart) totals.monthExpenseCents += entry.amount_cents;
    }
  }
  return totals;
}

export function summarizeWalletByKind(entries: WalletEntry[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const entry of entries) {
    if (entry.direction !== 'in') continue;
    const key =
      entry.kind === 'ride_earning'
        ? 'ride'
        : entry.kind === 'realestate_sale'
          ? 'realestate'
          : 'market';
    map.set(key, (map.get(key) ?? 0) + entry.amount_cents);
  }
  return map;
}

export async function fetchAccountStatement(): Promise<Result<WalletEntry[]>> {
  const { data, error } = await supabase.rpc('account_statement');
  if (error) {
    return fail(rpcError(error));
  }
  const entries = ((data as { entries?: WalletEntry[] } | null)?.entries ?? []).map((entry) => ({
    ...entry,
    amount_cents: Number(entry.amount_cents),
    gross_cents: Number(entry.gross_cents),
    commission_cents: Number(entry.commission_cents),
  }));
  return ok(entries);
}
