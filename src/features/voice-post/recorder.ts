import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { konseyAudio } from '@/features/konsey/audio/konsey-audio';
import { releaseTempFile } from '@/features/media/local-file';
import {
  useExpoAudioModule,
  type ExpoAudioModule,
} from '@/features/messaging/voice/expo-audio';

export type VoicePostPhase = 'idle' | 'recording' | 'paused';

export type VoicePostTake = {
  uri: string;
  durationMs: number;
  size: number | null;
  mime: string;
  /** 0..1 normalize tepe değerleri; akış kartındaki dalga biçimi. */
  peaks: number[];
};

export type VoicePostRecorderState = {
  available: boolean;
  phase: VoicePostPhase;
  /** Anlık kayıt süresi (ms); duraklatmada donar. */
  durationMs: number;
  /** -160..0 arası anlık ses seviyesi (varsa). */
  metering: number | null;
  /** Kayıt ekranındaki canlı dalga biçimi (0..1, ~56 bar). */
  livePeaks: number[];
  /** Hazır kayıt; faz 'idle' döndüğünde dolu olur. */
  take: VoicePostTake | null;
  /** Son tamamlanan kaydın üstüne yazılmasını engellemek için artan sayaç. */
  takeId: number;
  start: (stillHeld?: () => boolean) => Promise<boolean>;
  togglePause: () => void;
  finish: () => Promise<VoicePostTake | null>;
  discard: () => Promise<void>;
  clearTake: () => void;
};

/** Sesli gönderi için en fazla kayıt süresi (5 dk). */
export const VOICE_POST_MAX_SECONDS = 300;
/** Akış kartında saklanan dalga biçimi çözünürlüğü. */
export const VOICE_POST_PEAKS = 56;
const MIN_SAMPLE_GAP_MS = 90;

const DISABLED: VoicePostRecorderState = {
  available: false,
  phase: 'idle',
  durationMs: 0,
  metering: null,
  livePeaks: [],
  take: null,
  takeId: 0,
  start: async () => false,
  togglePause: () => undefined,
  finish: async () => null,
  discard: async () => undefined,
  clearTake: () => undefined,
};

/** dBFS ölçümünü 0..1 seviyeye çevirir; sessizlikte küçük taban değeri. */
function levelFromMetering(metering: number): number {
  const level = (metering + 55) / 55;
  return Math.min(1, Math.max(0.08, level));
}

/**
 * Ham örnekleri `VOICE_POST_PEAKS` bölmeye indirger; her bölmede tepe
 * değeri korunur (dalga biçimi canlı görünür kalır).
 */
export function resamplePeaks(samples: number[], count = VOICE_POST_PEAKS): number[] {
  if (samples.length === 0) {
    return [];
  }
  const out = new Array<number>(count).fill(0);
  const per = samples.length / count;
  for (let i = 0; i < count; i += 1) {
    const start = Math.floor(i * per);
    const end = Math.min(samples.length, Math.max(start + 1, Math.ceil((i + 1) * per)));
    let peak = 0;
    for (let j = start; j < end; j += 1) {
      const value = samples[j] ?? 0;
      if (value > peak) {
        peak = value;
      }
    }
    out[i] = peak;
  }
  return out;
}

/**
 * Sesli gönderi kaydı. `use-voice-recorder` (sohbet) ile aynı expo-audio
 * altyapısını kullanır; farkı duraklat/devam ve tepe toplama desteğidir.
 * Native modül yoksa tüm işlemler sessizce başarısız olur.
 */
export function useVoicePostRecorder(): VoicePostRecorderState {
  const audio = useExpoAudioModule();
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return audio ? useVoicePostRecorderNative(audio) : DISABLED;
}

