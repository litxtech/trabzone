import { useLocalSearchParams } from 'expo-router';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import { AppImage, AppText, Button, IconButton, Screen } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

/** Önizleme kutusunun en yüksekliği. */
const PREVIEW_MAX_H = 340;
/** Kırpma çerçevesinin en küçük kenarı (kutu pikseli). */
const MIN_CROP = 56;
/** Görsel yakınlaştırma üst sınırı (cover oturuşunun katı). */
const MAX_ZOOM = 4;
/**
 * Editöre taşınan kaynağın uzun kenarı. Dışa aktarma 720px olduğu için
 * 1600px fazlasıyla yeterli; kamera çözünürlüğündeki (4000px+) orijinal
 * dosya SVG katmanlarını ve `toDataURL` çıktısını gereksiz yavaşlatırdı.
 */
const MAX_SOURCE_SIDE = 1600;

/** Boyutsal kırpma oranı — `null` serbest/özgün kare. */
type CropAspect = { key: string; label: string; ratio: number | null };

const ASPECTS: CropAspect[] = [
  { key: 'original', label: 'Özgün', ratio: null },
  { key: 'free', label: 'Serbest', ratio: null },
  { key: '1:1', label: '1:1', ratio: 1 },
  { key: '4:5', label: '4:5', ratio: 4 / 5 },
  { key: '16:9', label: '16:9', ratio: 16 / 9 },
  { key: '9:16', label: '9:16', ratio: 9 / 16 },
];

type Rect = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

/** Çerçeve durumu + görsel dönüşümü tek ref'te — jest closure'ları taze okur. */
type CropState = {
  rect: Rect;
  zoom: number;
  pan: Point;
};

type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const CORNER_HANDLES: HandleId[] = ['nw', 'ne', 'se', 'sw'];
const ALL_HANDLES: HandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Caps'e dönüşen fotoğraf kırpma ekranı:
 * 1. Görsel cover oturuşuyla kutuyu kaplar; iki parmakla yakınlaştırma
 *    (zoom) ve tek parmakla kaydırma (pan) serbest — çerçeve her zaman
 *    geçerli bir görüntü bölgesine denk gelir.
 * 2. Kırpma çerçevesi serbest dikdörtgen: içeriden sürüklenerek taşınır,
 *    köşe/kenar tutamaçlarıyla yeniden boyutlanır. Oran çipleri seçilirse
 *    yalnızca köşeler görünür ve oran korunur.
 * 3. "Devam" seçilen bölgeyi `expo-image-manipulator` ile kırpar,
 *    uzun kenarı 1600px'e indirger ve düzenleyiciye taşır.
 */
