import { useLocalSearchParams } from 'expo-router';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import { AppImage, AppText, Button, IconButton, Screen } from '@/components/ui';
import { loadVideoThumbnails } from '@/features/media/video-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

/** Caps'e dönüşen video bölümü — kullanıcı 2 veya 3 saniyelik pencere seçer. */
const WINDOW_OPTIONS = [2, 3] as const;
const STRIP_FRAMES = 8;
/** Önizleme kutusunun en yüksekliği. */
const PREVIEW_MAX_H = 340;

type StripThumb = { uri: string; timeMs: number };

/** Boyutsal kırpma oranı — `null` özgün kare. */
type CropAspect = { key: string; label: string; ratio: number | null };

const ASPECTS: CropAspect[] = [
  { key: 'original', label: 'Özgün', ratio: null },
  { key: '1:1', label: '1:1', ratio: 1 },
  { key: '4:5', label: '4:5', ratio: 4 / 5 },
  { key: '16:9', label: '16:9', ratio: 16 / 9 },
  { key: '9:16', label: '9:16', ratio: 9 / 16 },
];

/** Verilen oranda kutuya sığan en büyük kırpma dikdörtgeni. */
function fitRect(
  ratio: number | null,
  boxW: number,
  boxH: number,
): { w: number; h: number } {
  if (!ratio) {
    return { w: boxW, h: boxH };
  }
  if (boxW / boxH > ratio) {
    return { w: boxH * ratio, h: boxH };
  }
  return { w: boxW, h: boxW / ratio };
}

