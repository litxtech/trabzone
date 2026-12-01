import Ionicons from '@expo/vector-icons/Ionicons';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import YoutubePlayer, { PLAYER_STATES, type YoutubeIframeRef } from 'react-native-youtube-iframe';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, IconButton } from '@/components/ui';
import { haptics } from '@/utils/haptics';
import { useAuthStore } from '@/stores/auth-store';

import { CastSheet } from './CastSheet';
import {
  pushRecentCast,
  setRoomPlayback,
  type RoomPlayback,
  type YoutubeSearchItem,
} from '../playback/playback-service';
import { useAudioRoomPlayback } from '../playback/use-audio-room-playback';

const HEARTBEAT_MS = 8000;
const DRIFT_TOLERANCE_SEC = 4;

/**
 * "Oda yansıt" — liderin seçtiği YouTube videosu odadaki herkeste senkron
 * çalar. Durum `audio_room_playback` satırında tutulur; lider kalp atışı
 * (8sn) konumu tazeler, dinleyiciler sapmayı >4sn ise düzeltir.
 *
 * İki yüzey asla aynı anda monte edilmez: tam ekran açıkken mini player
 * sökülür (çift ses/WebView olmasın); kapanınca güncel saniyeden devam eder.
 */
export function RoomCast({
  roomId,
  canControl,
}: {
  roomId: string;
  canControl: boolean;
}) {
  const uid = useAuthStore((state) => state.session?.user?.id ?? null);
  const playbackQuery = useAudioRoomPlayback(roomId);
  const playback = playbackQuery.data ?? null;

  const [videoId, setVideoId] = useState<string | null>(null);
  const [wantPlay, setWantPlay] = useState(true);
  const [meta, setMeta] = useState<Pick<RoomPlayback, 'title' | 'channel_title' | 'thumbnail_url'>>({
    title: '',
    channel_title: null,
    thumbnail_url: null,
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [resumeSec, setResumeSec] = useState(0);

  const miniRef = useRef<YoutubeIframeRef>(null);
  const fullRef = useRef<YoutubeIframeRef>(null);
  const activeRef = useRef<YoutubeIframeRef | null>(null);
  const videoIdRef = useRef<string | null>(null);
  const lastWriteRef = useRef(0);
  const pendingSeekRef = useRef<number | null>(null);
  const wantPlayRef = useRef(true);
  useEffect(() => {
    wantPlayRef.current = wantPlay;
  }, [wantPlay]);

  /* ---------------- Uzaktaki (veya ilk yüklenen) durumu uygula ---------------- */

  const applyRemote = useCallback(
    (row: RoomPlayback | null) => {
      if (!row) {
        if (videoIdRef.current !== null) {
          videoIdRef.current = null;
          setVideoId(null);
          setMeta({ title: '', channel_title: null, thumbnail_url: null });
        }
        return;
      }
      // Kendi yazdığımız satır: oyuncu zaten doğru durumda, tekrar uygulanmaz.
      if (row.updated_by === uid) {
        return;
      }
      const elapsedSec = row.is_playing
        ? Math.max(0, (Date.now() - Date.parse(row.updated_at)) / 1000)
        : 0;
      const expectedSec = row.position_ms / 1000 + elapsedSec;

      if (row.video_id !== videoIdRef.current) {
        videoIdRef.current = row.video_id;
        pendingSeekRef.current = expectedSec;
        setVideoId(row.video_id);
        setMeta({
          title: row.title,
          channel_title: row.channel_title,
          thumbnail_url: row.thumbnail_url,
        });
        setWantPlay(row.is_playing);
        return;
      }
      setWantPlay(row.is_playing);
      // Aynı video: konum sapmasını düzelt (yalnızca oynarken anlamlı).
      if (!row.is_playing) {
        return;
      }
      void activeRef.current?.getCurrentTime().then((current) => {
        if (Math.abs(current - expectedSec) > DRIFT_TOLERANCE_SEC) {
          activeRef.current?.seekTo(expectedSec, true);
        }
      });
    },
    [uid],
  );

  // İlk yükleme + realtime satır değişimleri.
  const appliedInitial = useRef(false);
  useEffect(() => {
    if (!playback || appliedInitial.current) {
      return;
    }
    appliedInitial.current = true;
    applyRemote(playback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playback?.room_id]);

  useEffect(() => {
    if (!playback || !appliedInitial.current) {
      return;
    }
    applyRemote(playback);
  }, [playback, applyRemote]);

  /* ---------------- Lider: durumu sunucuya yazar ---------------- */

  const pushPlayback = useCallback(
    (patch: { isPlaying?: boolean; video?: YoutubeSearchItem | null; positionMs?: number }) => {
      if (!canControl) {
        return;
      }
      const now = Date.now();
      if (now - lastWriteRef.current < 700) {
        // Oynat/duraklat gibi ani geçişler debounce'lanır; kalp atışı zaten
        // 8sn'de bir güncellendiği için kısa gecikme kayıp yaratmaz.
        return;
      }
      lastWriteRef.current = now;
      void (async () => {
        let positionMs = patch.positionMs ?? 0;
        if (positionMs === 0 && videoIdRef.current) {
          try {
            const sec = await activeRef.current?.getCurrentTime();
            if (typeof sec === 'number') {
              positionMs = Math.round(sec * 1000);
            }
          } catch {
            // Oynatıcı henüz hazır değil.
          }
        }
        const nextMeta = patch.video ?? null;
        await setRoomPlayback({
          roomId,
          videoId: nextMeta ? nextMeta.videoId : videoIdRef.current,
          title: nextMeta?.title ?? meta.title,
          channelTitle: nextMeta?.channelTitle ?? meta.channel_title,
          thumbnailUrl: nextMeta?.thumbnailUrl ?? meta.thumbnail_url,
          positionMs,
          isPlaying: patch.isPlaying ?? wantPlayRef.current,
        });
      })();
    },
    [canControl, meta, roomId],
  );

  // Kalp atışı: lider oynatırken konumu sunucuya yazar → dinleyiciler senkronlanır.
  useEffect(() => {
    if (!canControl || !videoId || !wantPlay) {
      return;
    }
    const timer = setInterval(() => {
      void activeRef.current?.getCurrentTime().then((sec) => {
        if (typeof sec === 'number') {
          lastWriteRef.current = Date.now();
          void setRoomPlayback({
            roomId,
            videoId,
            title: meta.title,
            channelTitle: meta.channel_title,
            thumbnailUrl: meta.thumbnail_url,
            positionMs: Math.round(sec * 1000),
            isPlaying: true,
          });
        }
      });
    }, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [canControl, meta, roomId, videoId, wantPlay]);

  // Dinleyici tarafında periyodik drift kontrolü (heartbeat'ler arasında).
  useEffect(() => {
    if (canControl || !videoId) {
      return;
    }
    const timer = setInterval(() => {
      const row = playback;
      if (!row || !row.is_playing || row.video_id !== videoId) {
        return;
      }
      const expectedSec =
        row.position_ms / 1000 + (Date.now() - Date.parse(row.updated_at)) / 1000;
      void activeRef.current?.getCurrentTime().then((current) => {
        if (Math.abs(current - expectedSec) > DRIFT_TOLERANCE_SEC) {
          activeRef.current?.seekTo(expectedSec, true);
        }
      });
    }, 12000);
    return () => clearInterval(timer);
  }, [canControl, playback, videoId]);

  /* ---------------- Oynatıcı olayları ---------------- */

  const handleStateChange = useCallback(
    (state: string) => {
      if (!canControl || !videoIdRef.current) {
        return;
      }
      if (state === PLAYER_STATES.PLAYING) {
        if (!wantPlayRef.current) {
          setWantPlay(true);
        }
        pushPlayback({ isPlaying: true });
      } else if (state === PLAYER_STATES.PAUSED || state === PLAYER_STATES.ENDED) {
        if (wantPlayRef.current) {
          setWantPlay(false);
        }
        pushPlayback({ isPlaying: false });
      }
    },
    [canControl, pushPlayback],
  );

  const handleReady = useCallback(() => {
    const seek = pendingSeekRef.current;
    if (seek !== null && seek > 0.5) {
      pendingSeekRef.current = null;
      activeRef.current?.seekTo(seek, true);
    }
  }, []);

  /* ---------------- Lider eylemleri ---------------- */

  const selectVideo = useCallback(
    (item: YoutubeSearchItem) => {
      haptics.tap();
      setSheetOpen(false);
      if (uid) {
        void pushRecentCast(uid, item);
      }
      videoIdRef.current = item.videoId;
      setVideoId(item.videoId);
      setMeta({
        title: item.title,
        channel_title: item.channelTitle,
        thumbnail_url: item.thumbnailUrl,
      });
      setWantPlay(true);
      pendingSeekRef.current = 0;
      lastWriteRef.current = 0;
      void setRoomPlayback({
        roomId,
        videoId: item.videoId,
        title: item.title,
        channelTitle: item.channelTitle,
        thumbnailUrl: item.thumbnailUrl,
        positionMs: 0,
        isPlaying: true,
      });
    },
    [roomId, uid],
  );

  const stopCasting = useCallback(() => {
    haptics.tap();
    videoIdRef.current = null;
    setVideoId(null);
    setMeta({ title: '', channel_title: null, thumbnail_url: null });
    setWantPlay(true);
    void setRoomPlayback({ roomId, videoId: null });
  }, [roomId]);

  const togglePlay = useCallback(() => {
    haptics.tap();
    setWantPlay((current) => {
      pushPlayback({ isPlaying: !current });
      return !current;
    });
  }, [pushPlayback]);

  /* ---------------- Tam ekran / yön ---------------- */

  const openFullscreen = useCallback(async () => {
    haptics.tap();
    // Aktif yüzeyin anlık konumunu yakala; tam ekran oyuncu oradan devam eder.
    const ref = fullscreen ? fullRef.current : miniRef.current;
    try {
      const sec = await ref?.getCurrentTime();
      if (typeof sec === 'number' && sec > 0) {
        setResumeSec(sec);
      }
    } catch {
      // Süre alınamazsa satırdaki konum kullanılır.
    }
    activeRef.current = fullRef.current;
    setFullscreen(true);
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(
      () => undefined,
    );
  }, [fullscreen]);

  const closeFullscreen = useCallback(async () => {
    haptics.tap();
    try {
      const sec = await fullRef.current?.getCurrentTime();
      if (typeof sec === 'number' && sec > 0) {
        setResumeSec(sec);
      }
    } catch {
      // yoksay
    }
    setFullscreen(false);
    activeRef.current = miniRef.current;
    void ScreenOrientation.unlockAsync().catch(() => undefined);
  }, []);

  useEffect(
    () => () => {
      void ScreenOrientation.unlockAsync().catch(() => undefined);
    },
    [],
  );

  /* ---------------- Render ---------------- */

  const playerParams = useMemo(
    () => ({
      controls: 0,
      modestBranding: true,
      rel: 0,
      iv_load_policy: 3,
      playsinline: true,
      disablekb: 1,
      fs: 0,
    }),
    [],
  );

  const fullPlayerParams = useMemo(
    () => ({ ...playerParams, controls: 1, fs: 1 }),
    [playerParams],
  );

  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const miniW = Math.max(200, winW - 24);
  const miniH = Math.min(Math.round((miniW * 9) / 16), 190);

  const renderPlayer = (
    ref: React.RefObject<YoutubeIframeRef | null>,
    height: number,
    width: number,
    params: typeof playerParams,
    startSec: number,
  ) => (
    <YoutubePlayer
      // Video değişiminde iframe'i sıfırdan kur: aynı WebView'de src
      // değişimi bazı Android build'lerinde native tarafta çökertiyor.
      key={videoId}
      ref={ref}
      height={height}
      width={width}
      videoId={videoId ?? undefined}
      play={wantPlay}
      mute={false}
      initialPlayerParams={{
        ...params,
        ...(startSec > 0.5 ? { start: Math.floor(startSec) } : {}),
      }}
      onChangeState={handleStateChange}
      onError={() => {
        // Video kaldırılmış/oynatılamıyorsa duraklatılmış gibi davran;
        // hatayı yutmak WebView'in tekrar deneme döngüsüne girmesini önler.
        setWantPlay(false);
        if (canControl && videoIdRef.current) {
          pushPlayback({ isPlaying: false });
        }
      }}
      onReady={() => {
        activeRef.current = ref.current;
        handleReady();
      }}
      webViewProps={{ allowsInlineMediaPlayback: true, mediaPlaybackRequiresUserAction: false }}
    />
  );

  // Seçim sayfası: iki dalda da (yansıtmada / yansıtma yokken) aynı sheet.
  const sheet = (
    <CastSheet
      visible={sheetOpen}
      onClose={() => setSheetOpen(false)}
      onSelect={selectVideo}
      roomId={roomId}
      uid={uid}
    />
  );

  // Yansıtma yok: yalnızca lidere "Oda yansıt" girişi gösterilir.
  if (!videoId) {
    if (!canControl) {
      return null;
    }
    return (
      <View style={styles.wrap}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Oda yansıt"
          onPress={() => {
            haptics.tap();
            setSheetOpen(true);
          }}
          style={({ pressed }) => [styles.castButton, { opacity: pressed ? 0.8 : 1 }]}
        >
          <Ionicons name="tv-outline" size={16} color="#8FB8FF" />
          <AppText variant="label" color="#8FB8FF">
            Oda yansıt
          </AppText>
          <Ionicons name="chevron-down" size={14} color="rgba(143,184,255,0.7)" />
        </Pressable>
        {sheet}
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {/* Mini oynatıcı: 16:9, tüm kart genişliği. */}
      {!fullscreen ? (
        <View style={styles.miniWrap}>
          <View style={styles.miniPlayer}>
            {renderPlayer(miniRef, miniH, miniW, playerParams, resumeSec)}
            {/* Üst bilgi + eylemler */}
            <View style={styles.miniTop} pointerEvents="box-none">
              <View style={styles.miniMeta} pointerEvents="none">
                <AppText variant="caption" color="#FFFFFF" numberOfLines={1}>
                  {meta.title || 'YouTube'}
                </AppText>
                {meta.channel_title ? (
                  <AppText variant="caption" color="rgba(255,255,255,0.6)" numberOfLines={1}>
                    {meta.channel_title}
                  </AppText>
                ) : null}
              </View>
              <View style={styles.miniActions}>
                {canControl ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={wantPlay ? 'Duraklat' : 'Devam ettir'}
                      onPress={togglePlay}
                      hitSlop={6}
                      style={styles.miniAction}
                    >
                      <Ionicons name={wantPlay ? 'pause' : 'play'} size={15} color="#FFFFFF" />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Yansıtmayı kapat"
                      onPress={stopCasting}
                      hitSlop={6}
                      style={styles.miniAction}
                    >
                      <Ionicons name="close" size={15} color="#FFFFFF" />
                    </Pressable>
                  </>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Tam ekran"
                  onPress={() => void openFullscreen()}
                  hitSlop={6}
                  style={styles.miniAction}
                >
                  <Ionicons name="expand-outline" size={15} color="#FFFFFF" />
                </Pressable>
              </View>
            </View>
            {/* Dokununca tam ekran (kontrollerin altındaki alan). */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tam ekran aç"
              onPress={() => void openFullscreen()}
              style={StyleSheet.absoluteFill}
            />
          </View>
        </View>
      ) : null}

      {/* Lider kontrolleri: değiştir + arama paneli */}
      {canControl ? (
        <View style={styles.leaderRow}>
          <Pressable
            accessibilityRole="button"
            onPress={togglePlay}
            style={({ pressed }) => [styles.leaderChip, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name={wantPlay ? 'pause' : 'play'} size={13} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              {wantPlay ? 'Duraklat' : 'Devam'}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptics.tap();
              setSheetOpen(true);
            }}
            style={({ pressed }) => [styles.leaderChip, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name="search" size={13} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              Değiştir
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={stopCasting}
            style={({ pressed }) => [styles.leaderChip, styles.leaderChipDanger, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Ionicons name="stop" size={13} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              Durdur
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {sheet}

      {/* Tam ekran oynatıcı */}
      <Modal
        visible={fullscreen}
        animationType="fade"
        onRequestClose={() => void closeFullscreen()}
        statusBarTranslucent
      >
        <View style={styles.fullRoot}>
          <View style={styles.fullPlayer}>
            {renderPlayer(fullRef, winH, winW, fullPlayerParams, resumeSec)}
          </View>
          <View style={[styles.fullTop, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
            <IconButton
              name="chevron-down"
              accessibilityLabel="Küçült"
              variant="glass"
              onPress={() => void closeFullscreen()}
            />
            <View style={styles.fullMeta} pointerEvents="none">
              <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
                {meta.title}
              </AppText>
              {meta.channel_title ? (
                <AppText variant="caption" color="rgba(255,255,255,0.65)" numberOfLines={1}>
                  {meta.channel_title}
                </AppText>
              ) : null}
            </View>
            <IconButton
              name="phone-landscape-outline"
              accessibilityLabel="Yatay tam ekran"
              variant="glass"
              onPress={() => {
                void ScreenOrientation.lockAsync(
                  ScreenOrientation.OrientationLock.LANDSCAPE,
                ).catch(() => undefined);
              }}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 12, paddingTop: 8, gap: 8 },
  castButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(143,184,255,0.35)',
    backgroundColor: 'rgba(143,184,255,0.08)',
    paddingVertical: 10,
  },
  miniWrap: { borderRadius: 14, overflow: 'hidden', backgroundColor: '#000000' },
  miniPlayer: {
    width: '100%',
    backgroundColor: '#000000',
  },
  miniTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    padding: 8,
  },
  miniMeta: {
    flex: 1,
    marginRight: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  miniActions: { flexDirection: 'row', gap: 4 },
  miniAction: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  leaderRow: { flexDirection: 'row', gap: 8 },
  leaderChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  leaderChipDanger: { backgroundColor: 'rgba(229,72,77,0.25)' },
  fullRoot: { flex: 1, backgroundColor: '#000000' },
  fullPlayer: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fullTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 8,
    backgroundColor: 'rgba(0,0,0,0.3)',
  },
  fullMeta: {
    flex: 1,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
});
