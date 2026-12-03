import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { ShareJob, ShareNotice, ShareStatus } from './share-types';

export type { ShareJob };

type ShareCenterState = {
  jobs: ShareJob[];
  /** Kısa ekran üstü bildirim (Paylaşım yayınlandı vb.); kalıcı değildir. */
  notice: ShareNotice | null;
  upsertJob: (job: ShareJob) => void;
  patchJob: (id: string, patch: Partial<ShareJob>) => void;
  removeJob: (id: string) => void;
  /** Bitmiş (yayınlanmış/iptal) kayıtların tamamını temizler. */
  clearFinished: () => void;
  showNotice: (text: string, tone?: ShareNotice['tone']) => void;
  clearNotice: () => void;
};

const MAX_KEPT_JOBS = 40;

let noticeSeq = 0;

export const useShareCenter = create<ShareCenterState>()(
  persist(
    (set) => ({
      jobs: [],
      notice: null,

      upsertJob: (job) =>
        set((state) => {
          const index = state.jobs.findIndex((item) => item.id === job.id);
          const jobs =
            index >= 0
              ? state.jobs.map((item) => (item.id === job.id ? job : item))
              : [job, ...state.jobs];
          // Eskileri budar: en yeni MAX_KEPT_JOBS kayıt kalır.
          return { jobs: jobs.slice(0, MAX_KEPT_JOBS) };
        }),

      patchJob: (id, patch) =>
        set((state) => ({
          jobs: state.jobs.map((item) =>
            item.id === id ? { ...item, ...patch, updatedAt: Date.now() } : item,
          ),
        })),

      removeJob: (id) =>
        set((state) => ({ jobs: state.jobs.filter((item) => item.id !== id) })),

      clearFinished: () =>
        set((state) => ({
          jobs: state.jobs.filter(
            (item) => item.status !== 'published' && item.status !== 'cancelled',
          ),
        })),

      showNotice: (text, tone = 'info') =>
        set({ notice: { id: ++noticeSeq, text, tone } }),

      clearNotice: () => set({ notice: null }),
    }),
    {
      name: 'trabzone.share-center.v1',
      storage: createJSONStorage(() => AsyncStorage),
      // Bildirim baloncuğu kalıcı değildir.
      partialize: (state) => ({ jobs: state.jobs }),
    },
  ),
);

/** Sunucuya/isteme özel durum filtresi. */
export function selectJobsByStatus(statuses: ShareStatus[]) {
  const wanted = new Set(statuses);
  return (state: ShareCenterState) => state.jobs.filter((job) => wanted.has(job.status));
}
