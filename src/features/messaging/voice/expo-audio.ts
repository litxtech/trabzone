import { useState } from 'react';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type ExpoAudioModule = typeof import('expo-audio');

let cached: ExpoAudioModule | null | undefined;

/**
 * `expo-audio` native modülü yoksa (eski dev-client build'i) JS tarafının
 * `requireNativeModule('ExpoAudio')` çağrısı tüm uygulamayı çökertir. Kamera
 * ile aynı desen: modül tembel yüklenir, yoksa sesli mesaj özellikleri
 * pasif kalır ama uygulama açılır.
 */
export function expoAudioModule(): ExpoAudioModule | null {
  if (cached !== undefined) {
    return cached;
  }
  try {
    if (!requireOptionalNativeModule('ExpoAudio')) {
      cached = null;
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('expo-audio') as ExpoAudioModule;
  } catch {
    cached = null;
  }
  return cached;
}

export function useExpoAudioModule(): ExpoAudioModule | null {
  const [mod] = useState(() => expoAudioModule());
  return mod;
}
