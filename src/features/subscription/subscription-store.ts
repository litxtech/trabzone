import { create } from 'zustand';

import { fetchMySupporterStatus } from './subscription-service';
import type { SupporterStatus } from './types';

type SubscriptionState = {
  status: SupporterStatus | null;
  loaded: boolean;
  loading: boolean;
  /** Sunucunun subscription_required döndürdüğü son istek — gate ekranını açar. */
  gateVisible: boolean;
  /** Bu oturumda bitiş ekranı bir kez gösterildi mi (deneme/üyelik bitiş anı). */
  expiredPromptedKey: string | null;
  markExpiredPrompted: (key: string) => void;
  /** `subscription.enabled` bayrağı; kapalıyken kapı asla açılmaz. */
  featureEnabled: boolean;
  setFeatureEnabled: (enabled: boolean) => void;
  refresh: () => Promise<void>;
  setStatus: (status: SupporterStatus | null) => void;
  openGate: () => void;
  closeGate: () => void;
};

let refreshPromise: Promise<void> | null = null;

export const useSubscriptionStore = create<SubscriptionState>()((set, get) => ({
  status: null,
  loaded: false,
  loading: false,
  gateVisible: false,
  expiredPromptedKey: null,
  markExpiredPrompted: (key) => set({ expiredPromptedKey: key }),
  featureEnabled: true,
  setFeatureEnabled: (enabled) => set({ featureEnabled: enabled }),

  refresh: async () => {
    if (refreshPromise) {
      return refreshPromise;
    }
    set({ loading: true });
    refreshPromise = (async () => {
      try {
        const result = await fetchMySupporterStatus();
        if (result.ok) {
          set({ status: result.data, loaded: true });
        } else {
          set({ loaded: true });
        }
      } finally {
        set({ loading: false });
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  },

  setStatus: (status) => set({ status, loaded: true }),
  openGate: () => {
    if (get().featureEnabled) {
      set({ gateVisible: true });
    }
  },
  closeGate: () => set({ gateVisible: false }),
}));

/** Kısa yol: kullanıcı şu an tam yetkili mi (deneme veya aktif abonelik)? */
export function selectIsEntitled(state: SubscriptionState): boolean {
  return Boolean(state.status?.is_supporter);
}

export const useIsEntitled = () => useSubscriptionStore(selectIsEntitled);
