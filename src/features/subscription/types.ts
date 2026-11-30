export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'expired'
  | 'canceled'
  | 'payment_pending'
  | 'refunded';

export type MemberType = 'trial' | 'supporter' | 'canceled_active' | 'none';

export type SubscriptionPayment = {
  id: string;
  amount_cents: number;
  currency: string;
  status: string;
  platform: string | null;
  is_renewal: boolean;
  paid_at: string | null;
  created_at: string;
};

export type SubscriptionInfo = {
  id: string;
  plan: string;
  status: string;
  platform: string | null;
  product_id: string | null;
  auto_renew: boolean;
  started_at: string | null;
  current_period_end: string | null;
  canceled_at: string | null;
  last_verified_at: string | null;
};

/** Kullanıcının tüm mağaza abonelik kayıtları (en yeniden eskiye, max 10). */
export type SubscriptionHistoryItem = {
  id: string;
  status: string;
  platform: string | null;
  product_id: string | null;
  auto_renew: boolean;
  started_at: string | null;
  current_period_end: string | null;
  canceled_at: string | null;
  created_at: string;
};

export type SupporterStatus = {
  status: SubscriptionStatus;
  member_type: MemberType;
  is_supporter: boolean;
  is_trial: boolean;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  trial_days_left: number | null;
  supporter_expires_at: string | null;
  subscription: SubscriptionInfo | null;
  payments: SubscriptionPayment[];
  subscriptions?: SubscriptionHistoryItem[];
};

/** Mağaza tarafındaki aylık ürün kimliği — App Store Connect / Play Console'da aynı tanımlanır. */
export const SUPPORTER_PRODUCT_ID = 'trabzone_destekci_monthly';
export const SUPPORTER_PRICE_LABEL = '109,99 TL';
export const SUPPORTER_PRICE_PER_MONTH = '109,99 TL / ay';
export const TRIAL_DAYS = 14;
