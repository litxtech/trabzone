import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import { konseyAudio } from '@/features/konsey/audio/konsey-audio';

import { useExpoAudioModule, type ExpoAudioModule } from './expo-audio';
import type { VoiceTarget } from './voice-utils';

export type VoicePlayerContextValue = {
  /** Şu an yüklü/çalınan mesajın kimliği; yoksa null. */
  activeId: string | null;
  playing: boolean;
  /** Kaynak yükleniyor / tamponlanıyor. */
  loading: boolean;
  positionSec: number;
  durationSec: number;
  rate: number;
  toggle: (target: VoiceTarget) => void;
  seekTo: (seconds: number) => void;
  cycleRate: () => void;
};

const VoicePlayerContext = createContext<VoicePlayerContextValue | null>(null);

export function useVoicePlayer(): VoicePlayerContextValue | null {
  return useContext(VoicePlayerContext);
}

const PLAYBACK_RATES = [1, 1.5, 2] as const;

/**
 * Sohbet başına tek bir ses çalar. Bir sesli mesaj bitince `resolveNext`
 * bir sonrakini döndürürse WhatsApp'taki gibi sırayla otomatik oynatılır.
 */
export function VoicePlayerProvider({
  children,
  resolveNext,
}: {
  children: ReactNode;
  /** Biten mesajın ardından oynatılacak sesliyi bulur (yoksa null). */
  resolveNext?: (finishedId: string) => VoiceTarget | null;
}) {
  const audio = useExpoAudioModule();
  if (!audio) {
    // Native modül yoksa kartlar pasif kalır; uygulama yine de açılır.
    return <>{children}</>;
  }
  return (
    <VoicePlayerInner audio={audio} resolveNext={resolveNext}>
      {children}
    </VoicePlayerInner>
  );
}

function VoicePlayerInner({
  audio,
  resolveNext,
  children,
}: {
  audio: ExpoAudioModule;
  resolveNext?: (finishedId: string) => VoiceTarget | null;
  children: ReactNode;
}) {
  const { useAudioPlayer, useAudioPlayerStatus, setAudioModeAsync } = audio;
  const player = useAudioPlayer(null, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);

  const [active, setActive] = useState<VoiceTarget | null>(null);
  const [rateIndex, setRateIndex] = useState(0);
  const rateRef = useRef<number>(PLAYBACK_RATES[0]);
  const finishedRef = useRef(false);
  const resolveNextRef = useRef(resolveNext);
  const activeRef = useRef(active);

  useEffect(() => {
    resolveNextRef.current = resolveNext;
    activeRef.current = active;
  });

  useEffect(() => {
    // Konsey (LiveKit) ses oturumu açıkken Android'de setAudioModeAsync
    // AudioManager.mode'u MODE_NORMAL'e çekip oda sesini kesiyor — oturum
    // sürerken yapılandırma atlanır; oynatma yine de çalışır.
    if (konseyAudio.connected) {
      return;
    }
    void setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'duckOthers',
    }).catch(() => undefined);
  }, [setAudioModeAsync]);

  const playTarget = useCallback(
    (target: VoiceTarget) => {
      finishedRef.current = false;
      setActive(target);
      player.replace({ uri: target.uri });
      player.setPlaybackRate(rateRef.current);
      player.play();
    },
    [player],
  );

  const toggle = useCallback(
    (target: VoiceTarget) => {
      if (active?.id === target.id) {
        if (status.playing) {
          player.pause();
        } else {
          finishedRef.current = false;
          if (status.didJustFinish || status.currentTime >= status.duration - 0.05) {
            void player.seekTo(0).catch(() => undefined);
          }
          player.play();
        }
        return;
      }
      playTarget(target);
    },
    [active?.id, playTarget, player, status.currentTime, status.didJustFinish, status.duration, status.playing],
  );

  // Bir ses bitince sıradaki sesliye geç (varsa); yoksa başa sar.
  useEffect(() => {
    if (!status.didJustFinish || finishedRef.current) {
      return;
    }
    const current = activeRef.current;
    if (!current) {
      return;
    }
    finishedRef.current = true;
    const next = resolveNextRef.current?.(current.id) ?? null;
    if (next) {
      playTarget(next);
    } else {
      void player.seekTo(0).catch(() => undefined);
      player.pause();
    }
  }, [playTarget, player, status.didJustFinish]);

  useEffect(() => () => player.pause(), [player]);

  const seekTo = useCallback(
    (seconds: number) => {
      void player.seekTo(Math.max(0, seconds)).catch(() => undefined);
    },
    [player],
  );

  const cycleRate = useCallback(() => {
    const nextIndex = (rateIndex + 1) % PLAYBACK_RATES.length;
    const rate = PLAYBACK_RATES[nextIndex] ?? 1;
    rateRef.current = rate;
    setRateIndex(nextIndex);
    player.setPlaybackRate(rate);
  }, [player, rateIndex]);

  const value = useMemo<VoicePlayerContextValue>(
    () => ({
      activeId: active?.id ?? null,
      playing: Boolean(active) && status.playing,
      loading: Boolean(active) && (status.isBuffering || (!status.isLoaded && !status.didJustFinish)),
      positionSec: active ? status.currentTime : 0,
      durationSec: active ? status.duration : 0,
      rate: PLAYBACK_RATES[rateIndex] ?? 1,
      toggle,
      seekTo,
      cycleRate,
    }),
    [
      active,
      cycleRate,
      rateIndex,
      seekTo,
      status.currentTime,
      status.didJustFinish,
      status.duration,
      status.isBuffering,
      status.isLoaded,
      status.playing,
      toggle,
    ],
  );

  return (
    <VoicePlayerContext.Provider value={value}>{children}</VoicePlayerContext.Provider>
  );
}
