import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { KonseyFloorStatus, KonseyNotice } from './types';

/**
 * KONSEY durumu iki katmandır:
 *
 *  - `useKonseyPrefs` (kalıcı): görünürlük ve ses tercihleri. Gizleme
 *    AsyncStorage'a yazılır; katılım ve mikrofon bundan bağımsızdır —
 *    Konsey'i gizlemek topluluktan ayrılmaz, sesi kapatmak animasyonu kaldırmaz.
 *  - `useKonseySession` (bellek içi): bağlantı/söz hakkı/bildirim durumu.
 */

type KonseyPrefs = {
  /** Akıştaki KONSEY alanını gizle (ana menüden geri açılır). */
  hidden: boolean;
  /** "Sesi kapat": ses aboneliği kapalı, animasyonlar görünür. */
  deafened: boolean;
  /** "Konuşan önceliği": ilk söz alan tam ses, diğerleri kısılır. */
  duckEnabled: boolean;
  /** Öncelikli olmayan konuşmacıların seviyesi (0–1). */
  duckLevel: number;
  /** Tüm konsey seslerinin ana seviyesi (0–1). */
  masterVolume: number;
  /** Seçili ses çıkışı (native/livekit deviceId); null → otomatik. */
  outputId: string | null;
  setHidden: (hidden: boolean) => void;
  setDeafened: (deafened: boolean) => void;
  setDuckEnabled: (enabled: boolean) => void;
  setDuckLevel: (level: number) => void;
  setMasterVolume: (volume: number) => void;
  setOutputId: (outputId: string | null) => void;
};

export const useKonseyPrefs = create<KonseyPrefs>()(
  persist(
    (set) => ({
      hidden: false,
      deafened: false,
      duckEnabled: true,
      duckLevel: 0.35,
      masterVolume: 1,
      outputId: null,
      setHidden: (hidden) => set({ hidden }),
      setDeafened: (deafened) => set({ deafened }),
      setDuckEnabled: (enabled) => set({ duckEnabled: enabled }),
      setDuckLevel: (level) =>
        set({ duckLevel: Math.min(1, Math.max(0, level)) }),
      setMasterVolume: (volume) =>
        set({ masterVolume: Math.min(1, Math.max(0, volume)) }),
      setOutputId: (outputId) => set({ outputId }),
    }),
    {
      name: 'trabzone.konsey.v1',
      storage: createJSONStorage(() => AsyncStorage),
      // Eski sürümlerde yeni ses tercihleri yoktu — varsayılanlarla kaynaşır.
      merge: (persisted, current) => ({ ...current, ...(persisted as object) }),
    },
  ),
);

export type KonseySessionStatus = 'idle' | 'joining' | 'joined' | 'leaving';

type KonseySessionState = {
  status: KonseySessionStatus;
  /** 'joining' sebebi sessiz otomatik yeniden bağlanma ise true —
      UI "Katılınıyor" yerine "Bağlanıyor" gösterir (üye zaten kayıtlı). */
  resuming: boolean;
  /** Basılı tut & konuş söz durumu. */
  floor: KonseyFloorStatus;
  /** Mikrofon şu an yayında mı? */
  micLive: boolean;
  /** Token 'speak' banı ile geldiyse mikrofon hiç açılamaz. */
  canPublish: boolean;
  /** Bağlantı hatası — kullanıcıya gösterilir. */
  error: string | null;
  notice: KonseyNotice | null;
  setSession: (patch: Partial<Omit<KonseySessionState, 'notice' | 'setSession' | 'showNotice' | 'clearNotice'>>) => void;
  showNotice: (text: string, tone?: KonseyNotice['tone']) => void;
  clearNotice: () => void;
};

let noticeSeq = 0;

export const useKonseySession = create<KonseySessionState>()((set) => ({
  status: 'idle',
  resuming: false,
  floor: 'idle',
  micLive: false,
  canPublish: true,
  error: null,
  notice: null,
  setSession: (patch) => set(patch),
  showNotice: (text, tone = 'info') => set({ notice: { id: ++noticeSeq, text, tone } }),
  clearNotice: () => set({ notice: null }),
}));
