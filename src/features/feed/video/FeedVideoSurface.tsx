import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { perf } from '@/perf';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { haptics } from '@/utils/haptics';

import {
  getFeedVideoMuted,
  loadFeedVideoMuted,
  setFeedVideoMuted,
  useFeedVideoMuted,
  useFeedVideoState,
  type FeedVideoState,
} from './feed-video-store';

export type FeedVideoPlayer = ReturnType<typeof useVideoPlayer>;

export type FeedVideoExpandPayload = {
  postId: string;
  player: FeedVideoPlayer;
  posterUri: string | null;
  /** Videonun ekrandaki (window) koordinatları — büyütme animasyonunun başlangıcı. */
  rect: { x: number; y: number; width: number; height: number };
  /** Doğal en-boy oranı (genişlik / yükseklik); contain yerleşimi için. */
  ratio: number;
  durationMs: number | null;
};

type Props = {
  postId: string;
  uri: string;
  posterUri: string | null;
  durationMs: number | null;
  /** Videonun doğal oranı (w/h); overlay'in contain hesabı için. */
  ratio: number;
  /** Tam ekran oynatıcı açıkken feed'deki VideoView gizlenir (aynı player'a
      iki yüzey bağlanmasın diye); oynatma devam eder. */
  presented?: boolean;
  onExpand?: (payload: FeedVideoExpandPayload) => void;
  style?: StyleProp<ViewStyle>;
};

function PosterFallback({ posterUri, durationMs }: { posterUri: string | null; durationMs: number | null }) {
  if (posterUri) {
    return (
      <VideoThumbnail
        posterUri={posterUri}
        durationMs={durationMs}
        style={StyleSheet.absoluteFill}
      />
    );
  }
  return (
    <View style={[StyleSheet.absoluteFill, styles.posterFallback]}>
      <Ionicons name="videocam" size={22} color="rgba(255,255,255,0.75)" />
    </View>
  );
}

/**
 * Akıştaki tek videolu gönderi için akıllı oynatma yüzeyi.
 *
 * - `hidden`: yalnızca poster (oynatıcı kurulmaz — bellek/bant tasarrufu).
 * - `warm`: oynatıcı kurulur, ilk kareler arka planda tamponlanır, duraklatılır.
 * - `active`: görünür üstteki tek video oynar; ses tercihi kullanıcıya ait.
 *
 * Oynatıcı bir kez kurulduktan sonra kart görünür kaldığı sürece yeniden
 * kullanılır; uzaktaki kartlar FlashList tarafından zaten sökülür.
 */
export const FeedVideoSurface = memo(function FeedVideoSurface({
  postId,
  uri,
  posterUri,
  durationMs,
  ratio,
  presented = false,
  onExpand,
  style,
}: Props) {
  const state = useFeedVideoState(postId);
  // Oynatıcı yalnızca kart bir kez sıcak/aktif olduğunda kurulur; sonrasında
  // `hidden` durumuna düşse bile örnek korunur (scroll geri dönüşü anında).
  // "Props değişince state ayarla" deseni: effect yerine render sırasında
  // karşılaştırma yapılır, fazladan commit oluşmaz.
  const [live, setLive] = useState(state !== 'hidden');
  const [prevState, setPrevState] = useState(state);
  if (state !== prevState) {
    setPrevState(state);
    if (state !== 'hidden') {
      setLive(true);
    }
  }
  useEffect(() => {
    void loadFeedVideoMuted();
  }, []);

  if (!live) {
    return (
      <View style={[styles.root, style]}>
        <PosterFallback posterUri={posterUri} durationMs={durationMs} />
      </View>
    );
  }
  return (
    <FeedVideoLive
      postId={postId}
      uri={uri}
      posterUri={posterUri}
      durationMs={durationMs}
      ratio={ratio}
      state={state}
      presented={presented}
      onExpand={onExpand}
      style={style}
    />
  );
});

