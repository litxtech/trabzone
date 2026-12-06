import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { usePauseOnBlur } from '@/hooks/use-pause-on-blur';
import { haptics } from '@/utils/haptics';

import { pingVideoWatch, startVideoView, videoFileUrl } from '../services/video-service';
import type { VideoDetail, VideoSource } from '../types';

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const PING_INTERVAL_MS = 10_000;

/**
 * Uzun video oynatıcısı.
 *
 * - Native kontroller (seek, tam ekran, PiP) kullanılır; üzerine oynatma
 *   hızı ve ses için özel katman eklenir.
 * - Görüntülenme yalnızca oynatma başladığında sayılır (`video_view_start`).
 * - İzleme süresi 10 sn'de bir sunucuya doğrulanmış delta ile gider;
 *   unmount/pause anında son ping kapanır (kaldığı yerden devam eder).
 */
export function VideoPlayer({
  video,
  source = 'direct',
  autoPlay = true,
}: {
  video: VideoDetail;
  source?: VideoSource;
  autoPlay?: boolean;
}) {
  const uri = useMemo(() => videoFileUrl(video), [video]);

  const [muted, setMuted] = useState(false);
  const [autoMuted, setAutoMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [rateOpen, setRateOpen] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const viewStarted = useRef(false);
  const lastPingAt = useRef<number>(0);
  const lastPosition = useRef<number>((video.progress_ms ?? 0) / 1000);

  const player = useVideoPlayer(uri ?? '', (instance) => {
    instance.muted = false;
    instance.loop = false;
    instance.timeUpdateEventInterval = 1;
    // Kaldığı yerden devam: konum >5sn kalmışsa oradan başlat.
    if (video.progress_ms && video.progress_ms > 5000) {
      try {
        instance.currentTime = video.progress_ms / 1000;
      } catch {
        // Süre bilgisi gelmemişse seek sessizce atlanır.
      }
    }
    if (autoPlay) {
      instance.play();
    }
  });

  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  void retryKey;

  // Üstüne başka ekran (profil vb.) itilince sesli oynatma arkadan devam
  // etmesin; geri dönünce oynuyorsa sürdürür.
  usePauseOnBlur(player);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- expo-video imperative player API
    player.muted = muted;
  }, [muted, player]);

  // Web'de tarayıcı sesli autoplay'i engeller; engellenirse sessiz oynatıp
  // "Sesi aç" pill'i gösterilir — kullanıcı dokununca ses açılır.
  useEffect(() => {
    if (Platform.OS !== 'web' || !autoPlay) {
      return;
    }
    const timer = setTimeout(() => {
      if (!player.playing) {
        setMuted(true);
        setAutoMuted(true);
        try {
          player.play();
        } catch {
          // Sessiz autoplay de reddedilirse kullanıcı play'e basar.
        }
      }
    }, 700);
    return () => clearTimeout(timer);
  }, [autoPlay, player]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- expo-video imperative player API
    player.playbackRate = rate;
  }, [rate, player]);

  const flushPing = useCallback(() => {
    const now = Date.now();
    const delta = Math.round((now - lastPingAt.current) / 1000);
    lastPingAt.current = now;
    if (delta <= 0 || !viewStarted.current) {
      return;
    }
    const positionMs = Math.max(0, Math.round((player.currentTime || 0) * 1000));
    lastPosition.current = positionMs / 1000;
    pingVideoWatch(video.id, positionMs, delta);
  }, [player, video.id]);

  // Oynatma gerçekten başlayınca görüntülenme sayılır (kart görünmesi yetmez).
  useEffect(() => {
    if (isPlaying && !viewStarted.current) {
      viewStarted.current = true;
      lastPingAt.current = Date.now();
      startVideoView(video.id, source);
    }
    if (!isPlaying) {
      flushPing();
    }
  }, [isPlaying, flushPing, source, video.id]);

  // Periyodik izleme sinyali.
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = setInterval(flushPing, PING_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [isPlaying, flushPing]);

  // Ekrandan ayrılırken son ping kapanır; ilerleme sunucuda durur.
  useEffect(() => {
    return () => {
      const now = Date.now();
      const delta = Math.round((now - lastPingAt.current) / 1000);
      if (delta > 0 && viewStarted.current) {
        try {
          const positionMs = Math.max(0, Math.round((player.currentTime || 0) * 1000));
          pingVideoWatch(video.id, positionMs, delta);
        } catch {
          // Player örneği çoktan kapanmış olabilir.
        }
      }
    };
  }, [player, video.id]);

  const buffering = status === 'loading';
  const failed = status === 'error';

  return (
    <View style={styles.wrap}>
      {uri ? (
        <VideoView
          player={player}
          style={styles.video}
          contentFit="contain"
          nativeControls
          allowsPictureInPicture
          startsPictureInPictureAutomatically={false}
        />
      ) : (
        <View style={[styles.video, styles.centerBox]}>
          <AppText variant="body" color="textSecondary">
            Video kaynağı bulunamadı.
          </AppText>
        </View>
      )}

      {buffering ? (
        <View style={styles.overlay} pointerEvents="none">
          <ActivityIndicator color="#fff" size="large" />
        </View>
      ) : null}

      {failed ? (
        <View style={styles.overlay}>
          <Ionicons name="cloud-offline-outline" size={30} color="#fff" />
          <AppText variant="body" style={styles.overlayText}>
            Bağlantı kesildi
          </AppText>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptics.tap();
              setRetryKey((v) => v + 1);
              try {
                void player
                  .replaceAsync(uri ?? '')
                  .then(() => player.play())
                  .catch(() => undefined);
              } catch {
                // yeniden deneme en iyi çaba
              }
            }}
            style={[styles.retry, { borderColor: '#fff' }]}
          >
            <AppText variant="bodyStrong" style={styles.overlayText}>
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {/* Özel kontrol katmanı: hız + ses. Seek/tam ekran native kontrollerde. */}
      <View style={styles.controlBar} pointerEvents="box-none">
        <View style={styles.controlGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Oynatma hızı"
            onPress={() => {
              haptics.tap();
              setRateOpen((v) => !v);
            }}
            style={({ pressed }) => [styles.controlChip, { opacity: pressed ? 0.75 : 1 }]}
          >
            <AppText variant="caption" style={styles.controlText}>
              {rate}x
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={muted ? 'Sesi aç' : 'Sesi kapat'}
            onPress={() => {
              haptics.tap();
              setMuted((v) => !v);
              setAutoMuted(false);
            }}
            style={({ pressed }) => [styles.controlChip, { opacity: pressed ? 0.75 : 1 }]}
          >
            <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={15} color="#fff" />
          </Pressable>
        </View>
      </View>

      {autoMuted && isPlaying ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sesi aç"
          onPress={() => {
            haptics.tap();
            setMuted(false);
            setAutoMuted(false);
          }}
          style={({ pressed }) => [styles.unmutePill, { opacity: pressed ? 0.8 : 1 }]}
        >
          <Ionicons name="volume-high" size={14} color="#fff" />
          <AppText variant="caption" style={styles.controlText}>
            Sesi aç
          </AppText>
        </Pressable>
      ) : null}

      {rateOpen ? (
        <View style={[styles.rateMenu, { backgroundColor: 'rgba(0,0,0,0.85)' }]}>
          {RATES.map((option) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              onPress={() => {
                haptics.selection();
                setRate(option);
                setRateOpen(false);
              }}
              style={[styles.rateItem, rate === option && { backgroundColor: 'rgba(255,255,255,0.16)' }]}
            >
              <AppText variant="caption" style={styles.controlText}>
                {option}x
              </AppText>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', position: 'relative' },
  video: { width: '100%', height: '100%' },
  centerBox: { alignItems: 'center', justifyContent: 'center' },
  overlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  overlayText: { color: '#fff' },
  retry: {
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  controlBar: {
    position: 'absolute',
    top: 10,
    right: 10,
    flexDirection: 'row',
  },
  controlGroup: { flexDirection: 'row', gap: 8 },
  controlChip: {
    minWidth: 36,
    height: 32,
    borderRadius: 999,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(8, 12, 24, 0.62)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  controlText: { color: '#fff', fontWeight: '600' },
  unmutePill: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(8, 12, 24, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  rateMenu: {
    position: 'absolute',
    top: 48,
    right: 10,
    borderRadius: 14,
    padding: 5,
    gap: 2,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  rateItem: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10 },
});
