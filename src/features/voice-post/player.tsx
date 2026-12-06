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
import { useExpoAudioModule, type ExpoAudioModule } from '@/features/messaging/voice/expo-audio';

export type VoicePostTarget = { id: string; uri: string };
type PreviewBounds = { id: string; start: number; end: number };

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
  setPreviewBounds: (bounds: PreviewBounds | null) => void;
  stopIfActive: (id: string) => void;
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
  const [bounds, setPreviewBounds] = useState<PreviewBounds | null>(null);
  const pendingPlay = useRef<string | null>(null);
  const playToken = useRef(0);

  useEffect(() => {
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
    (target: VoicePostTarget) => {
      activeRef.current = target;
      setActive(target);
      player.replace({ uri: target.uri });
      player.setPlaybackRate(rateRef.current);
      ++playToken.current;
      if (bounds?.id === target.id) pendingPlay.current = target.id;
      else {
        pendingPlay.current = null;
        player.play();
      }
    },
    [bounds, player],
  );

  const toggle = useCallback(
    (target: VoicePostTarget) => {
      if (active?.id === target.id) {
        if (status.playing) {
          player.pause();
        } else {
          if (bounds?.id === target.id) {
            pendingPlay.current = target.id;
            // Also schedules playback when the selected source is already loaded.
            setActive({ ...target });
            return;
          } else if (status.didJustFinish || status.currentTime >= status.duration - 0.05) {
            void player.seekTo(0).catch(() => undefined);
          }
          player.play();
        }
        return;
      }
      playTarget(target);
    },
    [
      active?.id,
      bounds,
      playTarget,
      player,
      status.currentTime,
      status.didJustFinish,
      status.duration,
      status.playing,
    ],
  );

  // Preview bounds are in original-file seconds; no encoding during a drag.
  useEffect(() => {
    if (!active || pendingPlay.current !== active.id || !player.isLoaded) return;
    pendingPlay.current = null;
    const token = ++playToken.current;
    const pos = player.currentTime;
    if (bounds?.id === active.id && (pos < bounds.start || pos >= bounds.end - 0.02)) {
      void player.seekTo(bounds.start, 0, 0).then(() => {
        if (playToken.current === token && activeRef.current?.id === active.id) player.play();
      }).catch(() => undefined);
    } else player.play();
  }, [active, bounds, player, status.isLoaded]);

  useEffect(() => {
    if (!bounds || bounds.id !== active?.id || !status.isLoaded) return;
    const pos = player.currentTime;
    if (pos >= bounds.end && status.playing) {
      player.pause();
      void player.seekTo(bounds.start, 0, 0).catch(() => undefined);
      return;
    }
    if (pos < bounds.start || pos > bounds.end) {
      void player.seekTo(bounds.start, 0, 0).catch(() => undefined);
    }
    if (!status.playing) return;
    const from = pos < bounds.start || pos > bounds.end ? bounds.start : pos;
    const timer = setTimeout(() => {
      if (activeRef.current?.id !== bounds.id) return;
      player.pause();
      void player.seekTo(bounds.start, 0, 0).catch(() => undefined);
    }, Math.max(0, (bounds.end - from) * 1000 / rateRef.current));
    return () => clearTimeout(timer);
  }, [active?.id, bounds, player, status.isLoaded, status.playing, status.currentTime]);

  // Parça bitince başa sar; otomatik sonraki sesli yok (akışta istenmez).
  useEffect(() => {
    if (!status.didJustFinish) {
      return;
    }
    void player.seekTo(bounds && bounds.id === active?.id ? bounds.start : 0).catch(() => undefined);
    player.pause();
  }, [active?.id, bounds, player, status.didJustFinish]);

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

  const stopIfActive = useCallback((id: string) => {
    if (activeRef.current?.id !== id) return;
    ++playToken.current;
    pendingPlay.current = null;
    player.pause();
    player.replace(null);
    activeRef.current = null;
    setActive(null);
  }, [player]);

  const value = useMemo<VoicePostPlayerContextValue>(
    () => ({
      activeId: active?.id ?? null,
      playing: Boolean(active) && status.playing,
      loading: Boolean(active) && (status.isBuffering || (!status.isLoaded && !status.didJustFinish)),
      positionSec: active ? status.currentTime : 0,
      durationSec: active && status.duration > 0 ? status.duration : 0,
      rate: PLAYBACK_RATES[rateIndex] ?? 1,
      toggle,
      setPreviewBounds,
      stopIfActive,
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
      stopIfActive,
    ],
  );

  return (
    <VoicePostPlayerContext.Provider value={value}>{children}</VoicePostPlayerContext.Provider>
  );
}
