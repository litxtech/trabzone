import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type ThemeMode = 'system' | 'light' | 'dark';

type SettingsState = {
  themeMode: ThemeMode;
  hapticsEnabled: boolean;
  setThemeMode: (mode: ThemeMode) => void;
  setHapticsEnabled: (enabled: boolean) => void;
};

type PersistedSettings = {
  themeMode?: ThemeMode;
  hapticsEnabled?: boolean;
};

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      // Varsayılan sistem takibidir: telefon koyuysa uygulama koyu, açıksa
      // açık olur ve telefon ayarı değiştikçe uygulama da değişir. Kullanıcı
      // Görünüm ekranından Açık/Koyu seçerse o tercih kalıcıdır; tekrar
      // değiştirene kadar sistem onu ezmez.
      themeMode: 'system',
      hapticsEnabled: true,
      setThemeMode: (themeMode) => set({ themeMode }),
      setHapticsEnabled: (hapticsEnabled) => set({ hapticsEnabled }),
    }),
    {
      name: 'trabzone.settings.v1',
      version: 2,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: ({ themeMode, hapticsEnabled }) => ({ themeMode, hapticsEnabled }),
      migrate: (persisted, version) => {
        const state = (persisted ?? {}) as PersistedSettings;
        // v1'de varsayılan 'light' sabit yazılıyordu; sistem takibine
        // geçişte bu değeri seçmemiş sayıp 'system'e taşıyoruz. 'dark'
        // seçimi bilinçli bir tercihti, korunur.
        const themeMode =
          version < 2 && state.themeMode === 'light'
            ? 'system'
            : (state.themeMode ?? 'system');
        return {
          themeMode: themeMode as ThemeMode,
          hapticsEnabled: state.hapticsEnabled ?? true,
        };
      },
    },
  ),
);
