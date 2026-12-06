import { useCallback, useState } from 'react';
import { Platform } from 'react-native';

import { konseyAudio } from '@/features/konsey/audio/konsey-audio';
import { releaseTempFile } from '@/features/media/local-file';

import { useExpoAudioModule, type ExpoAudioModule } from '../voice/expo-audio';

export type VoiceRecordingResult = {
  uri: string;
  durationMs: number;
  size: number | null;
  mime: string;
};

export type VoiceRecorderState = {
  /** Kayıt cihazı meşgul mü (izin + hazırlık + kayıt). */
  busy: boolean;
  isRecording: boolean;
  durationMs: number;
  /** -160..0 arası anlık ses seviyesi (varsa). */
  metering: number | null;
  start: () => Promise<boolean>;
  stop: () => Promise<VoiceRecordingResult | null>;
  /** Kaydı çöpe atar ve geçici dosyayı siler. */
  cancel: () => Promise<void>;
};

const DISABLED: VoiceRecorderState = {
  busy: false,
  isRecording: false,
  durationMs: 0,
  metering: null,
  start: async () => false,
  stop: async () => null,
  cancel: async () => undefined,
};

/** Sesli mesaj için en fazla kayıt süresi (5 dk — depolama/UX sınırı). */
const MAX_RECORDING_SECONDS = 300;
/** Bundan kısa kayıtlar "kazara dokunuş" sayılıp gönderilmez. */
export const MIN_VOICE_DURATION_MS = 600;

/**
 * WhatsApp tarzı bas-konuş kayıt akışı. `expo-audio` native modülü yoksa
 * (eski dev-client) tüm işlemler sessizce başarısız olur; ekran çökmz.
 */
export function useVoiceRecorder(): VoiceRecorderState {
  const audio = useExpoAudioModule();
  // Modül kullanılabilirliği oturum boyunca sabittir; kanca çağrısı kararlı.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return audio ? useVoiceRecorderNative(audio) : DISABLED;
}

function useVoiceRecorderNative(audio: ExpoAudioModule): VoiceRecorderState {
  const { useAudioRecorder, useAudioRecorderState, RecordingPresets, setAudioModeAsync } = audio;

  const options = {
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
    // Sesli mesaj mono + düşük bitratedir: 15 dk ≈ 7 MB yerine ~60 MB olurdu.
    numberOfChannels: 1,
    bitRate: 64000,
  };
  const recorder = useAudioRecorder(options);
  const state = useAudioRecorderState(recorder);
  const [busy, setBusy] = useState(false);

  const start = useCallback(async () => {
    setBusy(true);
    try {
      const permission = await audio.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        return false;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync();
      recorder.record({ forDuration: MAX_RECORDING_SECONDS });
      return true;
    } catch {
      return false;
    } finally {
      setBusy(false);
    }
  }, [audio, recorder, setAudioModeAsync]);

  const stop = useCallback(async (): Promise<VoiceRecordingResult | null> => {
    try {
      await recorder.stop();
    } catch {
      // Durdurma hatası dosyayı geçersiz kılmaz; uri varsa yine de döneriz.
    }
    // Kayıt için yapılan ses modu sıfırlaması konsey oda sesini ezer —
    // oturum açıksa profil geri kurulur.
    void konseyAudio.reassertAudioProfile();
    const uri = recorder.uri ?? state.url;
    const durationMs = Math.max(0, Math.round(state.durationMillis));
    const size = state.fileSize > 0 ? state.fileSize : null;
    if (!uri) {
      return null;
    }
    return {
      uri,
      durationMs,
      size,
      // Web MediaRecorder webm/opus üretir; native taraf .m4a (AAC).
      mime: Platform.OS === 'web' ? 'audio/webm' : 'audio/mp4',
    };
  }, [recorder, state.durationMillis, state.fileSize, state.url]);

  const cancel = useCallback(async () => {
    try {
      if (recorder.isRecording || state.isRecording) {
        await recorder.stop();
      }
    } catch {
      // Dosya silme yine de denenir.
    }
    void konseyAudio.reassertAudioProfile();
    const uri = recorder.uri ?? state.url;
    if (uri) {
      void releaseTempFile(uri);
    }
  }, [recorder, state.isRecording, state.url]);

  return {
    busy,
    isRecording: state.isRecording,
    durationMs: state.durationMillis,
    metering: typeof state.metering === 'number' ? state.metering : null,
    start,
    stop,
    cancel,
  };
}