function useVoicePostRecorderNative(audio: ExpoAudioModule): VoicePostRecorderState {
  const { useAudioRecorder, useAudioRecorderState, RecordingPresets, setAudioModeAsync } = audio;

  const options = {
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
    // Sesli gönderi mono + düşük bitratedir: 5 dk ≈ 2.4 MB.
    numberOfChannels: 1,
    bitRate: 64000,
  };
  const recorder = useAudioRecorder(options);
  const state = useAudioRecorderState(recorder);

  const [phase, setPhase] = useState<VoicePostPhase>('idle');
  const [take, setTake] = useState<VoicePostTake | null>(null);
  const [takeId, setTakeId] = useState(0);
  const [livePeaks, setLivePeaks] = useState<number[]>([]);

  const samplesRef = useRef<number[]>([]);
  const lastSampleAtRef = useRef(0);
  const phaseRef = useRef(phase);
  const takeRef = useRef(take);
  const wasRecordingRef = useRef(false);
  const finishing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    phaseRef.current = phase;
    takeRef.current = take;
  });

  // Ses seviyesi örneklerini zaman aralıklı topla; duraklatmada state
  // güncellenmediği için örnekler doğal olarak durur.
  useEffect(() => {
    const metering = state.metering;
    if (phase !== 'recording' || metering === undefined || metering === null) {
      return;
    }
    const now = Date.now();
    if (now - lastSampleAtRef.current < MIN_SAMPLE_GAP_MS) {
      return;
    }
    lastSampleAtRef.current = now;
    samplesRef.current.push(levelFromMetering(metering));
    // 5 dk kayıtta ~2000 örnek; güvenlik üst sınırı.
    if (samplesRef.current.length > 4000) {
      samplesRef.current.splice(0, samplesRef.current.length - 4000);
    }
    // The live meter shows recent samples; the saved waveform covers the whole take.
    const recent = samplesRef.current.slice(-VOICE_POST_PEAKS);
    setLivePeaks([...Array<number>(VOICE_POST_PEAKS - recent.length).fill(0), ...recent]);
  }, [state.metering, state.durationMillis, phase]);

  const buildTake = useCallback(async (): Promise<VoicePostTake | null> => {
    const elapsed = recorder.getStatus().durationMillis;
    try {
      await recorder.stop();
    } catch {
      // Durdurma hatası dosyayı geçersiz kılmaz; uri varsa yine de döneriz.
    }
    // Kayıt için yapılan ses modu sıfırlaması konsey oda sesini ezer —
    // oturum açıksa profil geri kurulur.
    void konseyAudio.reassertAudioProfile();
    const uri = recorder.uri ?? state.url;
    const durationMs = Math.max(0, Math.round(elapsed || state.durationMillis));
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
      peaks: resamplePeaks(samplesRef.current),
    };
  }, [recorder, state.durationMillis, state.fileSize, state.url]);

  const start = useCallback(async (stillHeld: () => boolean = () => true) => {
    try {
      const permission = await audio.requestRecordingPermissionsAsync();
      if (!permission.granted || !mounted.current || !stillHeld()) {
        return false;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      samplesRef.current = [];
      setLivePeaks([]);
      lastSampleAtRef.current = 0;
      if (!mounted.current || !stillHeld()) return false;
      await recorder.prepareToRecordAsync();
      if (!mounted.current || !stillHeld()) {
        await recorder.stop();
        if (recorder.uri) void releaseTempFile(recorder.uri);
        return false;
      }
      recorder.record({ forDuration: VOICE_POST_MAX_SECONDS });
      phaseRef.current = 'recording';
      setPhase('recording');
      return true;
    } catch {
      return false;
    }
  }, [audio, recorder, setAudioModeAsync]);

  const togglePause = useCallback(() => {
    if (phaseRef.current === 'recording') {
      try {
        recorder.pause();
      } catch {
        return;
      }
      setPhase('paused');
      return;
    }
    if (phaseRef.current === 'paused') {
      try {
        // expo-audio'da duraklatılmış kaydı record() ile sürdürmek
        // aynı dosyaya devam eder; forDuration sınırı korunur.
        recorder.record();
      } catch {
        return;
      }
      setPhase('recording');
    }
  }, [recorder]);

  const finish = useCallback(async (): Promise<VoicePostTake | null> => {
    if (finishing.current || phaseRef.current === 'idle') return null;
    finishing.current = true;
    try {
      const result = await buildTake();
      if (!mounted.current) {
        if (result) void releaseTempFile(result.uri);
        return null;
      }
      if (result) {
        setTake(result);
        setTakeId((value) => value + 1);
      }
      return result;
    } finally {
      finishing.current = false;
      phaseRef.current = 'idle';
      samplesRef.current = [];
      if (mounted.current) setPhase('idle');
    }
  }, [buildTake]);

  const discard = useCallback(async () => {
    try {
      if (state.isRecording || phaseRef.current !== 'idle') {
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
    samplesRef.current = [];
    setTake(null);
    setPhase('idle');
  }, [recorder, state.isRecording, state.url]);

  const clearTake = useCallback(() => {
    const previous = takeRef.current;
    if (previous) {
      void releaseTempFile(previous.uri);
    }
    setTake(null);
  }, []);

  // Maksimum süre dolunca ya da kayıt sistem tarafından kesilirse
  // önizleme fazına geçilir; kullanıcı "kaydı tamamla"ya basmak zorunda
  // kalmaz.
  useEffect(() => {
    const recording = state.isRecording;
    if (wasRecordingRef.current && !recording && phaseRef.current === 'recording') {
      void finish();
    }
    wasRecordingRef.current = recording;
  }, [finish, state.isRecording]);

  return {
    available: true,
    phase,
    durationMs: state.durationMillis,
    metering: state.metering ?? null,
    livePeaks,
    take,
    takeId,
    start,
    togglePause,
    finish,
    discard,
    clearTake,
  };
}
