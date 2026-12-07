import { Image, type ImageRef } from 'expo-image';
import * as FileSystem from 'expo-file-system/legacy';
import Svg, { Circle, ClipPath, Defs, Image as SvgImage, Polygon, Text as SvgText } from 'react-native-svg';
import { useTheme } from '@/theme/ThemeProvider';
import { publicMediaUrl, type MediaBucket } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { MapPoint, MapPointKind } from '../types';
import { PREMIUM_MARKER, initialsFor, markerTone, toneColor } from '../utils/map-theme';
import { MapCanvasFallback } from './MapCanvasFallback';
import type { MapCanvasProps } from './map-canvas-types';

type ExpoMapsModule = typeof import('expo-maps');

type AppleMapHandle = import('expo-maps').AppleMaps.MapView;

/**
 * iOS harita motoru: native Apple Maps (MapKit).
 *
 * Native modül eski bir dev-client derlemesinde yoksa uygulama çökmez; dürüst
 * bir geri dönüş ekranı gösterilir.
 */
let expoMaps: ExpoMapsModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expoMaps = require('expo-maps') as ExpoMapsModule;
} catch {
  expoMaps = null;
}

/**
 * Annotation ikon boyutu (px). MapKit bunu 50×50 düz çizer; köşeleri
 * şeffaf dairesel PNG verilirse haritada çember avatar görünür.
 */
const AVATAR_ICON_PX = 96;

/** Aynı anda rasterlenebilecek avatar sayısı; gerisi sıraya girer. */
const AVATAR_RASTER_CONCURRENCY = 6;

/**
 * Annotation ikon varyantı: aynı URL farklı görünümle çizilebilir.
 * - `avatar`: beyaz halkalı çember (kişi/konum)
 * - `post`: vurgu renkli halkalı çember (gönderi küçük resmi)
 * - `story-unseen`: canlı mavi halka (görülmemiş hikâye)
 * - `story-seen`: soluk halka (görülmüş hikâye)
 */
type IconVariant = 'avatar' | 'post' | 'story-unseen' | 'story-seen' | 'cluster';

type IconSource = { url: string; variant: IconVariant; badge?: string };

/** Önbellek anahtarı: varyant + URL + rozet; aynı URL farklı rozette rasterlenebilir. */
function iconCacheKey(source: IconSource): string {
  return `${source.variant}:${source.url}:${source.badge ?? ''}`;
}

/** İşaret için annotation ikonu kaynağı; yoksa monogram/sembole düşülür. */
function iconSourceFor(point: MapPoint): IconSource | null {
  const avatar = point.avatarUrl ?? mediaPublicUrl('avatar', point.avatarPath);
  if (point.kind === 'cluster') {
    // Aynı-bölge kümesi: önizleme üyesinin görseli + üye sayısı rozeti.
    const preview = (point.meta as { preview?: MapPoint } | undefined)?.preview;
    if (
      preview &&
      (preview.kind === 'post' || preview.kind === 'reel' || preview.kind === 'story')
    ) {
      const inner = iconSourceFor(preview);
      if (inner) {
        return { url: inner.url, variant: 'cluster', badge: String(point.count ?? '') };
      }
    }
    return null;
  }
  if (point.kind === 'story') {
    if (!avatar) {
      return null;
    }
    const unseen = (point.meta as { unseen?: boolean } | undefined)?.unseen === true;
    return { url: avatar, variant: unseen ? 'story-unseen' : 'story-seen' };
  }
  if (point.kind === 'post' || point.kind === 'reel') {
    const meta = point.meta as
      | { media?: { path?: string }[]; bucket?: Exclude<MediaBucket, 'message-media'> }
      | undefined;
    const media = meta?.media;
    const thumb = Array.isArray(media) && media[0]?.path
      ? publicMediaUrl(meta?.bucket ?? 'posts', media[0].path)
      : null;
    const url = thumb ?? avatar;
    return url ? { url, variant: 'post' } : null;
  }
  // Check-in yığını (aynı mekânda birden çok kişi): ilk avatar + kişi
  // sayısı rozeti — tek pin, üst üste binme yok.
  const group = (point.meta?.group as unknown[] | undefined) ?? [];
  if (point.kind === 'checkin' && group.length > 1 && avatar) {
    return { url: avatar, variant: 'avatar', badge: String(group.length) };
  }
  return avatar ? { url: avatar, variant: 'avatar' } : null;
}

