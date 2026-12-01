import { forwardRef, useCallback, useEffect, useImperativeHandle } from 'react';
import { Platform } from 'react-native';

import {
  INITIAL_AUDIO_ROOM_MEDIA_STATE,
  type AudioRoomMediaHandle,
  type AudioRoomMediaProps,
  type AudioRoomMediaState,
} from './audio-media-types';

type AudioRoomMediaModule = typeof import('./AudioRoomMedia.livekit');

const UNAVAILABLE_MESSAGE =
  'Ses odaları bu derlemede desteklenmiyor. Mikrofon için development build (expo-dev-client) gerekiyor.';

/**
 * Native ses katmanını tembel ve güvenli biçimde yükler — LiveRoomMedia
 * ile aynı koruma: native WebRTC modülü yoksa (Expo Go / web) statik
 * import bundle'ı çökertmesin diye senkron require + try/catch.
 */
let livekitModule: AudioRoomMediaModule | null | undefined;

function loadLiveKitAudioRoom(): AudioRoomMediaModule | null {
  if (Platform.OS === 'web') {
    return null;
  }
  if (livekitModule !== undefined) {
    return livekitModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- native modul yoksa statik import bundle'i cokertiyor
    livekitModule = require('./AudioRoomMedia.livekit') as AudioRoomMediaModule;
  } catch {
    if (__DEV__) {
      console.warn(
        '[AudioRoomMedia] @livekit/react-native yuklenemedi; ses odasi bu derlemede devre disi. Development build (expo-dev-client) gerekiyor.',
      );
    }
    livekitModule = null;
  }
  return livekitModule;
}

export const AudioRoomMedia = forwardRef<AudioRoomMediaHandle, AudioRoomMediaProps>(
  function AudioRoomMedia(props, ref) {
    const livekit = loadLiveKitAudioRoom();
    if (livekit) {
      const LiveKitAudioRoom = livekit.AudioRoomMedia;
      return <LiveKitAudioRoom {...props} ref={ref} />;
    }
    return <UnsupportedAudioRoomMedia {...props} ref={ref} />;
  },
);

/** Native WebRTC derlemede yokken kullanılan geri düşüş. */
const UnsupportedAudioRoomMedia = forwardRef<AudioRoomMediaHandle, AudioRoomMediaProps>(
  function UnsupportedAudioRoomMedia({ onStateChange }, ref) {
    const handleState = useCallback(
      (next: AudioRoomMediaState) => {
        onStateChange(next);
      },
      [onStateChange],
    );

    useEffect(() => {
      handleState({
        ...INITIAL_AUDIO_ROOM_MEDIA_STATE,
        error: UNAVAILABLE_MESSAGE,
      });
    }, [handleState]);

    useImperativeHandle(
      ref,
      () => ({
        setMicrophoneEnabled: async () => undefined,
        setAudioQuality: async () => undefined,
        disconnect: async () => undefined,
      }),
      [],
    );

    return null;
  },
);
