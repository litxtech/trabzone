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

import { useExpoAudioModule, type ExpoAudioModule } from '@/features/messaging/voice/expo-audio';

export type VoicePostTarget = { id: string; uri: string };

export type VoicePostPlayerContextValue = {
  /** Şu an yüklü/çalınan gönderinin medya kimliği; yoksa null. */
  activeId: string | null;
  playing: boolean;
  /** Kaynak yükleniyor / tamponlanıyor. */
  loading: boolean;
  positionSec: number;
  durationSec: number;
  rate: number;
  toggle: (target: VoicePostTarget) => void;
  seekTo: (seconds: number) => void;
  cycleRate: () => void;
};

const VoicePostPlayerContext = createContext<VoicePostPlayerContextValue | null>(null);

export function useVoicePostPlayer(): VoicePostPlayerContextValue | null {
  return useContext(VoicePostPlayerContext);
}

const PLAYBACK_RATES = [1, 1.5, 2] as const;

/**
 * Uygulama genelinde tek bir sesli gönderi çaları. Yeni bir gönderi
 * başlatıldığında önceki çalma otomatik durur; feed'de birden fazla kart
 * aynı provider'ı paylaştığı için çakışma olmaz.
 */
export function VoicePostPlayerProvider({ children }: { children: ReactNode }) {
  const audio = useExpoAudioModule();
  if (!audio) {
    // Native modül yoksa kartlar pasif kalır; uygulama yine de açılır.
    return <>{children}</>;
  }
  return <VoicePostPlayerInner audio={audio}>{children}</VoicePostPlayerInner>;
}

function VoicePostPlayerInner({
  audio,
  children,
}: {
  audio: ExpoAudioModule;
  children: ReactNode;
}) {
  const { useAudioPlayer, useAudioPlayerStatus, setAudioModeAsync } = audio;
  const player = useAudioPlayer(null, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);

  const [active, setActive] = useState<VoicePostTarget | null>(null);
  const [rateIndex, setRateIndex] = useState(0);
  const rateRef = useRef<number>(PLAYBACK_RATES[0]);
  const activeRef = useRef(active);

  useEffect(() => {
    activeRef.current = active;
  });

  useEffect(() => {
    void setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'duckOthers',
    });
  }, [setAudioModeAsync]);

  const playTarget = useCallback(
    (target: VoicePostTarget) => {
      setActive(target);
      player.replace({ uri: target.uri });
      player.setPlaybackRate(rateRef.current);
      player.play();
    },
    [player],
  );

  const toggle = useCallback(
    (target: VoicePostTarget) => {
      if (active?.id === target.id) {
        if (status.playing) {
          player.pause();
        } else {
          if (status.didJustFinish || status.currentTime >= status.duration - 0.05) {
            void player.seekTo(0);
          }
          player.play();
        }
        return;
      }
      playTarget(target);
    },
    [
      active?.id,
      playTarget,
      player,
      status.currentTime,
      status.didJustFinish,
      status.duration,
      status.playing,
    ],
  );

  // Parça bitince başa sar; otomatik sonraki sesli yok (akışta istenmez).
  useEffect(() => {
    if (!status.didJustFinish) {
      return;
    }
    void player.seekTo(0);
    player.pause();
  }, [player, status.didJustFinish]);

  useEffect(() => () => player.pause(), [player]);

  const seekTo = useCallback(
    (seconds: number) => {
      void player.seekTo(Math.max(0, seconds));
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

  const value = useMemo<VoicePostPlayerContextValue>(
    () => ({
      activeId: active?.id ?? null,
      playing: Boolean(active) && status.playing,
      loading: Boolean(active) && (status.isBuffering || (!status.isLoaded && !status.didJustFinish)),
      positionSec: active ? status.currentTime : 0,
      durationSec: active && status.duration > 0 ? status.duration : 0,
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
    <VoicePostPlayerContext.Provider value={value}>{children}</VoicePostPlayerContext.Provider>
  );
}