function hashAvatarUrl(key: string): string {
  let hash = 5381;
  for (let i = 0; i < key.length; i++) {
    hash = ((hash << 5) + hash + key.charCodeAt(i)) | 0;
  }
  return (hash >>> 0).toString(36);
}

const SF_SYMBOL: Record<Exclude<MapPointKind, 'cluster'>, string> = {
  friend: 'person.fill',
  ride_offer: 'car.fill',
  ride_request: 'figure.walk',
  event: 'calendar',
  place: 'mappin.circle.fill',
  real_estate: 'house.fill',
  live: 'dot.radiowaves.left.and.right',
  reel: 'play.rectangle.fill',
  story: 'circle.dashed',
  post: 'photo.fill',
  help: 'questionmark.circle.fill',
  capital: 'crown.fill',
  checkin: 'mappin.circle.fill',
};

/**
 * Annotation'a taşınan türlerin metin glifi. SF simgeli `Marker` balonları
 * iOS 17'de dokunuşu yuttuğundan bu türler metin annotation'ı olarak çizilir.
 */
const KIND_EMOJI: Partial<Record<Exclude<MapPointKind, 'cluster'>, string>> = {
  ride_offer: '🚗',
  ride_request: '🚶',
  event: '📅',
  place: '📍',
  real_estate: '🏠',
  live: '📡',
  help: '❓',
  capital: '🏛️',
  checkin: '📍',
};