function formatSec(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

/**
 * Videodan caps üretimi:
 * 1. Zaman şeridinden 3 saniyelik pencere sürüklenir; oynatıcı pencereyi
 *    döngüler.
 * 2. Boyutsal kırpma: oran çipleri + önizleme üzerinde sürüklenebilen
 *    kırpma çerçevesi.
 * 3. "Caps yap" pencere başındaki kareyi çıkarır, kırpma çerçevesine göre
 *    `expo-image-manipulator` ile boyutsal kırpar ve düzenleyiciye taşır.
 */
export default function CapsTrimScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const { width: screenW } = useWindowDimensions();
  const params = useLocalSearchParams<{
    src?: string;
    dur?: string;
    w?: string;
    h?: string;
  }>();

  const src = typeof params.src === 'string' ? params.src : '';
  const pickedMs = Math.max(0, Number(params.dur) || 0);
  const srcRatio =
    (Number(params.w) || 0) > 0 && (Number(params.h) || 0) > 0
      ? Number(params.w) / Number(params.h)
      : 16 / 9;

  const supported = Platform.OS !== 'web' && loadVideoThumbnails() !== null;

  const [measuredSec, setMeasuredSec] = useState(0);
  const durationSec = pickedMs > 0 ? pickedMs / 1000 : measuredSec;
  // Pencere uzunluğu seçimi: 2 veya 3 saniye; video kısaysa süreye kısalır.
  const [winChoice, setWinChoice] = useState<number>(3);
  const windowSec = Math.min(winChoice, durationSec || winChoice);
  const maxStartSec = Math.max(0, durationSec - windowSec);
  const canTrim = supported && durationSec > windowSec + 0.1;

  const [startSec, setStartSec] = useState(0);
  const [strip, setStrip] = useState<StripThumb[]>([]);
  const [aspect, setAspect] = useState<CropAspect>({
    key: 'original',
    label: 'Özgün',
    ratio: null,
  });
  const [cropX, setCropX] = useState(0);
  const [cropY, setCropY] = useState(0);
  const [busy, setBusy] = useState(false);
  const [unsupported] = useState(!supported);

  const player = useVideoPlayer(src ? src : null, (instance) => {
    instance.muted = true;
    instance.loop = false;
  });

  // Oynatıcıdan süre ölçümü (seçici süre vermediyse geri dönüş yolu).
  useEffect(() => {
    if (pickedMs > 0 || !src) {
      return;
    }
    const timer = setInterval(() => {
      try {
        const d = player.duration;
        if (Number.isFinite(d) && d > 0) {
          setMeasuredSec(d);
          clearInterval(timer);
        }
      } catch {
        // henüz hazır değil
      }
    }, 300);
    return () => clearInterval(timer);
  }, [pickedMs, src, player]);

  // Şerit kareleri: süre boyunca eşit aralıklarla küçük önizleme.
  useEffect(() => {
    if (!supported || !src || durationSec <= 0) {
      return;
    }
    let alive = true;
    const thumbnails = loadVideoThumbnails();
    if (!thumbnails) {
      return;
    }
    const totalMs = durationSec * 1000;
    const times = Array.from({ length: STRIP_FRAMES }, (_, i) =>
      Math.round((i / (STRIP_FRAMES - 1)) * Math.max(0, totalMs - 50)),
    );
    Promise.all(
      times.map(async (time) => {
        try {
          const shot = await thumbnails.getThumbnailAsync(src, { time, quality: 0.5 });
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
  }, [src, durationSec, supported]);

  // Seçilen pencereyi döngüle: play head pencere sonunu geçince başa sar.
  useEffect(() => {
    if (!src) {
      return;
    }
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
        // kapanırken yarış — bir sonraki temizlikte durur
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
  }, [src, startSec, windowSec, player]);

  // ── Zaman şeridi sürükleme ──────────────────────────────────────────
  const stripW = screenW - 32;
  const windowW = canTrim
    ? Math.min(stripW, Math.max(48, stripW * (windowSec / durationSec)))
    : stripW;

  const timePan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => canTrim,
        onMoveShouldSetPanResponder: () => canTrim,
        onPanResponderGrant: () => haptics.tap(),
        onPanResponderMove: (e) => {
          // locationX şerit görünümüne göre — parmak konumu pencere merkezi.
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

  // ── Boyutsal kırpma çerçevesi ───────────────────────────────────────
  // Kutu her zaman video oranında tutulur (cover = karenin tamamı görünür);
  // aksi halde çerçeve konumu kare piksellerine yanlış eşlenirdi. Uzun
  // portre videolarda yükseklik tavanına genişlik de orantılı kenetlenir.
  const displayRatio = Math.min(3, Math.max(0.3, srcRatio));
  let previewW = stripW;
  let previewH = previewW / displayRatio;
  if (previewH > PREVIEW_MAX_H) {
    previewW *= PREVIEW_MAX_H / previewH;
    previewH = PREVIEW_MAX_H;
  }
  const cropSize = fitRect(aspect.ratio, previewW, previewH);
  const cropMaxX = Math.max(0, previewW - cropSize.w);
  const cropMaxY = Math.max(0, previewH - cropSize.h);

  // Oran seçimi: çerçeve yeni oranla ortalanır.
  const chooseAspect = (item: CropAspect) => {
    haptics.selection();
    setAspect(item);
    const size = fitRect(item.ratio, previewW, previewH);
    setCropX(Math.max(0, (previewW - size.w) / 2));
    setCropY(Math.max(0, (previewH - size.h) / 2));
  };

  // Kırpma çerçevesi sürükleme: `drag` closure'da yaşar — jest ortasında
  // responder yeniden kurulmaz; görünür konum state aynasından okunur.
  const cropPan = useMemo(() => {
    const drag = { x: cropMaxX / 2, y: cropMaxY / 2, sx: 0, sy: 0 };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, g) =>
        Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
      onPanResponderGrant: () => {
        haptics.selection();
        drag.sx = drag.x;
        drag.sy = drag.y;
      },
      onPanResponderMove: (_e, g) => {
        drag.x = Math.min(cropMaxX, Math.max(0, drag.sx + g.dx));
        drag.y = Math.min(cropMaxY, Math.max(0, drag.sy + g.dy));
        setCropX(drag.x);
        setCropY(drag.y);
      },
    });
  }, [cropMaxX, cropMaxY]);

  const confirm = async () => {
    if (busy || !src) {
      return;
    }
    const thumbnails = loadVideoThumbnails();
    if (!thumbnails) {
      Alert.alert('Caps', 'Videodan kare seçimi bu cihazda desteklenmiyor.');
      return;
    }
    setBusy(true);
    try {
      // 1) Pencere başındaki kareyi çıkar. Seçilen an videonun sonunu
      // aşarsa son güvenli ana kenetlenir; kare hâlâ alınamazsa t=0 denenir.
      let shot: { uri: string; width?: number; height?: number } | null = null;
      const endMs = Math.max(
        0,
        Math.round(durationSec > 0 ? durationSec * 1000 - 100 : startSec * 1000),
      );
      const timeMs = Math.min(Math.round(startSec * 1000), endMs);
      try {
        shot = await thumbnails.getThumbnailAsync(src, { time: timeMs, quality: 0.9 });
      } catch {
        shot = await thumbnails.getThumbnailAsync(src, { time: 0, quality: 0.8 });
      }
      if (!shot?.uri) {
        throw new Error('boş kare');
      }
      let uri = shot.uri;
      let fw = shot.width ?? 0;
      let fh = shot.height ?? 0;

      // 2) Boyutsal kırpma dikdörtgeni — çerçevenin kareye oranlı konumu
      // kare/video pikseline çevrilir (getThumbnailAsync video çözünürlüğünde
      // kare üretir). Kırpma kareye ve videoya aynen uygulanır.
      let cropRect: { x: number; y: number; w: number; h: number } | null = null;
      if (aspect.ratio && fw > 0 && fh > 0 && previewW > 0 && previewH > 0) {
        const scaleX = fw / previewW;
        const scaleY = fh / previewH;
        const cw = Math.min(fw, Math.max(1, Math.round(cropSize.w * scaleX)));
        const ch = Math.min(fh, Math.max(1, Math.round(cropSize.h * scaleY)));
        const cx = Math.min(
          Math.max(0, fw - cw),
          Math.max(0, Math.round(cropX * scaleX)),
        );
        const cy = Math.min(
          Math.max(0, fh - ch),
          Math.max(0, Math.round(cropY * scaleY)),
        );
        cropRect = { x: cx, y: cy, w: cw, h: ch };
        const context = ImageManipulator.manipulate(uri);
        context.crop({ originX: cx, originY: cy, width: cw, height: ch });
        const rendered = await context.renderAsync();
        const saved = await rendered.saveAsync({
          compress: 0.9,
          format: SaveFormat.JPEG,
        });
        uri = saved.uri;
        fw = saved.width ?? cw;
        fh = saved.height ?? ch;
      }

      haptics.success();
      router.replace({
        pathname: '/caps/editor',
        params: {
          video: src,
          vs: String(Math.round(startSec * 1000)),
          vd: String(Math.round(Math.min(winChoice * 1000, (durationSec - startSec) * 1000))),
          cx: String(cropRect?.x ?? 0),
          cy: String(cropRect?.y ?? 0),
          cw: String(cropRect?.w ?? fw),
          ch: String(cropRect?.h ?? fh),
          poster: uri,
          w: String(fw),
          h: String(fh),
        },
      } as never);
    } catch (error) {
      Alert.alert(
        'Caps',
        error instanceof Error && error.message
          ? `Kare çıkarılamadı: ${error.message}`
          : 'Kare çıkarılamadı. Başka bir bölüm dene.',
      );
    } finally {
      setBusy(false);
    }
  };

  const windowLeft =
    canTrim && maxStartSec > 0 ? (startSec / maxStartSec) * (stripW - windowW) : 0;

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          variant="surface"
          size={20}
          onPress={() => router.back()}
        />
        <View style={{ flex: 1 }}>
          <AppText variant="h3">Videodan caps</AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            Bölüm seç + çerçeveyi sürükle
          </AppText>
        </View>
      </View>

      {!src || unsupported ? (
        <View style={styles.center}>
          <AppText variant="body" color="textSecondary" style={{ textAlign: 'center' }}>
            {unsupported
              ? 'Videodan kare seçimi bu cihazda desteklenmiyor.'
              : 'Video bulunamadı.'}
          </AppText>
        </View>
      ) : (
        <View style={styles.body}>
          {/* Önizleme + kırpma çerçevesi */}
          <View
            style={[
              styles.preview,
              {
                width: previewW,
                height: previewH,
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <VideoView
              player={player}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
              nativeControls={false}
              allowsPictureInPicture={false}
              surfaceType="textureView"
            />
            {/* Sürüklenebilir kırpma çerçevesi */}
            <View
              {...cropPan.panHandlers}
              style={[
                styles.cropBox,
                {
                  left: cropX,
                  top: cropY,
                  width: cropSize.w,
                  height: cropSize.h,
                  borderColor: '#FFFFFF',
                },
              ]}
            >
              <View style={[styles.cropCorner, { top: -2, left: -2 }]} />
              <View style={[styles.cropCorner, { top: -2, right: -2 }]} />
              <View style={[styles.cropCorner, { bottom: -2, left: -2 }]} />
              <View style={[styles.cropCorner, { bottom: -2, right: -2 }]} />
            </View>
          </View>

          {/* Oran çipleri */}
          <View style={styles.aspectRow}>
            {ASPECTS.map((item) => {
              const active = aspect.key === item.key;
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  onPress={() => chooseAspect(item)}
                  style={[
                    styles.aspectChip,
                    {
                      backgroundColor: active
                        ? theme.colors.primary
                        : theme.colors.surfaceMuted,
                      borderColor: active
                        ? theme.colors.primary
                        : theme.colors.border,
                    },
                  ]}
                >
                  <AppText
                    variant="caption"
                    style={{
                      color: active ? '#fff' : theme.colors.text,
                      fontWeight: '600',
                    }}
                  >
                    {item.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          {/* Pencere uzunluğu: 2 veya 3 saniye */}
          <View style={styles.aspectRow}>
            {WINDOW_OPTIONS.map((sec) => {
              const active = sec === winChoice;
              return (
                <Pressable
                  key={sec}
                  accessibilityRole="button"
                  accessibilityLabel={`${sec} saniyelik bölüm`}
                  onPress={() => {
                    setWinChoice(sec);
                    // Pencere büyürse başlangıç sona taşabilir — içeri sıkıştır.
                    setStartSec((cur) =>
                      Math.min(cur, Math.max(0, durationSec - Math.min(sec, durationSec))),
                    );
                    haptics.tap();
                  }}
                  style={[
                    styles.aspectChip,
                    {
                      backgroundColor: active
                        ? theme.colors.primary
                        : theme.colors.surfaceMuted,
                      borderColor: active
                        ? theme.colors.primary
                        : theme.colors.border,
                    },
                  ]}
                >
                  <AppText
                    variant="caption"
                    style={{
                      color: active ? '#fff' : theme.colors.text,
                      fontWeight: '600',
                    }}
                  >
                    {sec} sn
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          {/* Zaman şeridi */}
          <View style={styles.stripWrap}>
            <View
              style={[
                styles.strip,
                {
                  width: stripW,
                  backgroundColor: theme.colors.surfaceMuted,
                  borderColor: theme.colors.border,
                },
              ]}
              {...timePan.panHandlers}
            >
              {strip.map((f, i) => (
                <AppImage
                  key={`${f.timeMs}-${i}`}
                  source={{ uri: f.uri }}
                  style={{ width: stripW / STRIP_FRAMES, height: '100%' }}
                />
              ))}
              {strip.length === 0 && (
                <View style={styles.stripLoading}>
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                </View>
              )}
              <View
                pointerEvents="none"
                style={[
                  styles.window,
                  {
                    left: windowLeft,
                    width: windowW,
                    borderColor: theme.colors.primary,
                    backgroundColor: `${theme.colors.primary}26`,
                  },
                ]}
              />
            </View>
            <View style={styles.stripMeta}>
              <AppText variant="caption" color="textTertiary">
                {formatSec(startSec)}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {durationSec > 0 ? formatSec(durationSec) : '—'}
              </AppText>
            </View>
          </View>

          <AppText variant="caption" color="textSecondary" style={styles.hint}>
            {canTrim
              ? `Şeridi sürükle (${winChoice} sn) + çerçeveyle kırp`
              : 'Bu video kısa — kareyi çerçeveyle kırp.'}
          </AppText>

          <Button
            label={busy ? 'Kare hazırlanıyor…' : 'Caps yap'}
            onPress={() => void confirm()}
            disabled={busy}
            loading={busy}
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => router.back()}
            style={styles.cancel}
          >
            <AppText variant="label" color="textSecondary">
              Vazgeç
            </AppText>
          </Pressable>
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  body: { flex: 1, paddingHorizontal: 16, gap: 12 },
  preview: {
    overflow: 'hidden',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignSelf: 'center',
  },
  cropBox: {
    position: 'absolute',
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  cropCorner: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderColor: '#FFFFFF',
    borderWidth: 2,
  },
  aspectRow: { flexDirection: 'row', gap: 8, justifyContent: 'center' },
  aspectChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  stripWrap: { gap: 6 },
  strip: {
    height: 56,
    flexDirection: 'row',
    overflow: 'hidden',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  stripLoading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  window: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    borderWidth: 2,
    borderRadius: 10,
  },
  stripMeta: { flexDirection: 'row', justifyContent: 'space-between' },
  hint: { textAlign: 'center' },
  cancel: { alignItems: 'center', paddingVertical: 8 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
  },
});
