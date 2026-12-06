import Ionicons from '@expo/vector-icons/Ionicons';
import { VideoView, useVideoPlayer } from 'expo-video';
import { memo, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { View } from 'react-native';

import { AppImage } from '@/components/ui';
import { haptics } from '@/utils/haptics';

/** Otomatik oynatım turları: görünürken bu kadar kez oynar, sonra durur. */
const AUTOPLAY_ROUNDS = 2;
/** Basılı tutma eşiği: bu süreden uzun basış "tekrar oynat" demektir. */
const HOLD_MS = 280;

/**
 * Caps videosu: kartlarda ve detayda ortak oynatıcı.
 *
 * Davranış (ürün kararı):
 * - Yalnızca `active` iken oynar — listeye girince ekrandaki caps'ler
 *   kendiliğinden 2 tur oynatır, sonra durur.
 * - 2 tur bittikten sonra basılı tutmak videoyu yerinde tekrar oynatır
 *   (tam ekrana TAŞIMAZ); bırakınca duraklar.
 * - Dokunmak detayı açar (onPress).
 */
export const CapsVideo = memo(function CapsVideo({
  uri,
  posterUri,
  active,
  onPress,
  onLongPress,
  style,
  /** Detay ekranında native kontroller + ses. */
  interactive = false,
  /** Sohbet balonu gibi: 2 tur sonrası dinlenmede play rozeti gösterme. */
  hideRestBadge = false,
}: {
  uri: string;
  /** Video durduğunda gösterilecek kapak. */
  posterUri?: string | null;
  /** Görünür mü — feed/chat görünürlüğünden beslenir. */
  active: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  style?: StyleProp<ViewStyle>;
  interactive?: boolean;
  hideRestBadge?: boolean;
}) {
  // useCaching: video byte'ları diske yazılır — aynı caps ikinci kez
  // göründüğünde ağ beklemeden anında oynar (sohbet girişleri, geri kaydırma).
  const player = useVideoPlayer({ uri, useCaching: true }, (instance) => {
    // Caps kesinlikle sessizdir — detay dahil hiçbir yüzeyde ses açılmaz.
    instance.muted = true;
  });
  const rounds = useRef(0);
  const holding = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [resting, setResting] = useState(false);
  const [pausedByControls, setPausedByControls] = useState(false);
  const showCover = !active || resting || (interactive && pausedByControls);

  useEffect(() => {
    if (!interactive) return;
    const sub = player.addListener('playingChange', ({ isPlaying }) => {
      setPausedByControls(!isPlaying);
      if (isPlaying) setResting(false);
    });
    return () => sub.remove();
  }, [interactive, player]);

  // Tur sayacı: bitişte 2. tura kadar başa sar; sonra dur.
  useEffect(() => {
    const sub = player.addListener('playToEnd', () => {
      rounds.current += 1;
      try {
        if (holding.current || rounds.current < AUTOPLAY_ROUNDS) {
          player.replay();
        } else {
          player.pause();
          player.currentTime = 0;
          setResting(true);
        }
      } catch {
        // Oynatıcı serbest bırakılmış olabilir.
      }
    });
    return () => sub.remove();
  }, [player]);

  // Görünürlük değişimi: girerken sıfırdan 2 tur; çıkarken duraklat.
  useEffect(() => {
    try {
      if (active) {
        rounds.current = 0;
        setResting(false);
        player.replay();
      } else {
        player.pause();
        player.currentTime = 0;
      }
    } catch {
      // Oynatıcı henüz hazır değilse ilk 'active' geçişi yutulur.
    }
    return () => {
      try {
        player.pause();
        player.currentTime = 0;
      } catch {
        // noop
      }
    };
  }, [active, player]);

  const clearHold = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (holding.current) {
      holding.current = false;
      try {
        player.pause();
        player.currentTime = 0;
      } catch {
        // noop
      }
      setResting(true);
    }
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Caps videosu"
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={380}
      onPressIn={() => {
        // Dokunuş başlar: kısa dokunuşta zaman aşımı söndürülür; basılı
        // tutmada sayaç dolar ve video yerinde tekrar oynar.
        holdTimer.current = setTimeout(() => {
          holding.current = true;
          rounds.current = 0;
          haptics.tap();
          setResting(false);
          try {
            player.replay();
          } catch {
            // noop
          }
        }, HOLD_MS);
      }}
      onPressOut={clearHold}
      style={style}
    >
      <View style={StyleSheet.absoluteFill}>
        {posterUri ? (
          <AppImage pointerEvents="none" source={{ uri: posterUri }} recycleKey={posterUri}
            style={[StyleSheet.absoluteFill, showCover && styles.coverOnTop]} />
        ) : null}
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          nativeControls={interactive}
          // Texture görünümü drawer/animasyonlu kapsayıcılarda da çizilir.
          surfaceType="textureView"
        />
        {resting && !hideRestBadge ? (
          <View pointerEvents="none" style={styles.restBadge}>
            <Ionicons name="play" size={14} color="rgba(255,255,255,0.9)" />
          </View>
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  restBadge: {
    position: 'absolute',
    zIndex: 2,
    right: 6,
    bottom: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(6,10,22,0.55)',
  },
  coverOnTop: { zIndex: 1 },
});