export default function CapsCropScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const { width: screenW } = useWindowDimensions();
  const params = useLocalSearchParams<{
    src?: string;
    w?: string;
    h?: string;
  }>();

  const src = typeof params.src === 'string' ? params.src : '';
  const [dims, setDims] = useState(() => ({
    w: Number(params.w) || 0,
    h: Number(params.h) || 0,
  }));
  const srcRatio = dims.w > 0 && dims.h > 0 ? dims.w / dims.h : 1;

  const [aspect, setAspect] = useState<CropAspect>(() => ASPECTS[1] ?? ASPECTS[0]!); // Serbest
  const [crop, setCrop] = useState<CropState>({
    rect: { x: 0, y: 0, w: 1, h: 1 },
    zoom: 1,
    pan: { x: 0, y: 0 },
  });
  // Jest callback'leri için son state — efekt içinde senkronlanır.
  const cropRef = useRef(crop);
  useEffect(() => {
    cropRef.current = crop;
  }, [crop]);
  const [busy, setBusy] = useState(false);

  // Önizleme kutusu görüntü oranındadır; aşırı oranlar [0.3, 3] aralığına
  // kenetlenir (cover yerleşimi taşmayı gizler, çerçeve yine de tüm
  // görüntüye erişebilir).
  const stripW = screenW - 32;
  const displayRatio = Math.min(3, Math.max(0.3, srcRatio));
  let previewW = stripW;
  let previewH = previewW / displayRatio;
  if (previewH > PREVIEW_MAX_H) {
    previewW *= PREVIEW_MAX_H / previewH;
    previewH = PREVIEW_MAX_H;
  }

  // cover yerleşimi: görüntü her zaman kutuyu kaplar; zoom>1 büyütür,
  // pan görüntüyü kaydırır (görüntü hep kutuyu kaplayacak şekilde kenetli).
  const coverW = Math.max(previewW, previewH * srcRatio);
  const coverH = coverW / srcRatio;
  const coverOX = (previewW - coverW) / 2;
  const coverOY = (previewH - coverH) / 2;

  /** Görüntünün ekrandaki dikdörtgeni (kutu koordinatı). */
  const imageRect = (s: CropState): Rect => ({
    x: coverOX + s.pan.x - (coverW * (s.zoom - 1)) / 2,
    y: coverOY + s.pan.y - (coverH * (s.zoom - 1)) / 2,
    w: coverW * s.zoom,
    h: coverH * s.zoom,
  });

  /** Pan'ı, görüntü kutuyu kaplayacak şekilde sınırlar. */
  const clampPan = (zoom: number, px: number, py: number): Point => {
    const w = coverW * zoom;
    const h = coverH * zoom;
    const x0 = coverOX - (coverW * (zoom - 1)) / 2;
    const y0 = coverOY - (coverH * (zoom - 1)) / 2;
    return {
      x: clamp(px, previewW - w - x0, -x0),
      y: clamp(py, previewH - h - y0, -y0),
    };
  };

  // İlk yerleşim + ölçüler değişince (dönüş, onLoad fallback) çerçeveyi
  // ortalanmış %75 boyutla sıfırla.
  const metricsKey = `${previewW.toFixed(1)}x${previewH.toFixed(1)}@${srcRatio.toFixed(3)}`;
  const placedKey = useRef('');
  useEffect(() => {
    if (metricsKey === placedKey.current) {
      return;
    }
    placedKey.current = metricsKey;
    const w = Math.min(previewW * 0.8, previewH * 0.8);
    setCrop({
      rect: {
        x: (previewW - w) / 2,
        y: (previewH - w) / 2,
        w,
        h: w,
      },
      zoom: 1,
      pan: { x: 0, y: 0 },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metricsKey]);

  // ── Görüntü: tek parmak kaydırma + iki parmak kıstır-bırak ──────────
  /* eslint-disable react-hooks/refs -- PanResponder callback'leri yalnızca
     jest anında çalışır; cropRef oralarda okunması gereken güncel değerdir. */
  const imagePan = useMemo(() => {
    const g = {
      mode: 'none' as 'pan' | 'pinch' | 'none',
      lx: 0,
      ly: 0,
      sx: 0,
      sy: 0,
      pd: 1,
      pz: 1,
      ppx: 0,
      ppy: 0,
      pmx: 0,
      pmy: 0,
    };
    type Touch = { locationX: number; locationY: number };
    const touchesOf = (e: {
      nativeEvent: { touches?: readonly Touch[] };
    }): readonly Touch[] => e.nativeEvent.touches ?? [];
    const dist = (t: readonly Touch[]) =>
      Math.hypot(t[1]!.locationX - t[0]!.locationX, t[1]!.locationY - t[0]!.locationY);
    const mid = (t: readonly Touch[]) => ({
      x: (t[0]!.locationX + t[1]!.locationX) / 2,
      y: (t[0]!.locationY + t[1]!.locationY) / 2,
    });
    const beginPinch = (t: readonly Touch[]) => {
      const s = cropRef.current;
      const m = mid(t);
      g.mode = 'pinch';
      g.pd = Math.max(1, dist(t));
      g.pz = s.zoom;
      g.ppx = s.pan.x;
      g.ppy = s.pan.y;
      g.pmx = m.x;
      g.pmy = m.y;
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, gs) =>
        gs.numberActiveTouches > 1 || Math.abs(gs.dx) > 4 || Math.abs(gs.dy) > 4,
      onPanResponderGrant: (e) => {
        const t = touchesOf(e);
        if (t.length >= 2) {
          beginPinch(t);
        } else {
          g.mode = 'pan';
          g.lx = t[0]?.locationX ?? 0;
          g.ly = t[0]?.locationY ?? 0;
          g.sx = cropRef.current.pan.x;
          g.sy = cropRef.current.pan.y;
        }
      },
      onPanResponderMove: (e) => {
        const t = touchesOf(e);
        if (t.length >= 2) {
          if (g.mode !== 'pinch') {
            beginPinch(t);
          }
          const m = mid(t);
          const zoom = clamp(g.pz * (dist(t) / g.pd), 1, MAX_ZOOM);
          const pan = clampPan(
            zoom,
            g.ppx + (m.x - g.pmx),
            g.ppy + (m.y - g.pmy),
          );
          setCrop((prev) => ({ ...prev, zoom, pan }));
        } else if (t.length === 1) {
          if (g.mode === 'pinch') {
            // İkinci parmak kalktı — kalan parmakla kaydırmaya devam.
            g.mode = 'pan';
            g.lx = t[0]!.locationX;
            g.ly = t[0]!.locationY;
            g.sx = cropRef.current.pan.x;
            g.sy = cropRef.current.pan.y;
          }
          const pan = clampPan(
            cropRef.current.zoom,
            g.sx + (t[0]!.locationX - g.lx),
            g.sy + (t[0]!.locationY - g.ly),
          );
          setCrop((prev) => ({ ...prev, pan }));
        }
      },
      onPanResponderRelease: () => {
        g.mode = 'none';
      },
      onPanResponderTerminate: () => {
        g.mode = 'none';
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewW, previewH, coverW, coverH, coverOX, coverOY, srcRatio]);

  // ── Çerçeve taşıma ───────────────────────────────────────────────────
  const framePan = useMemo(() => {
    const g = { x: 0, y: 0, w: 0, h: 0 };
    return PanResponder.create({
      onStartShouldSetPanResponder: (_e, gs) => gs.numberActiveTouches === 1,
      onMoveShouldSetPanResponder: (_e, gs) =>
        gs.numberActiveTouches === 1 && (Math.abs(gs.dx) > 3 || Math.abs(gs.dy) > 3),
      onPanResponderGrant: () => {
        haptics.selection();
        const r = cropRef.current.rect;
        g.x = r.x;
        g.y = r.y;
        g.w = r.w;
        g.h = r.h;
      },
      onPanResponderMove: (_e, gs) => {
        setCrop((prev) => ({
          ...prev,
          rect: {
            x: clamp(g.x + gs.dx, 0, previewW - g.w),
            y: clamp(g.y + gs.dy, 0, previewH - g.h),
            w: g.w,
            h: g.h,
          },
        }));
      },
    });
  }, [previewW, previewH]);

  // ── Tutamaçlar: kenar/köşe sürükleme ile yeniden boyutlandırma ────────
  const resizeRect = (
    id: HandleId,
    start: Rect,
    dx: number,
    dy: number,
  ): Rect => {
    // Kenar adayları: hareketli kenarlar sürüklenir, karşı kenar sabit.
    const movesLeft = id === 'w' || id === 'nw' || id === 'sw';
    const movesTop = id === 'n' || id === 'ne' || id === 'nw';
    const movesRight = id === 'e' || id === 'ne' || id === 'se';
    const movesBottom = id === 's' || id === 'se' || id === 'sw';
    let L = start.x;
    let R = start.x + start.w;
    let T = start.y;
    let B = start.y + start.h;
    if (movesLeft) L += dx;
    if (movesRight) R += dx;
    if (movesTop) T += dy;
    if (movesBottom) B += dy;

    // Minimum boyut: hareketli kenar karşı kenara MIN_CROP'tan fazla
    // yaklaşamaz.
    if (R - L < MIN_CROP) {
      if (movesLeft) L = R - MIN_CROP;
      else R = L + MIN_CROP;
    }
    if (B - T < MIN_CROP) {
      if (movesTop) T = B - MIN_CROP;
      else B = T + MIN_CROP;
    }

    // Oran kilidi (köşe tutamaçları): oranı koruyarak yeniden hesapla.
    // Hareket etmeyen köşe sabit kalır; yeni w/h o köşeden türetilir.
    const ratio = aspect.ratio;
    if (ratio && CORNER_HANDLES.includes(id)) {
      let w = R - L;
      let h = B - T;
      if (w / h > ratio) {
        w = h * ratio;
      } else {
        h = w / ratio;
      }
      if (movesLeft) {
        L = R - w;
      } else {
        R = L + w;
      }
      if (movesTop) {
        T = B - h;
      } else {
        B = T + h;
      }
    }

    // Kutu sınırlarına kenetle.
    if (movesLeft) {
      L = Math.max(0, L);
    } else {
      R = Math.min(previewW, R);
    }
    if (movesTop) {
      T = Math.max(0, T);
    } else {
      B = Math.min(previewH, B);
    }
    // Sınır kenetleme sonrası tekrar min-boyut garantisi.
    if (R - L < MIN_CROP) {
      if (movesLeft) L = Math.max(0, R - MIN_CROP);
      else R = Math.min(previewW, L + MIN_CROP);
    }
    if (B - T < MIN_CROP) {
      if (movesTop) T = Math.max(0, B - MIN_CROP);
      else B = Math.min(previewH, T + MIN_CROP);
    }

    return { x: Math.min(L, R), y: Math.min(T, B), w: R - L, h: B - T };
  };

  const handlePans = useMemo(() => {
    const make = (id: HandleId) => {
      const g = { x: 0, y: 0, w: 0, h: 0 };
      return PanResponder.create({
        onStartShouldSetPanResponder: (_e, gs) => gs.numberActiveTouches === 1,
        onMoveShouldSetPanResponder: (_e, gs) =>
          gs.numberActiveTouches === 1 && (Math.abs(gs.dx) > 2 || Math.abs(gs.dy) > 2),
        onPanResponderGrant: () => {
          haptics.selection();
          const r = cropRef.current.rect;
          g.x = r.x;
          g.y = r.y;
          g.w = r.w;
          g.h = r.h;
        },
        onPanResponderMove: (_e, gs) => {
          const rect = resizeRect(
            id,
            { x: g.x, y: g.y, w: g.w, h: g.h },
            gs.dx,
            gs.dy,
          );
          setCrop((prev) => ({ ...prev, rect }));
        },
      });
    };
    return {
      nw: make('nw'),
      n: make('n'),
      ne: make('ne'),
      e: make('e'),
      se: make('se'),
      s: make('s'),
      sw: make('sw'),
      w: make('w'),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewW, previewH, aspect.ratio]);
  /* eslint-enable react-hooks/refs */

  // ── Oran çipleri ─────────────────────────────────────────────────────
  const chooseAspect = (item: CropAspect) => {
    haptics.selection();
    setAspect(item);
    if (item.key === 'original') {
      // Özgün: çerçeve tüm kutu + görsel dönüşümü sıfırlanır.
      setCrop({
        rect: { x: 0, y: 0, w: previewW, h: previewH },
        zoom: 1,
        pan: { x: 0, y: 0 },
      });
      return;
    }
    if (item.ratio) {
      // Oran çipleri: görüntü alanına sığan en büyük çerçeve ortalanır.
      const size = fitLargest(item.ratio, previewW, previewH);
      setCrop((prev) => ({
        ...prev,
        rect: {
          x: (previewW - size.w) / 2,
          y: (previewH - size.h) / 2,
          w: size.w,
          h: size.h,
        },
      }));
    }
    // 'free': çerçeve olduğu gibi kalır.
  };

  const confirm = async () => {
    if (busy || !src || dims.w <= 0 || dims.h <= 0) {
      return;
    }
    const s = cropRef.current;
    const img = imageRect(s);
    // Görüntü piksellerine ölçek — cover oranı iki eksende de aynı.
    const scale = dims.w / img.w;
    const rawX = Math.round((s.rect.x - img.x) * scale);
    const rawY = Math.round((s.rect.y - img.y) * scale);
    const cropRect = {
      x: clamp(rawX, 0, dims.w - 1),
      y: clamp(rawY, 0, dims.h - 1),
      w: Math.min(dims.w, Math.max(1, Math.round(s.rect.w * scale))),
      h: Math.min(dims.h, Math.max(1, Math.round(s.rect.h * scale))),
    };
    // x+w / y+h taşmasın — kenar durumlarında w/h'yi kırp.
    cropRect.w = Math.min(cropRect.w, dims.w - cropRect.x);
    cropRect.h = Math.min(cropRect.h, dims.h - cropRect.y);
    const isFullImage =
      cropRect.x <= 1 &&
      cropRect.y <= 1 &&
      cropRect.w >= dims.w - 2 &&
      cropRect.h >= dims.h - 2;
    const outW = isFullImage ? dims.w : cropRect.w;
    const outH = isFullImage ? dims.h : cropRect.h;
    const needsResize = Math.max(outW, outH) > MAX_SOURCE_SIDE;

    // Tam görüntü + küçük dosya: encode bile gerekmez.
    if (isFullImage && !needsResize) {
      haptics.success();
      router.replace({
        pathname: '/caps/editor',
        params: { src, w: String(dims.w), h: String(dims.h) },
      } as never);
      return;
    }

    setBusy(true);
    try {
      const context = ImageManipulator.manipulate(src);
      if (!isFullImage) {
        context.crop({
          originX: cropRect.x,
          originY: cropRect.y,
          width: cropRect.w,
          height: cropRect.h,
        });
      }
      if (needsResize) {
        context.resize(
          outW >= outH ? { width: MAX_SOURCE_SIDE } : { height: MAX_SOURCE_SIDE },
        );
      }
      const rendered = await context.renderAsync();
      const saved = await rendered.saveAsync({
        compress: 0.85,
        format: SaveFormat.JPEG,
      });
      const scaleDown = needsResize ? MAX_SOURCE_SIDE / Math.max(outW, outH) : 1;

      haptics.success();
      router.replace({
        pathname: '/caps/editor',
        params: {
          src: saved.uri,
          w: String(saved.width ?? Math.round(outW * scaleDown)),
          h: String(saved.height ?? Math.round(outH * scaleDown)),
        },
      } as never);
    } catch (error) {
      Alert.alert(
        'Caps',
        error instanceof Error && error.message
          ? `Görsel kırpılamadı: ${error.message}`
          : 'Görsel kırpılamadı. Tekrar dene.',
      );
    } finally {
      setBusy(false);
    }
  };

  const s = crop;
  const img = imageRect(s);
  const zoomed = s.zoom > 1.01 || s.pan.x !== 0 || s.pan.y !== 0;
  const handles = aspect.ratio ? CORNER_HANDLES : ALL_HANDLES;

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
          <AppText variant="h3">Görseli kırp</AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            Çerçeve + kıstır-bırak
          </AppText>
        </View>
      </View>

      {!src ? (
        <View style={styles.center}>
          <AppText variant="body" color="textSecondary" style={{ textAlign: 'center' }}>
            Görsel bulunamadı.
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
            {/* Kaydırılabilir/yakınlaştırılabilir görüntü katmanı */}
            <View style={StyleSheet.absoluteFill} {...imagePan.panHandlers}>
              <AppImage
                source={{ uri: src }}
                style={{
                  position: 'absolute',
                  left: img.x,
                  top: img.y,
                  width: img.w,
                  height: img.h,
                }}
                contentFit="cover"
                transition={0}
                onLoad={(event) => {
                  const sd = event.source;
                  if (sd?.width && sd?.height && !dims.w) {
                    setDims({ w: sd.width, h: sd.height });
                  }
                }}
              />
            </View>

            {/* Sürüklenebilir kırpma çerçevesi */}
            <View
              {...framePan.panHandlers}
              style={[
                styles.cropBox,
                {
                  left: s.rect.x,
                  top: s.rect.y,
                  width: s.rect.w,
                  height: s.rect.h,
                  borderColor: '#FFFFFF',
                },
              ]}
            >
              {handles.map((id) => {
                const isCorner = id.length === 2;
                const isLeft = id.includes('w');
                const isRight = id.includes('e');
                const isTop = id.includes('n');
                const isBottom = id.includes('s');
                const cx = isLeft ? 0 : isRight ? s.rect.w : s.rect.w / 2;
                const cy = isTop ? 0 : isBottom ? s.rect.h : s.rect.h / 2;
                return (
                  <View
                    key={id}
                    {...handlePans[id].panHandlers}
                    style={[
                      styles.handle,
                      {
                        left: cx - 11,
                        top: cy - 11,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.handleDot,
                        isCorner && styles.handleDotCorner,
                      ]}
                    />
                  </View>
                );
              })}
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

          <AppText variant="caption" color="textSecondary" style={styles.hint}>
            {aspect.ratio
              ? 'Köşeleri sürükle veya iki parmakla yakınlaştır.'
              : 'Köşe/kenar tutamaçlarıyla boyutlandır, içeriden taşı, iki parmakla yakınlaştır.'}
          </AppText>

          {zoomed ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setCrop((prev) => ({ ...prev, zoom: 1, pan: { x: 0, y: 0 } }));
                haptics.selection();
              }}
              style={styles.resetBtn}
            >
              <AppText variant="caption" color="primaryDeep">
                Yakınlaştırmayı sıfırla
              </AppText>
            </Pressable>
          ) : null}

          <Button
            label={busy ? 'Görsel hazırlanıyor…' : 'Devam'}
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

/** Verilen oranda kutuya sığan en büyük dikdörtgen. */
function fitLargest(ratio: number, boxW: number, boxH: number): { w: number; h: number } {
  if (boxW / boxH > ratio) {
    return { w: boxH * ratio, h: boxH };
  }
  return { w: boxW, h: boxW / ratio };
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
  handle: {
    position: 'absolute',
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleDot: {
    width: 10,
    height: 10,
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.4)',
  },
  handleDotCorner: {
    borderRadius: 5,
    width: 12,
    height: 12,
  },
  aspectRow: { flexDirection: 'row', gap: 8, justifyContent: 'center', flexWrap: 'wrap' },
  aspectChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hint: { textAlign: 'center' },
  resetBtn: { alignItems: 'center', paddingVertical: 4 },
  cancel: { alignItems: 'center', paddingVertical: 8 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 10,
  },
});