function FeedVideoLive({
  postId,
  uri,
  posterUri,
  durationMs,
  ratio,
  state,
  presented,
  onExpand,
  style,
}: Props & { state: FeedVideoState }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.muted = getFeedVideoMuted();
    instance.timeUpdateEventInterval = 0.5;
    // Reels ile aynı küçük tampon: ilk kare hızlı gelir, bant israfı olmaz.
    instance.bufferOptions = perf.reelBuffer;
  });
  const muted = useFeedVideoMuted();
  const status = useEvent(player, 'statusChange', { status: player.status }).status;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const rootRef = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppActive(next === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    // expo-video oynatıcısı zorunlu (imperative) bir yerel nesnedir.
    // eslint-disable-next-line react-hooks/immutability
    player.muted = muted;
  }, [muted, player]);

  // Yalnızca görünür üstteki video oynar; `warm` kartlar tamponlu kalır,
  // `hidden`/arka plan durumunda her şey duraklar. Tam ekran katmanı açıkken
  // (presented) oynatma devam eder — ses kesilmez, konum korunur.
  const shouldPlay = state === 'active' && appActive;
  useEffect(() => {
    try {
      if (shouldPlay) {
        player.play();
      } else {
        player.pause();
      }
    } catch {
      // Oynatıcı henüz hazır değilse sonraki durum değişiminde tekrar denenir.
    }
  }, [shouldPlay, player]);

  useEffect(
    () => () => {
      try {
        player.pause();
      } catch {
        // Oynatıcı zaten serbest bırakılmış olabilir.
      }
    },
    [player],
  );

  const handleExpand = useCallback(() => {
    haptics.tap();
    const node = rootRef.current;
    if (!node || !onExpand) {
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) {
        return;
      }
      onExpand({
        postId,
        player,
        posterUri,
        rect: { x, y, width, height },
        ratio,
        durationMs,
      });
    });
  }, [durationMs, onExpand, player, posterUri, postId, ratio]);

  const toggleMuted = useCallback(() => {
    haptics.selection();
    setFeedVideoMuted(!muted);
  }, [muted]);

  const buffering = status === 'loading' || status === 'idle';

  return (
    <View ref={rootRef} collapsable={false} style={[styles.root, style]}>
      <PosterFallback posterUri={posterUri} durationMs={durationMs} />
      {presented ? null : (
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          // 'contain': videonun tamamı görünür, kırpma yok; kutu oranı
          // metadata'dan hesaplanamadığında kenarlarda yüzey rengi kalır.
          contentFit="contain"
          nativeControls={false}
          allowsPictureInPicture={false}
          surfaceType="textureView"
        />
      )}
      {/* Genişletme dokunuşu: ses düğmesinin altında kalır, ikisi de çalışır. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Videoyu büyük ekranda aç"
        onPress={handleExpand}
        style={StyleSheet.absoluteFill}
      />
      {buffering ? (
        <View style={styles.buffering} pointerEvents="none">
          <ActivityIndicator color="rgba(255,255,255,0.85)" />
        </View>
      ) : null}
      {!isPlaying && status === 'readyToPlay' && state === 'active' ? (
        <View style={styles.pausedIcon} pointerEvents="none">
          <Ionicons name="play" size={30} color="rgba(255,255,255,0.9)" />
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={muted ? 'Sesi aç' : 'Sesi kapat'}
        onPress={toggleMuted}
        hitSlop={8}
        style={({ pressed }) => [styles.muteButton, { opacity: pressed ? 0.7 : 1 }]}
      >
        <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={14} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: '100%', overflow: 'hidden', backgroundColor: '#0B0F1A' },
  posterFallback: { alignItems: 'center', justifyContent: 'center' },
  buffering: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(5,8,16,0.25)',
  },
  pausedIcon: {
    position: 'absolute',
    alignSelf: 'center',
    top: '42%',
  },
  muteButton: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(5,8,16,0.55)',
  },
});