export function MapCanvas({
  initialCamera,
  focus,
  markers,
  route,
  polygon,
  heat,
  hotspots,
  userLocation,
  selfAvatar,
  dark,
  interactive = true,
  preview = false,
  onMarkerPress,
  onCameraChange,
  onMapPress,
  onMapLongPress,
}: MapCanvasProps) {
  const { theme } = useTheme();
  const AppleMaps = expoMaps?.AppleMaps;
  const mapRef = useRef<AppleMapHandle | null>(null);
  // Apple Maps'te uzun basma olayı yok; `onMapClick` her dokunuşta (kısa da
  // uzun da) tetiklenir. Basılı tutma burada ölçülür: ~480 ms hareketsiz
  // basış "uzun basma" sayılır ve pin bırakma olayına dönüşür.
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdOrigin = useRef<{ x: number; y: number } | null>(null);
  const longPressArmed = useRef(false);
  // `initialCamera` her karede değişebilir; MapKit'e verilen başlangıç kamerası
  // sabit kalmalı, aksi halde kullanıcı kaydırırken harita geri sıçrar.
  // Açılışta gelen odak (derin bağlantı vb.) doğrudan başlangıç kamerası olur:
  // ilk karede native görünüm henüz kayıtlı olmadığından `setCameraPosition`
  // "Unable to find the 'AppleMapsViewWrapper' view" hatasıyla reddedilir.
  const [baseCamera] = useState(focus?.camera ?? initialCamera);
  const appliedNonce = useRef(focus?.nonce);

  useEffect(() => {
    if (!focus || !mapRef.current || appliedNonce.current === focus.nonce) {
      return;
    }
    appliedNonce.current = focus.nonce;
    const nonce = focus.nonce;
    const position = {
      coordinates: { latitude: focus.camera.lat, longitude: focus.camera.lng },
      zoom: focus.camera.zoom,
    };
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Native görünüm açılıştan hemen sonra henüz kayıtlı olmayabilir; MapKit
    // promise'i reddederse bir kez daha denenir, sökülmüşse vazgeçilir.
    mapRef.current.setCameraPosition(position).catch(() => {
      retry = setTimeout(() => {
        if (appliedNonce.current === nonce) {
          mapRef.current?.setCameraPosition(position).catch(() => {});
        }
      }, 300);
    });
    return () => clearTimeout(retry);
    // Yalnızca programatik odak isteklerinde kamera taşınır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  const clearHoldTimer = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  };

  const onTouchStart = (event: { nativeEvent: { pageX: number; pageY: number } }) => {
    longPressArmed.current = false;
    holdOrigin.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
    clearHoldTimer();
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      longPressArmed.current = true;
    }, 480);
  };

  const onTouchMove = (event: { nativeEvent: { pageX: number; pageY: number } }) => {
    const origin = holdOrigin.current;
    if (!origin || !holdTimer.current) {
      return;
    }
    const dx = event.nativeEvent.pageX - origin.x;
    const dy = event.nativeEvent.pageY - origin.y;
    // Parmak belirgin kaydıysa bu bir kaydırmadır; basılı tutma sayılmaz.
    if (dx * dx + dy * dy > 24 * 24) {
      clearHoldTimer();
      longPressArmed.current = false;
    }
  };

  const onTouchEnd = () => {
    clearHoldTimer();
    holdOrigin.current = null;
    // `longPressArmed` burada sıfırlanmaz: `onMapClick` parmak kalkınca
    // gelir ve bayrağı tüketir. Tüketilmezse bir sonraki dokunuşun
    // `onTouchStart`'ı sıfırlar.
  };

  useEffect(
    () => () => {
      if (holdTimer.current) {
        clearTimeout(holdTimer.current);
      }
    },
    [],
  );

  // Avatar fotoğrafları Apple Maps annotation'larının `icon` alanında ancak
  // native `SharedRefType<'image'>` olarak kullanılabilir. Native taraf ikonu
  // düz 50×50 çizdiği için URL'ler önce ekran dışı bir <Svg> içinde dairesel
  // kırpılıp PNG'ye rasterlenir, dosya `Image.loadAsync` ile ref'e çevrilir.
  // Henüz yüklenmemiş işaretler monogramlı sıradan balon olarak kalır.
  const avatarCache = useRef(new Map<string, ImageRef | null>());
  const [avatarRefs, setAvatarRefs] = useState<ReadonlyMap<string, ImageRef | null>>(new Map());
  const pendingAvatars = useRef(new Set<string>());
  const [rasterQueue, setRasterQueue] = useState<(IconSource & { key: string })[]>([]);

  useEffect(() => {
    const wanted = new Map<string, IconSource>();
    for (const point of markers) {
      const source = iconSourceFor(point);
      if (source) {
        wanted.set(iconCacheKey(source), source);
      }
    }
    if (selfAvatar?.url) {
      wanted.set(iconCacheKey({ variant: 'avatar', url: selfAvatar.url }), {
        url: selfAvatar.url,
        variant: 'avatar',
      });
    }
    const fresh = [...wanted.entries()].filter(
      ([key]) => !avatarCache.current.has(key) && !pendingAvatars.current.has(key),
    );
    if (fresh.length === 0 || avatarCache.current.size >= 80) {
      return;
    }
    for (const [key] of fresh) {
      pendingAvatars.current.add(key);
      avatarCache.current.set(key, null);
    }
    setRasterQueue((prev) => [
      ...prev,
      ...fresh.map(([key, source]) => ({ key, ...source })),
    ]);
  }, [markers, selfAvatar]);

  const handleAvatarRaster = useCallback((key: string, fileUri: string | null) => {
    pendingAvatars.current.delete(key);
    setRasterQueue((prev) => prev.filter((item) => item.key !== key));
    if (!fileUri) {
      return;
    }
    Image.loadAsync({ uri: fileUri })
      .then((ref) => {
        avatarCache.current.set(key, ref);
        setAvatarRefs(new Map(avatarCache.current));
      })
      .catch(() => undefined);
  }, []);

  useEffect(
    () => () => {
      for (const ref of avatarCache.current.values()) {
        ref?.release();
      }
      avatarCache.current.clear();
    },
    [],
  );

  // Küme ve metinli (monogram) işaretler annotation'a taşınır: iOS 17'de
  // `Marker` balonu dokunuşu yutar ve hiçbir olay üretmez; annotation ise
  // dokunuşu `onMapClick`'e geçirir — yakınlık toleransı işareti yakalar.
  // iOS 18+'da her iki tür de seçim üzerinden `onMarkerClick`/`onAnnotationClick`
  // üretir; annotation yolu iki sürümde de çalışır.
  const textAnnotations = useMemo(() => {
    const out: {
      id: string;
      coordinates: { latitude: number; longitude: number };
      title: string;
      text: string;
      textColor: string;
      backgroundColor: string;
      anchor: { x: number; y: number };
    }[] = [];
    for (const point of markers) {
      const tone = markerTone(point.kind);
      const color = point.color ?? toneColor(theme, tone);
      const source = iconSourceFor(point);
      const iconReady = Boolean(source && avatarRefs.get(iconCacheKey(source)));
      if (point.kind === 'cluster') {
        // Önizleme ikonu rasterlendiyse küme avatarAnnotations'ta çizilir.
        if (iconReady) {
          continue;
        }
        out.push({
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: point.title,
          text: String(point.count ?? ''),
          textColor: '#FFFFFF',
          backgroundColor: color,
          anchor: { x: 0.5, y: 0.5 },
        });
        continue;
      }
      if (iconReady) {
        continue;
      }
      if (point.premium) {
        out.push({
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: point.label ? `${point.title} · ${point.label}` : point.title,
          text: point.label ?? initialsFor(point.title),
          textColor: point.textColor ?? PREMIUM_MARKER.text,
          backgroundColor: point.color ?? PREMIUM_MARKER.border,
          anchor: { x: 0.5, y: 0.5 },
        });
        continue;
      }
      if (point.label) {
        out.push({
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: `${point.title} · ${point.label}`,
          text: point.label,
          textColor: point.color ? (point.textColor ?? '#FFFFFF') : color,
          backgroundColor: point.color ?? theme.colors.surface,
          anchor: { x: 0.5, y: 0.5 },
        });
        continue;
      }
      if (point.kind === 'friend' || point.kind === 'story') {
        out.push({
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: point.title,
          text: initialsFor(point.title),
          textColor: '#FFFFFF',
          backgroundColor: color,
          anchor: { x: 0.5, y: 0.5 },
        });
        continue;
      }
      if (point.kind === 'post' || point.kind === 'reel') {
        const authorName =
          (point.meta?.author_name as string | undefined) ?? point.title;
        out.push({
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: point.title,
          text: initialsFor(authorName),
          textColor: '#FFFFFF',
          backgroundColor: color,
          anchor: { x: 0.5, y: 0.5 },
        });
        continue;
      }
      // Kalan sistem simgeli türler de annotation'a düşer: emoji glifi
      // balon simgesinin yerini tutar ve iOS 17'de de tıklanabilir kalır.
      const emoji = point.emoji ?? KIND_EMOJI[point.kind];
      if (emoji) {
        out.push({
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: point.title,
          text: emoji,
          textColor: '#FFFFFF',
          backgroundColor: color,
          anchor: { x: 0.5, y: 0.5 },
        });
      }
    }
    return out;
  }, [avatarRefs, markers, theme]);

  const appleMarkers = useMemo(
    () =>
      markers
        .filter((point) => {
          // İkon ref'i hazır işaretler ile küme/monogram işaretleri annotation
          // olarak çizilir; geriye yalnızca sistem simgeli balonlar kalır.
          const source = iconSourceFor(point);
          if (source && avatarRefs.get(iconCacheKey(source))) {
            return false;
          }
          return !(
            point.kind === 'cluster' ||
            point.premium ||
            point.label ||
            point.kind === 'friend' ||
            point.kind === 'story' ||
            point.kind === 'post' ||
            point.kind === 'reel' ||
            KIND_EMOJI[point.kind] !== undefined
          );
        })
        .map((point) => {
        const tone = markerTone(point.kind);
        const color = point.color ?? toneColor(theme, tone);
        return {
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: point.title,
          systemImage: SF_SYMBOL[point.kind as Exclude<MapPointKind, 'cluster'>],
          tintColor: color,
        };
      }),
    [avatarRefs, markers, theme],
  );

  // Avatar fotoğrafları annotation olarak çizilir; `icon` yalnızca iOS 17.0+
  // MapKit'te desteklenir — ref hazır olmayanlar yukarıda monograma düşer.
  const avatarAnnotations = useMemo(() => {
    const out: {
      id: string;
      coordinates: { latitude: number; longitude: number };
      title?: string;
      icon: ImageRef;
      anchor: { x: number; y: number };
    }[] = [];
    for (const point of markers) {
      const source = iconSourceFor(point);
      const ref = source ? avatarRefs.get(iconCacheKey(source)) : null;
      if (ref) {
        out.push({
          id: point.id,
          coordinates: { latitude: point.lat, longitude: point.lng },
          title: point.title,
          icon: ref,
          anchor: {
            x: 0.5,
            y: point.kind === 'story' || point.kind === 'cluster' ? 0.5 : 1,
          },
        });
      }
    }
    return out;
  }, [avatarRefs, markers]);

  const polylines = useMemo(() => {
    if (!route || route.length < 2) {
      return [];
    }
    return [
      {
        id: 'route',
        coordinates: route.map((point) => ({ latitude: point.lat, longitude: point.lng })),
        color: theme.colors.primary,
        width: 4,
      },
    ];
  }, [route, theme.colors.primary]);

  const polygons = useMemo(() => {
    if (!polygon || polygon.length < 3) {
      return [];
    }
    return [
      {
        id: 'explore-area',
        coordinates: polygon.map((point) => ({ latitude: point.lat, longitude: point.lng })),
        color: `${theme.colors.primary}26`,
        lineColor: theme.colors.primary,
        lineWidth: 2.5,
      },
    ];
  }, [polygon, theme.colors.primary]);

  // Isı haritası: mavi → sarı → turuncu → kırmızı (anonim yoğunluk).
  const heatCircles = useMemo(() => {
    if (!heat || heat.length === 0) {
      return [];
    }
    const max = Math.max(...heat.map((cell) => cell.intensity), 1);
    return heat.map((cell, index) => {
      const t = Math.min(1, cell.intensity / max);
      const color =
        t < 0.3 ? 'rgba(56,130,246,0.50)'
        : t < 0.55 ? 'rgba(255,200,40,0.55)'
        : t < 0.8 ? 'rgba(255,130,40,0.62)'
        : 'rgba(235,60,45,0.68)';
      return {
        id: `heat-${index}`,
        center: { latitude: cell.lat, longitude: cell.lng },
        radius: 700 + 500 * t,
        color,
        lineWidth: 0,
      };
    });
  }, [heat]);

  // Aynı bölgede 3+ paylaşım: işaretlerin etrafında sıcak hale.
  const hotspotCircles = useMemo(() => {
    if (!hotspots || hotspots.length === 0) {
      return [];
    }
    const max = Math.max(...hotspots.map((spot) => spot.intensity), 1);
    return hotspots.map((spot, index) => {
      const t = Math.min(1, spot.intensity / max);
      return {
        id: `hotspot-${index}`,
        center: { latitude: spot.lat, longitude: spot.lng },
        radius: 80 + 100 * t,
        color:
          t < 0.5 ? 'rgba(255,130,40,0.55)' : 'rgba(235,60,45,0.65)',
        lineWidth: 0,
      };
    });
  }, [hotspots]);

  const userMarker = useMemo(() => {
    if (!userLocation) {
      return [];
    }
    // Avatar fotoğrafı annotation olarak yüklenmişse balon yerine ona düşer.
    if (
      selfAvatar?.url &&
      avatarRefs.get(iconCacheKey({ variant: 'avatar', url: selfAvatar.url }))
    ) {
      return [];
    }
    // Apple Maps balonları özel görsel taşıyamaz; avatar yerine baş harf
    // monogramı ile kullanıcı kendini haritada tanır.
    return [
      {
        id: 'self',
        coordinates: { latitude: userLocation.lat, longitude: userLocation.lng },
        title: selfAvatar?.label ? `Sen · ${selfAvatar.label}` : 'Konumun',
        ...(selfAvatar
          ? { monogram: initialsFor(selfAvatar.label) }
          : { systemImage: 'location.fill' }),
        tintColor: theme.colors.info,
      },
    ];
  }, [avatarRefs, selfAvatar, theme.colors.info, userLocation]);

  const selfAnnotation = useMemo(() => {
    if (!userLocation || !selfAvatar?.url) {
      return [];
    }
    const ref = avatarRefs.get(iconCacheKey({ variant: 'avatar', url: selfAvatar.url }));
    if (!ref) {
      return [];
    }
    return [
      {
        id: 'self',
        coordinates: { latitude: userLocation.lat, longitude: userLocation.lng },
        title: selfAvatar.label ? `Sen · ${selfAvatar.label}` : 'Konumun',
        icon: ref,
        anchor: { x: 0.5, y: 0.5 },
      },
    ];
  }, [avatarRefs, selfAvatar, userLocation]);

  if (!AppleMaps) {
    return (
      <MapCanvasFallback
        camera={baseCamera}
        markers={markers}
        message="Apple Maps modülü bu derlemede yok. Güncel bir iOS geliştirme derlemesi gerekiyor."
      />
    );
  }

  // Önizleme modunda da native harita gösterilir; dokunma davranışını çağıran
  // ekran yönetir (kart genelde kendi basılabilir yüzeyinin içinde durur).
  if (!interactive && !preview) {
    return (
      <MapCanvasFallback
        camera={baseCamera}
        markers={markers}
        message="Harita önizlemesi"
      />
    );
  }

  return (
    <View
      style={StyleSheet.absoluteFill}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      <AppleMaps.View
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        colorScheme={dark ? AppleMaps.MapColorScheme.DARK : AppleMaps.MapColorScheme.LIGHT}
        cameraPosition={{
          coordinates: { latitude: baseCamera.lat, longitude: baseCamera.lng },
          zoom: baseCamera.zoom,
        }}
        markers={[...appleMarkers, ...userMarker]}
        annotations={[...textAnnotations, ...avatarAnnotations, ...selfAnnotation]}
        polylines={polylines}
        polygons={polygons}
        circles={[...heatCircles, ...hotspotCircles]}
        properties={{
          mapType: AppleMaps.MapType.STANDARD,
          selectionEnabled: false,
        }}
        uiSettings={{
          compassEnabled: false,
          myLocationButtonEnabled: false,
          scaleBarEnabled: false,
          togglePitchEnabled: false,
        }}
        onMarkerClick={(marker) => {
          // iOS 18+: seçim MapKit'te takılı kalır; sıfırlanmazsa aynı
          // işarete tekrar dokunmak olay üretmez ("bir daha tıklanmıyor").
          mapRef.current?.selectMarker();
          const found = markers.find((point) => point.id === marker.id);
          if (found) {
            onMarkerPress(found);
          }
        }}
        onAnnotationClick={(annotation) => {
          mapRef.current?.selectAnnotation();
          const found = markers.find((point) => point.id === annotation.id);
          if (found) {
            onMarkerPress(found);
          }
        }}
        onMapClick={(event) => {
          const lat = event.coordinates.latitude;
          const lng = event.coordinates.longitude;
          if (lat == null || lng == null) {
            return;
          }
          if (longPressArmed.current) {
            longPressArmed.current = false;
            onMapLongPress?.({ lat, lng });
          } else {
            onMapPress?.({ lat, lng });
          }
        }}
        onCameraMove={(event) => {
          const lat = event.coordinates.latitude;
          const lng = event.coordinates.longitude;
          if (lat == null || lng == null) {
            return;
          }
          onCameraChange({ lat, lng, zoom: event.zoom });
        }}
      />
      {rasterQueue.slice(0, AVATAR_RASTER_CONCURRENCY).map((item) => (
        <IconRaster
          key={item.key}
          cacheKey={item.key}
          url={item.url}
          variant={item.variant}
          badge={item.badge}
          onDone={handleAvatarRaster}
        />
      ))}
    </View>
  );
}

