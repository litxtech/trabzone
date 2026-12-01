import { forwardRef, useCallback, useEffect, useImperativeHandle } from 'react';
import { Platform } from 'react-native';

import {
  INITIAL_LIVE_MEDIA_STATE,
  type LiveMediaHandle,
  type LiveMediaProps,
  type LiveMediaState,
} from './live-media-types';

type LiveKitLiveRoomModule = typeof import('./LiveRoomMedia.livekit');

const UNAVAILABLE_MESSAGE =
  'Canlı yayın bu derlemede desteklenmiyor. Kamera ve mikrofon için development build (expo-dev-client) gerekiyor.';

/**
 * Native canlı yayın katmanını tembel ve güvenli biçimde yükler.
 *
 * `@livekit/react-native` native WebRTC köprüsünü modül değerlendirilirken
 * kurar ve derlemede native modül yoksa (Expo Go, web) senkron olarak
 * fırlatır; statik import bundle'ı çökertir. Senkron `require` fırlatmayı
 * yakalanabilir kılar, yoksa bilgilendirici geri düşüş gösterilir.
 */
let livekitModule: LiveKitLiveRoomModule | null | undefined;

function loadLiveKitLiveRoom(): LiveKitLiveRoomModule | null {
  if (Platform.OS === 'web') {
    return null;
  }
  if (livekitModule !== undefined) {
    return livekitModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- native modul yoksa statik import bundle'i cokertiyor
    livekitModule = require('./LiveRoomMedia.livekit') as LiveKitLiveRoomModule;
  } catch {
    if (__DEV__) {
      console.warn(
        '[LiveRoomMedia] @livekit/react-native yuklenemedi; canli yayin bu derlemede devre disi. Development build (expo-dev-client) gerekiyor.',
      );
    }
    livekitModule = null;
  }
  return livekitModule;
}

export const LiveRoomMedia = forwardRef<LiveMediaHandle, LiveMediaProps>(function LiveRoomMedia(
  props,
  ref,
) {
  const livekit = loadLiveKitLiveRoom();
  if (livekit) {
    const LiveKitLiveRoom = livekit.LiveRoomMedia;
    return <LiveKitLiveRoom {...props} ref={ref} />;
  }
  return <UnsupportedLiveRoomMedia {...props} ref={ref} />;
});

/** Native WebRTC derlemede yokken kullanılan geri düşüş. */
const UnsupportedLiveRoomMedia = forwardRef<LiveMediaHandle, LiveMediaProps>(
  function UnsupportedLiveRoomMedia({ onStateChange }, ref) {
    const handleState = useCallback(
      (next: LiveMediaState) => {
        onStateChange(next);
      },
      [onStateChange],
    );

    useEffect(() => {
      handleState({
        ...INITIAL_LIVE_MEDIA_STATE,
        micEnabled: false,
        cameraEnabled: false,
        error: UNAVAILABLE_MESSAGE,
      });
    }, [handleState]);

    useImperativeHandle(
      ref,
      () => ({
        setMicrophoneEnabled: async () => undefined,
        setCameraEnabled: async () => undefined,
        switchCamera: async () => undefined,
        disconnect: async () => undefined,
      }),
      [],
    );

    return null;
  },
);
