import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

import { expoAudioModule } from '../messaging/voice/expo-audio';

export type CallKind = 'audio' | 'video';

type CameraModule = typeof import('expo-camera');

let cachedCamera: CameraModule | null | undefined;

/**
 * `expo-camera` da `expo-audio` gibi native modülü olmayan build'lerde
 * (eski dev-client, web) require anında uygulamayı çökertir; tembel yüklenir.
 */
function cameraModule(): CameraModule | null {
  if (cachedCamera !== undefined) {
    return cachedCamera;
  }
  try {
    if (!requireOptionalNativeModule('ExpoCamera')) {
      cachedCamera = null;
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedCamera = require('expo-camera') as CameraModule;
  } catch {
    cachedCamera = null;
  }
  return cachedCamera;
}

/**
 * Arama için gereken izinler: sesli aramada yalnızca mikrofon, görüntülü
 * aramada mikrofon + kamera. Web'de ve native modülü eksik build'lerde
 * tarayıcı/sistem izinleri akış içinde istenir; burada kart gösterilmez.
 */
export async function callPermissionsGranted(kind: CallKind): Promise<boolean> {
  if (Platform.OS === 'web') {
    return true;
  }
  const audio = expoAudioModule();
  const camera = kind === 'video' ? cameraModule() : null;
  if (!audio && kind === 'audio') {
    return true;
  }
  if (kind === 'video' && (!audio || !camera)) {
    return true;
  }

  const mic = await audio!.getRecordingPermissionsAsync();
  if (!mic.granted) {
    return false;
  }
  if (kind !== 'video') {
    return true;
  }
  const cam = await camera!.Camera.getCameraPermissionsAsync();
  return cam.granted;
}

export type CallPermissionRequestResult = {
  granted: boolean;
  /** Kullanıcı bir daha sorulamayacak kadar reddettiyse true. */
  canAskAgain: boolean;
};

/** Eksik izinleri tek tek ister; ilk reddedilen izinle durur. */
export async function requestCallPermissions(kind: CallKind): Promise<CallPermissionRequestResult> {
  if (Platform.OS === 'web') {
    return { granted: true, canAskAgain: true };
  }
  const audio = expoAudioModule();
  const camera = kind === 'video' ? cameraModule() : null;
  if (!audio || (kind === 'video' && !camera)) {
    return { granted: true, canAskAgain: true };
  }

  const mic = await audio.getRecordingPermissionsAsync();
  const micResponse = mic.granted ? mic : await audio.requestRecordingPermissionsAsync();
  if (!micResponse.granted) {
    return { granted: false, canAskAgain: micResponse.canAskAgain };
  }

  if (kind !== 'video') {
    return { granted: true, canAskAgain: true };
  }

  const cam = await camera!.Camera.getCameraPermissionsAsync();
  const cameraResponse = cam.granted
    ? cam
    : await camera!.Camera.requestCameraPermissionsAsync();
  return { granted: cameraResponse.granted, canAskAgain: cameraResponse.canAskAgain };
}