const ICON_RING: Record<IconVariant, string> = {
  avatar: '#ffffff',
  post: '#7C5CFF',
  'story-unseen': '#38BDF8',
  'story-seen': '#8A93A6',
  cluster: '#7C5CFF',
};

/**
 * Ekran dışı konumlanmış SVG: görseli dairesel kırpar, varyanta göre renkli
 * halka çizer ve `toDataURL` ile PNG base64 üretir. Sonuç cache dizinine
 * yazılıp dosya URI'si `onDone` ile döner — MapKit annotation ikonu böylece
 * çember avatar / yuvarlatılmış medya / hikâye halkası görünür.
 */
function IconRaster({
  cacheKey,
  url,
  variant,
  badge,
  onDone,
}: {
  cacheKey: string;
  url: string;
  variant: IconVariant;
  badge?: string;
  onDone: (key: string, fileUri: string | null) => void;
}) {
  const svgRef = useRef<Svg | null>(null);
  const [loaded, setLoaded] = useState(false);
  const finished = useRef(false);

  // Aynı ikon daha önce rasterlendiyse dosya doğrudan kullanılır — haritaya
  // tekrar girişte görseller yeniden işlenmeden gelir.
  useEffect(() => {
    const fileUri = `${FileSystem.cacheDirectory}map-icon-${hashAvatarUrl(cacheKey)}.png`;
    FileSystem.getInfoAsync(fileUri)
      .then((info) => {
        if (info.exists && !finished.current) {
          finished.current = true;
          onDone(cacheKey, fileUri);
        }
      })
      .catch(() => undefined);
  }, [cacheKey, onDone]);

  // Görsel SVG içine yüklendikten kısa bir süre sonra katman rasterlenir.
  useEffect(() => {
    if (!loaded) {
      return;
    }
    const timer = setTimeout(() => {
      if (finished.current) {
        return;
      }
      finished.current = true;
      const fileUri = `${FileSystem.cacheDirectory}map-icon-${hashAvatarUrl(cacheKey)}.png`;
      svgRef.current?.toDataURL((base64: string) => {
        FileSystem.writeAsStringAsync(fileUri, base64, {
          encoding: FileSystem.EncodingType.Base64,
        })
          .then(() => onDone(cacheKey, fileUri))
          .catch(() => onDone(cacheKey, null));
      });
    }, 60);
    return () => clearTimeout(timer);
  }, [loaded, cacheKey, onDone]);

  // Uzak görsel hiç yüklenemezse kuyruk tıkanmasın.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!finished.current) {
        finished.current = true;
        onDone(cacheKey, null);
      }
    }, 9000);
    return () => clearTimeout(timer);
  }, [cacheKey, onDone]);

  const ring = ICON_RING[variant];
  const ringWidth = variant === 'avatar' ? 4 : 7;
  // Snapchat tarzı pin: dairenin altında küçük üçgen çentik. `avatar`/`post`
  // varyantları annotation'da alt uçtan (anchor y:1) sabitlenir; hikâye halkası
  // ve küme ortadan hizalandığı için çentik almaz.
  const tip = variant === 'avatar' || variant === 'post';
  const canvasH = tip ? AVATAR_ICON_PX + 18 : AVATAR_ICON_PX;

  return (
    <Svg
      ref={svgRef}
      width={AVATAR_ICON_PX}
      height={canvasH}
      viewBox={`0 0 ${AVATAR_ICON_PX} ${canvasH}`}
      style={rasterStyles.offscreen}
    >
      <Defs>
        <ClipPath id="iconClip">
          <Circle cx={AVATAR_ICON_PX / 2} cy={AVATAR_ICON_PX / 2} r={AVATAR_ICON_PX / 2 - ringWidth - 1} />
        </ClipPath>
      </Defs>
      <SvgImage
        href={{ uri: url }}
        x={0}
        y={0}
        width={AVATAR_ICON_PX}
        height={AVATAR_ICON_PX}
        preserveAspectRatio="xMidYMid slice"
        clipPath="url(#iconClip)"
        onLoad={() => setLoaded(true)}
      />
      <Circle
        cx={AVATAR_ICON_PX / 2}
        cy={AVATAR_ICON_PX / 2}
        r={AVATAR_ICON_PX / 2 - ringWidth / 2 - 1}
        fill="none"
        stroke={ring}
        strokeWidth={ringWidth}
      />
      {tip ? (
        <Polygon
          points={`${AVATAR_ICON_PX / 2 - 12} ${AVATAR_ICON_PX - 14} ${AVATAR_ICON_PX / 2 + 12} ${AVATAR_ICON_PX - 14} ${AVATAR_ICON_PX / 2} ${canvasH - 2}`}
          fill={ring}
        />
      ) : null}
      {badge ? (
        <>
          <Circle
            cx={AVATAR_ICON_PX - 17}
            cy={AVATAR_ICON_PX - 17}
            r={14}
            fill="#1B3B8B"
            stroke="#FFFFFF"
            strokeWidth={3}
          />
          <SvgText
            x={AVATAR_ICON_PX - 17}
            y={AVATAR_ICON_PX - 12}
            fontSize={13}
            fill="#FFFFFF"
            textAnchor="middle"
            fontWeight="bold"
          >
            {badge}
          </SvgText>
        </>
      ) : null}
    </Svg>
  );
}

const rasterStyles = StyleSheet.create({
  offscreen: {
    position: 'absolute',
    top: -AVATAR_ICON_PX - 80,
    left: -AVATAR_ICON_PX - 80,
  },
});
