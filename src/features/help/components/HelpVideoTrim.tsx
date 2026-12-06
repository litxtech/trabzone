import Ionicons from '@expo/vector-icons/Ionicons';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button } from '@/components/ui';
import { loadVideoThumbnails, trimVideo } from '@/features/media/video-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/** Dost Zorda çağrı videoları için üst sınır. */
export const HELP_VIDEO_MAX_SECONDS = 30;
const STRIP_FRAMES = 8;
const PREVIEW_MAX_H = 320;

type StripThumb = { uri: string; timeMs: number };

function formatSec(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

/**
 * 30 saniyeyi aşan videolar için kırpma ekranı: zaman şeridindeki pencere
 * sürüklenerek kırpılacak bölüm seçilir; onayda ffmpeg ile gerçek kırpma
 * yapılır ve `onDone` yeni dosyayı iletir.
 */
export function HelpVideoTrim({
  source,
  onDone,
  onClose,
}: {
  source: { uri: string; durationMs: number } | null;
  onDone: (uri: string, durationMs: number) => void;
  onClose: () => void;
}) {
  if (Platform.OS === 'web') {
    return null;
  }
  return (
    <Modal visible={source !== null} animationType="slide" onRequestClose={onClose}>
      {source ? (
        <TrimBody key={source.uri} source={source} onDone={onDone} onClose={onClose} />
      ) : null}
    </Modal>
  );
}

function TrimBody({
  source,
  onDone,
  onClose,
}: {
  source: { uri: string; durationMs: number };
  onDone: (uri: string, durationMs: number) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();

  const durationSec = Math.max(0, source.durationMs / 1000);
  const windowSec = Math.min(HELP_VIDEO_MAX_SECONDS, durationSec || HELP_VIDEO_MAX_SECONDS);
  const maxStartSec = Math.max(0, durationSec - windowSec);
  const canTrim = durationSec > windowSec + 0.1;

  const [startSec, setStartSec] = useState(0);
  const [strip, setStrip] = useState<StripThumb[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const player = useVideoPlayer(source.uri, (instance) => {
    instance.muted = true;
    instance.loop = false;
  });

  // Şerit kareleri: video süresince eşit aralıklı küçük önizlemeler.
  useEffect(() => {
    const thumbnails = loadVideoThumbnails();
    if (!thumbnails || durationSec <= 0) {
      return;
    }
    let alive = true;
    const totalMs = durationSec * 1000;
    const times = Array.from({ length: STRIP_FRAMES }, (_, i) =>
      Math.round((i / (STRIP_FRAMES - 1)) * Math.max(0, totalMs - 50)),
    );
    Promise.all(
      times.map(async (time) => {
        try {
          const shot = await thumbnails.getThumbnailAsync(source.uri, {
            time,
            quality: 0.5,
          });
          return { uri: shot.uri, timeMs: time };
        } catch {
          return null;
        }
      }),
    ).then((frames) => {
      if (alive) {
        setStrip(frames.filter((f): f is StripThumb => f !== null));
      }
    });
    return () => {
      alive = false;
    };
  }, [source.uri, durationSec]);

  // Seçilen pencereyi önizlemede döngüle.
  useEffect(() => {
    try {
      // expo-video oynatıcısı zorunlu (imperative) bir yerel nesnedir.
      // eslint-disable-next-line react-hooks/immutability
      player.currentTime = startSec;
      player.play();
    } catch {
      // oynatıcı henüz hazır değil
    }
    const timer = setInterval(() => {
      try {
        if (player.currentTime >= startSec + windowSec) {
          player.currentTime = startSec;
        }
      } catch {
        // kapanırken yarış
      }
    }, 150);
    return () => {
      clearInterval(timer);
      try {
        player.pause();
      } catch {
        // kapanıyor
      }
    };
  }, [startSec, windowSec, player]);

  const stripW = screenW - 32;
  const windowW = canTrim
    ? Math.min(stripW, Math.max(56, stripW * (windowSec / durationSec)))
    : stripW;

  const timePan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => canTrim,
        onMoveShouldSetPanResponder: () => canTrim,
        onPanResponderGrant: () => haptics.tap(),
        onPanResponderMove: (e) => {
          const x = e.nativeEvent.locationX;
          const t = Math.min(
            maxStartSec,
            Math.max(0, ((x - windowW / 2) / (stripW - windowW)) * maxStartSec),
          );
          if (Number.isFinite(t)) {
            setStartSec(t);
          }
        },
      }),
    [canTrim, stripW, windowW, maxStartSec],
  );

  const previewH = Math.min(PREVIEW_MAX_H, stripW * 0.75);
  const windowLeft =
    canTrim && maxStartSec > 0 ? (startSec / maxStartSec) * (stripW - windowW) : 0;

  const confirm = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setFailed(false);
    try {
      const trimmed = await trimVideo(
        source.uri,
        Math.round(startSec * 1000),
        Math.round((startSec + windowSec) * 1000),
      );
      if (!trimmed) {
        setFailed(true);
        haptics.error();
        return;
      }
      haptics.success();
      onDone(trimmed.uri, trimmed.durationMs);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View
        style={[
          styles.root,
          { backgroundColor: theme.colors.background, paddingTop: insets.top + 8 },
        ]}
      >
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kapat"
            onPress={onClose}
            style={[styles.close, { borderColor: theme.colors.border }]}
          >
            <Ionicons name="close" size={18} color={theme.colors.text} />
          </Pressable>
          <View style={styles.flex}>
            <AppText variant="h3">Videoyu kırp</AppText>
            <AppText variant="caption" color="textTertiary">
              En fazla {HELP_VIDEO_MAX_SECONDS} saniye — şeridi sürükleyerek bölümü seç
            </AppText>
          </View>
        </View>

        <View style={[styles.preview, { height: previewH, borderColor: theme.colors.border }]}>
          {source ? (
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              surfaceType="textureView"
            />
          ) : null}
          <View style={styles.timeChip}>
            <AppText variant="caption" style={{ color: '#FFFFFF' }}>
              {formatSec(startSec)} – {formatSec(startSec + windowSec)}
            </AppText>
          </View>
        </View>

        {/* Zaman şeridi */}
        <View
          style={[styles.strip, { width: stripW, borderColor: theme.colors.border }]}
          {...timePan.panHandlers}
        >
          {strip.length > 0 ? (
            strip.map((frame) => (
              <Image
                key={frame.timeMs}
                source={{ uri: frame.uri }}
                style={[styles.stripFrame, { width: stripW / STRIP_FRAMES }]}
              />
            ))
          ) : (
            <View style={[styles.stripFrame, styles.flex]} />
          )}
          {canTrim ? (
            <View
              pointerEvents="none"
              style={[
                styles.stripWindow,
                {
                  left: windowLeft,
                  width: windowW,
                  borderColor: theme.colors.primary,
                },
              ]}
            />
          ) : null}
        </View>
        <AppText variant="caption" color="textTertiary" align="center">
          Seçilen bölüm: {formatSec(windowSec)} · toplam {formatSec(durationSec)}
        </AppText>

        {failed ? (
          <AppText variant="caption" color="danger" align="center">
            Video kırpılamadı; başka bir bölüm veya daha kısa bir video dene.
          </AppText>
        ) : null}

        <View style={[styles.footer, { paddingBottom: insets.bottom + 16 }]}>
          <Button
            label="Kırp ve Ekle"
            variant="primary"
            loading={busy}
            leftIcon={
              busy ? undefined : (
                <Ionicons name="cut-outline" size={16} color={theme.colors.onPrimary} />
              )
            }
            onPress={() => void confirm()}
          />
        </View>
        {busy ? (
          <View style={styles.busyOverlay}>
            <ActivityIndicator color={theme.colors.primary} />
            <AppText variant="caption" color="textSecondary">
              Video işleniyor…
            </AppText>
          </View>
        ) : null}
      </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, paddingHorizontal: 16, gap: 14 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  close: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  preview: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  timeChip: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  strip: {
    height: 56,
    flexDirection: 'row',
    alignSelf: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  stripFrame: { height: '100%' },
  stripWindow: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderWidth: 2.5,
    borderRadius: 10,
  },
  footer: { marginTop: 'auto' },
  busyOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '45%',
    alignItems: 'center',
    gap: 8,
  },
});
