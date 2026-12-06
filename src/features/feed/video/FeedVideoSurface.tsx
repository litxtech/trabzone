import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { useIsFocused } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { perf } from '@/perf';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { haptics } from '@/utils/haptics';

import {
  getFeedVideoMuted,
  setFeedVideoMuted,
  useFeedVideoMuted,
  useFeedVideoState,
  useFeedVideoSuspended,
  type FeedVideoState,
} from './feed-video-store';
import { ensureFeedVolumeKeyBridge, feedVideoSurfaceActiveChanged } from './volume-keys';

export type FeedVideoPlayer = ReturnType<typeof useVideoPlayer>;

/** Önizleme döngü hakkı: kart aktif olduğunda video en fazla bu kadar
    kez oynar; sonra ilk karede, görünür halde duraklatılır. */
const MAX_FEED_PLAYS = 2;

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
  /** Detay/profil gibi feed dışında: görünürlük kaydı yok, video her zaman
      aktif sayılır ve oynatıcı kurulur. */
  alwaysActive?: boolean;
  style?: StyleProp<ViewStyle>;
};

function PosterFallback({
  posterUri,
  durationMs,
}: {
  posterUri: string | null;
  durationMs: number | null;
}) {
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
  alwaysActive = false,
  style,
}: Props) {
  const feedState = useFeedVideoState(postId);
  const state: FeedVideoState = alwaysActive ? 'active' : feedState;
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
    instance.muted = getFeedVideoMuted();
    instance.timeUpdateEventInterval = 0.5;
    // Reels ile aynı küçük tampon: ilk kare hızlı gelir, bant israfı olmaz.
    instance.bufferOptions = perf.reelBuffer;
  });
  const muted = useFeedVideoMuted();
  const status = useEvent(player, 'statusChange', { status: player.status }).status;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  // Gerçek video oranı: DB metadata'sı yanlış/eksik olan veya clamp sınırını
  // aşan videolarda konteyner contain ile harf kutusu (siyah boşluk)
  // bırakıyordu. Kaynak yüklenince track boyutu okunur ve yüzey gerçek
  // orana göre boyutlanır.
  const sourceLoad = useEvent(player, 'sourceLoad', null);
  const realRatio = (() => {
    const size = sourceLoad?.availableVideoTracks[0]?.size ?? player.videoTrack?.size ?? null;
    if (!size || !size.width || !size.height) {
      return null;
    }
    const value = size.width / size.height;
    return Number.isFinite(value) && value > 0 ? value : null;
  })();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const suspended = useFeedVideoSuspended();
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const playsRef = useRef(0);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => setAppActive(next === 'active'));
    return () => sub.remove();
  }, []);

  // Instagram köprüsü: sessiz aktif videoyken donanım ses tuşu sesi açar.
  // Modül eski derlemede yoksa köprü kurulmaz (no-op).
  useEffect(() => {
    ensureFeedVolumeKeyBridge();
  }, []);

  // Aktif yüzey sayacı: ses tuşu köprüsü yalnızca görünür feed videosu
  // varken sesi açsın (detay/profil `alwaysActive` yüzeyleri dahil).
  useEffect(() => {
    if (state !== 'active') {
      return;
    }
    feedVideoSurfaceActiveChanged(true);
    return () => feedVideoSurfaceActiveChanged(false);
  }, [state]);

  useEffect(() => {
    // expo-video oynatıcısı zorunlu (imperative) bir yerel nesnedir.
    // eslint-disable-next-line react-hooks/immutability
    player.muted = muted;
  }, [muted, player]);

  // Yalnızca görünür üstteki video oynar; `warm` kartlar tamponlu kalır,
  // `hidden`/arka plan durumunda her şey duraklar. Tam ekran katmanı açıkken
  // (presented) oynatma devam eder — ses kesilmez, konum korunur.
  // Arama/canlı yayın oturumu açıkken feed videosu arka planda çalmaz.
  // `screenFocused`: detay ekranı `alwaysActive` ile oynatır; üstüne profil
  // vb. itilince alttaki video sesli çalmaya devam ediyordu — odak kaybı
  // durdurur, geri dönüşte devam eder.
  const screenFocused = useIsFocused();
  const shouldPlay = state === 'active' && appActive && !suspended && screenFocused;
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

  // Önizleme döngüsü: native loop yerine elle başa sarılır; hak dolunca
  // ilk kareye park edilir — duraklatılmış ama görüntüsü açık bekler.
  // `presented` (tam ekran katmanı) açıkken oynatıcıyı overlay yönetir;
  // bu sayaç devreye girmez.
  useEffect(() => {
    const sub = player.addListener('playToEnd', () => {
      if (presented) {
        return;
      }
      playsRef.current += 1;
      try {
        player.currentTime = 0;
        if (playsRef.current < MAX_FEED_PLAYS) {
          player.play();
        }
      } catch {
        // Oynatıcı serbest bırakılmış olabilir.
      }
    });
    return () => sub.remove();
  }, [player, presented]);

  // Tam ekran izleme dönüşünde feed hakkı tükenmiş sayılır: karta dönünce
  // video kendiliğinden tekrar başlamaz, ilk karede duraklı bekler.
  const wasPresented = useRef(false);
  useEffect(() => {
    if (presented) {
      wasPresented.current = true;
    } else if (wasPresented.current) {
      wasPresented.current = false;
      playsRef.current = MAX_FEED_PLAYS;
    }
  }, [presented]);

  // Kart yeniden aktif olduğunda döngü hakkı tazelenir.
  useEffect(() => {
    if (state === 'active') {
      playsRef.current = 0;
    }
  }, [state]);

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
        // Tam ekran contain yerleşimi de gerçek oranla yapılsın.
        ratio: realRatio ?? ratio,
        durationMs,
      });
    });
  }, [durationMs, onExpand, player, posterUri, postId, ratio, realRatio]);

  const toggleMuted = useCallback(() => {
    haptics.selection();
    setFeedVideoMuted(!muted);
  }, [muted]);

  // Yükleniyor simgesi yalnızca aktif kartta ve kısa bir gecikmeyle
  // gösterilir: `warm`/`hidden` kartlar ve ilk kareye saniyeler kala
  // tamamlanan buffering'de spinner flash'i olmasın.
  const buffering = state === 'active' && (status === 'loading' || status === 'idle');
  const [showBuffering, setShowBuffering] = useState(false);
  useEffect(() => {
    if (!buffering) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShowBuffering(false);
      return;
    }
    const timer = setTimeout(() => setShowBuffering(true), 350);
    return () => clearTimeout(timer);
  }, [buffering]);

  return (
    <View
      ref={rootRef}
      collapsable={false}
      style={[
        styles.root,
        style,
        // Gerçek oran öğrenildiyse metadata oranının yerine geçer; PostCard'ın
        // gönderdiği `aspectRatio` bu nesneyle ezilir (maxHeight korunur).
        realRatio != null ? { aspectRatio: Math.min(Math.max(realRatio, 0.5), 2.2) } : null,
      ]}
    >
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
      {showBuffering ? (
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
