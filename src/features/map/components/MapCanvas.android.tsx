import Ionicons from '@expo/vector-icons/Ionicons';
import { env } from '@/config/env';
import { publicMediaUrl, type MediaBucket } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import type MapboxGL from '@rnmapbox/maps';
import { useEffect, useMemo, useRef } from 'react';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';

import { MAP_KIND_ICON } from '../constants';
import type { MapPoint } from '../types';
import { PREMIUM_MARKER, initialsFor, markerTone, toneColor, toneSoftColor } from '../utils/map-theme';
import { LivePulse } from './LivePulse';
import { MapCanvasFallback } from './MapCanvasFallback';
import type { MapCanvasProps } from './map-canvas-types';

type MapboxModule = typeof MapboxGL;

type CameraHandle = {
  setCamera: (config: {
    centerCoordinate: [number, number];
    zoomLevel: number;
    animationDuration?: number;
  }) => void;
};

/**
 * Android harita motoru: Mapbox v11.
 *
 * `@rnmapbox/maps` native modülü yeni bir yerel derleme gerektirir. Modül yoksa
 * (eski dev-client) ekran çökmez; token varsa statik Mapbox önizlemesi gösterilir.
 */
let Mapbox: MapboxModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Mapbox = require('@rnmapbox/maps') as MapboxModule;
  if (Mapbox && env.mapboxToken) {
    Mapbox.setAccessToken(env.mapboxToken);
  }
} catch {
  Mapbox = null;
}

function pressPoint(feature: unknown): { lat: number; lng: number } | null {
  const coordinates = (feature as { geometry?: { coordinates?: number[] } }).geometry?.coordinates;
  if (!coordinates || coordinates.length < 2) {
    return null;
  }
  const lng = coordinates[0];
  const lat = coordinates[1];
  return lat != null && lng != null ? { lat, lng } : null;
}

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
  const cameraRef = useRef<CameraHandle | null>(null);
  // Kart içi önizlemede harita yalnızca görüntüdür; kaydırma/zoom çağıran
  // ekranın kaydırma davranışını bozmamalıdır.
  const gesturesEnabled = interactive && !preview;

  useEffect(() => {
    if (!focus) {
      return;
    }
    cameraRef.current?.setCamera({
      centerCoordinate: [focus.camera.lng, focus.camera.lat],
      zoomLevel: focus.camera.zoom,
      animationDuration: 480,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  const routeShape = useMemo(() => {
    if (!route || route.length < 2) {
      return null;
    }
    return {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'LineString' as const,
        coordinates: route.map((point) => [point.lng, point.lat]),
      },
    };
  }, [route]);

  const polygonShape = useMemo(() => {
    if (!polygon || polygon.length < 3) {
      return null;
    }
    const ring = polygon.map((point) => [point.lng, point.lat]);
    const first = ring[0];
    if (first && (first[0] !== ring[ring.length - 1]?.[0] || first[1] !== ring[ring.length - 1]?.[1])) {
      ring.push(first);
    }
    return {
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'Polygon' as const, coordinates: [ring] },
    };
  }, [polygon]);

  const heatShape = useMemo(() => {
    if (!heat || heat.length === 0) {
      return null;
    }
    const max = Math.max(...heat.map((cell) => cell.intensity), 1);
    return {
      type: 'FeatureCollection' as const,
      features: heat.map((cell) => ({
        type: 'Feature' as const,
        properties: { weight: Math.min(1, cell.intensity / max) },
        geometry: { type: 'Point' as const, coordinates: [cell.lng, cell.lat] },
      })),
    };
  }, [heat]);

  // Aynı bölgede 3+ paylaşım: işaretlerin etrafında sıcak hale.
  const hotspotShape = useMemo(() => {
    if (!hotspots || hotspots.length === 0) {
      return null;
    }
    const max = Math.max(...hotspots.map((spot) => spot.intensity), 1);
    return {
      type: 'FeatureCollection' as const,
      features: hotspots.map((spot) => ({
        type: 'Feature' as const,
        properties: { weight: Math.min(1, spot.intensity / max) },
        geometry: { type: 'Point' as const, coordinates: [spot.lng, spot.lat] },
      })),
    };
  }, [hotspots]);

  if (!Mapbox) {
    return (
      <MapCanvasFallback
        camera={initialCamera}
        markers={markers}
        message="Mapbox modülü bu derlemede yok. Güncel bir Android geliştirme derlemesi gerekiyor."
      />
    );
  }

  if (!env.mapboxToken) {
    return (
      <MapCanvasFallback
        camera={initialCamera}
        markers={markers}
        message="Mapbox anahtarı tanımlı değil. EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN eklenip uygulama yeniden derlenmeli."
      />
    );
  }

  const M = Mapbox;

  return (
    <M.MapView
      style={StyleSheet.absoluteFill}
      styleURL={dark ? 'mapbox://styles/mapbox/dark-v11' : 'mapbox://styles/mapbox/light-v11'}
      logoEnabled
      logoPosition={{ top: 10, left: 10 }}
      attributionEnabled
      attributionPosition={{ top: 44, left: 10 }}
      compassEnabled={false}
      scaleBarEnabled={false}
      pitchEnabled={false}
      rotateEnabled={gesturesEnabled}
      scrollEnabled={gesturesEnabled}
      zoomEnabled={gesturesEnabled}
      localizeLabels={{ locale: 'tr' }}
      onCameraChanged={(state) => {
        const center = state.properties.center as number[];
        const lng = center[0];
        const lat = center[1];
        if (lat == null || lng == null) {
          return;
        }
        onCameraChange({ lat, lng, zoom: state.properties.zoom });
      }}
      onPress={(feature) => {
        const point = pressPoint(feature);
        if (point) {
          onMapPress?.(point);
        }
      }}
      onLongPress={(feature) => {
        const point = pressPoint(feature);
        if (point) {
          onMapLongPress?.(point);
        }
      }}
    >
      <M.Camera
        ref={cameraRef as never}
        defaultSettings={{
          centerCoordinate: [initialCamera.lng, initialCamera.lat],
          zoomLevel: initialCamera.zoom,
        }}
      />

      {userLocation ? (
        <M.MarkerView
          id="self"
          coordinate={[userLocation.lng, userLocation.lat]}
          anchor={{ x: 0.5, y: 0.5 }}
        >
          {selfAvatar ? (
            <View
              style={[
                styles.selfAvatarRing,
                {
                  borderColor: theme.colors.info,
                  backgroundColor: dark ? '#0B1220' : '#FFFFFF',
                },
              ]}
            >
              <AppText variant="caption" style={{ color: theme.colors.primaryDeep, fontSize: 10 }}>
                {initialsFor(selfAvatar.label)}
              </AppText>
              {selfAvatar.url ? (
                <Image
                  source={{ uri: selfAvatar.url }}
                  style={styles.selfAvatarImg}
                  contentFit="cover"
                  recyclingKey={selfAvatar.url}
                />
              ) : null}
            </View>
          ) : (
            <View style={[styles.selfDot, { borderColor: '#FFFFFF' }]}>
              <View style={[styles.selfDotInner, { backgroundColor: theme.colors.info }]} />
            </View>
          )}
        </M.MarkerView>
      ) : null}

      {routeShape ? (
        <M.ShapeSource id="map-route" shape={routeShape as never}>
          <M.LineLayer
            id="map-route-line"
            style={{
              lineColor: theme.colors.primary,
              lineWidth: 4.5,
              lineCap: 'round',
              lineJoin: 'round',
            }}
          />
        </M.ShapeSource>
      ) : null}

      {polygonShape ? (
        <M.ShapeSource id="explore-area" shape={polygonShape as never}>
          <M.FillLayer
            id="explore-area-fill"
            style={{
              fillColor: theme.colors.primary,
              fillOpacity: 0.16,
            }}
          />
          <M.LineLayer
            id="explore-area-line"
            style={{
              lineColor: theme.colors.primary,
              lineWidth: 2.5,
              lineDasharray: [2, 1.4],
            }}
          />
        </M.ShapeSource>
      ) : null}

      {heatShape ? (
        <M.ShapeSource id="map-heat" shape={heatShape as never}>
          <M.HeatmapLayer
            id="map-heat-layer"
            style={{
              heatmapWeight: ['get', 'weight'],
              heatmapRadius: 42,
              heatmapOpacity: 0.9,
              heatmapColor: [
                'interpolate',
                ['linear'],
                ['heatmap-density'],
                0, 'rgba(56,130,246,0)',
                0.25, 'rgba(56,130,246,0.7)',
                0.5, 'rgba(255,200,40,0.82)',
                0.75, 'rgba(255,130,40,0.9)',
                1, 'rgba(235,60,45,0.95)',
              ],
            }}
          />
        </M.ShapeSource>
      ) : null}

      {hotspotShape ? (
        <M.ShapeSource id="map-hotspots" shape={hotspotShape as never}>
          <M.HeatmapLayer
            id="map-hotspots-layer"
            style={{
              heatmapWeight: ['get', 'weight'],
              heatmapRadius: 30,
              heatmapOpacity: 0.8,
              heatmapColor: [
                'interpolate',
                ['linear'],
                ['heatmap-density'],
                0, 'rgba(255,130,40,0)',
                0.4, 'rgba(255,130,40,0.65)',
                0.75, 'rgba(235,60,45,0.8)',
                1, 'rgba(235,60,45,0.92)',
              ],
            }}
          />
        </M.ShapeSource>
      ) : null}

      {markers.map((point) => (
        <Marker
          key={point.id}
          point={point}
          themeDark={dark}
          onPress={() => onMarkerPress(point)}
        />
      ))}
    </M.MapView>
  );
}

function Marker({
  point,
  onPress,
  themeDark,
}: {
  point: MapPoint;
  onPress: () => void;
  themeDark: boolean;
}) {
  const { theme } = useTheme();
  const tone = point.tone ?? markerTone(point.kind);
  const avatar = point.avatarUrl ?? mediaPublicUrl('avatar', point.avatarPath);

  if (point.kind === 'cluster') {
    // Sosyal küme (aynı bölge gönderi/reels/hikâye): önizleme üyesinin
    // küçük resmi + köşede üye sayısı rozeti. Karışık kümeler klasik
    // sayı baloncuğu olarak kalır.
    const preview = (point.meta as { preview?: MapPoint } | undefined)?.preview;
    const social =
      preview?.kind === 'post' ||
      preview?.kind === 'reel' ||
      preview?.kind === 'story';
    if (social && preview) {
      const previewMeta = (preview.meta ?? {}) as {
        media?: { path?: string; type?: string }[];
        bucket?: Exclude<MediaBucket, 'message-media'>;
        author_name?: string;
      };
      const previewFirst = Array.isArray(previewMeta.media) ? previewMeta.media[0] : null;
      const previewThumb = previewFirst?.path
        ? publicMediaUrl(previewMeta.bucket ?? 'posts', previewFirst.path)
        : null;
      const previewAvatar =
        preview.avatarUrl ?? mediaPublicUrl('avatar', preview.avatarPath);
      const previewImage = previewThumb ?? previewAvatar;
      return (
        <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={point.title}
            onPress={onPress}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={styles.pinWrap}
          >
            <View
              style={[
                styles.postCard,
                {
                  borderColor: toneColor(theme, 'accent'),
                  backgroundColor: themeDark ? '#0B1220' : '#FFFFFF',
                },
              ]}
            >
              {previewImage ? (
                <Image
                  source={{ uri: previewImage }}
                  style={styles.postThumb}
                  contentFit="cover"
                  recyclingKey={previewImage}
                />
              ) : (
                <View style={styles.postText}>
                  <AppText variant="caption" numberOfLines={2} style={{ color: theme.colors.primaryDeep, fontSize: 8 }}>
                    {preview.title}
                  </AppText>
                </View>
              )}
              {previewAvatar && previewThumb ? (
                <Image
                  source={{ uri: previewAvatar }}
                  style={styles.clusterAvatar}
                  contentFit="cover"
                  recyclingKey={previewAvatar}
                />
              ) : null}
            </View>
            <View style={[styles.clusterBadge, { backgroundColor: theme.colors.primary, borderColor: themeDark ? '#0B1220' : '#FFFFFF' }]}>
              <AppText variant="label" style={styles.clusterBadgeText}>
                {point.count ?? ''}
              </AppText>
            </View>
            <View style={[styles.friendTip, { borderTopColor: themeDark ? '#0B1220' : '#FFFFFF' }]} />
          </Pressable>
        </MapboxMarker>
      );
    }
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 0.5 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={point.title}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={[
            styles.cluster,
            {
              backgroundColor: theme.colors.primary,
              borderColor: themeDark ? '#0B1220' : '#FFFFFF',
            },
          ]}
        >
          <AppText variant="label" style={styles.clusterText}>
            {point.count ?? ''}
          </AppText>
        </Pressable>
      </MapboxMarker>
    );
  }

  if (point.kind === 'friend') {
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={point.title}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.friendWrap}
        >
          <LivePulse
            color={toneColor(theme, tone)}
            size={44}
            style={styles.friendPulse}
          />
          <View
            style={[
              styles.friendRing,
              { borderColor: toneColor(theme, tone), backgroundColor: themeDark ? '#0B1220' : '#FFFFFF' },
            ]}
          >
            {/* Baş harf her zaman altta durur; MarkerView içinde ağ görseli
                geç/sessiz yüklense bile işaret boş görünmez. */}
            <AppText variant="caption" style={{ color: theme.colors.primaryDeep, fontSize: 10 }}>
              {initialsFor(point.title)}
            </AppText>
            {avatar ? (
              <Image
                source={{ uri: avatar }}
                style={styles.friendAvatar}
                contentFit="cover"
                recyclingKey={avatar}
              />
            ) : null}
          </View>
          <View style={[styles.friendTip, { borderTopColor: themeDark ? '#0B1220' : '#FFFFFF' }]} />
        </Pressable>
      </MapboxMarker>
    );
  }

  // Konumlu gönderi/reels: yuvarlatılmış medya önizlemesi + köşede avatar rozeti.
  if (point.kind === 'post' || point.kind === 'reel') {
    const meta = (point.meta ?? {}) as {
      media?: { path?: string; type?: string }[];
      bucket?: Exclude<MediaBucket, 'message-media'>;
    };
    const first = Array.isArray(meta.media) ? meta.media[0] : null;
    const thumb = first?.path ? publicMediaUrl(meta.bucket ?? 'posts', first.path) : null;
    const hasVideo =
      point.kind === 'reel' || (meta.media?.some((m) => m.type === 'video') ?? false);
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={point.title}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.pinWrap}
        >
          <View
            style={[
              styles.postCard,
              { borderColor: toneColor(theme, 'accent'), backgroundColor: themeDark ? '#0B1220' : '#FFFFFF' },
            ]}
          >
            {thumb ? (
              <Image
                source={{ uri: thumb }}
                style={styles.postThumb}
                contentFit="cover"
                recyclingKey={thumb}
              />
            ) : (
              <View style={styles.postText}>
                <AppText variant="caption" numberOfLines={3} style={{ color: theme.colors.primaryDeep, fontSize: 8 }}>
                  {point.label ?? point.title}
                </AppText>
              </View>
            )}
            {hasVideo ? (
              <View style={styles.postVideoBadge}>
                <Ionicons name="play" size={8} color="#FFFFFF" />
              </View>
            ) : null}
          </View>
          <View style={[styles.friendTip, { borderTopColor: themeDark ? '#0B1220' : '#FFFFFF' }]} />
        </Pressable>
      </MapboxMarker>
    );
  }

  // Konumlu hikâye: avatar halkası; görülmemişlerde canlı renk halkası.
  if (point.kind === 'story') {
    const meta = (point.meta ?? {}) as { unseen?: boolean };
    const ring = meta.unseen ? toneColor(theme, 'info') : theme.colors.border;
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 0.5 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={point.title}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.friendWrap}
        >
          <View
            style={[
              styles.storyRing,
              { borderColor: ring, backgroundColor: themeDark ? '#0B1220' : '#FFFFFF' },
            ]}
          >
            <AppText variant="caption" style={{ color: theme.colors.primaryDeep, fontSize: 10 }}>
              {initialsFor(point.title)}
            </AppText>
            {avatar ? (
              <Image
                source={{ uri: avatar }}
                style={styles.friendAvatar}
                contentFit="cover"
                recyclingKey={avatar}
              />
            ) : null}
          </View>
        </Pressable>
      </MapboxMarker>
    );
  }

  // Tarihî başkent: altın çerçeveli koyu daire + sütun ikonu; haritadaki
  // kişi/gönderi işaretlerinden görsel olarak ayrışır.
  if (point.kind === 'capital') {
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={point.title}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.pinWrap}
        >
          <View style={[styles.capitalPin, { borderColor: PREMIUM_MARKER.border }]}>
            <Ionicons name="business" size={15} color={PREMIUM_MARKER.iconColor} />
          </View>
          <View style={[styles.capitalTip, { backgroundColor: PREMIUM_MARKER.border }]} />
        </Pressable>
      </MapboxMarker>
    );
  }

  // Premium işaret (otel/tesis): altın çerçeveli koyu kart, ikon + etiket.
  if (point.premium) {
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${point.title}${point.label ? `, ${point.label}` : ''}`}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.pinWrap}
        >
          <View
            style={[
              styles.premiumPin,
              {
                backgroundColor: PREMIUM_MARKER.background,
                borderColor: point.color ?? PREMIUM_MARKER.border,
              },
            ]}
          >
            <View style={[styles.premiumIconWrap, { backgroundColor: PREMIUM_MARKER.iconBackground }]}>
              <Ionicons
                name={(point.icon as keyof typeof Ionicons.glyphMap | undefined) ?? 'bed'}
                size={12}
                color={PREMIUM_MARKER.iconColor}
              />
            </View>
            <AppText
              variant="label"
              numberOfLines={1}
              style={[styles.premiumLabel, { color: point.textColor ?? PREMIUM_MARKER.text }]}
            >
              {point.label ?? point.title}
            </AppText>
          </View>
          <View
            style={[
              styles.premiumTip,
              { backgroundColor: point.color ?? PREMIUM_MARKER.border },
            ]}
          />
        </Pressable>
      </MapboxMarker>
    );
  }

  // "Ben buradayım" check-in: modern squircle pin — beyaz çerçeveli
  // yuvarlatılmış kare avatar kartı, sağ altta aktivite emojisi rozeti
  // ve altta çentik (üçgen kuyruk). Canlı nabız halesiyle birlikte.
  if (point.kind === 'checkin') {
    const ringColor = toneColor(theme, 'success');
    const surface = themeDark ? '#0B1220' : '#FFFFFF';
    const group = (point.meta?.group as unknown[] | undefined) ?? [];
    if (group.length > 1) {
      // Yığın pini: aynı mekândaki kişilerin avatarları yan yana kayan
      // kartta gösterilir; sağ altta toplam kişi rozeti.
      const stackAvatars = (point.meta?.groupAvatars as string[] | undefined) ?? [];
      return (
        <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${point.title}, ${group.length} kişi`}
            onPress={onPress}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={styles.pinWrap}
          >
            <LivePulse color={ringColor} size={58} style={styles.checkinPulseGroup} />
            <View
              style={[
                styles.checkinStack,
                { borderColor: ringColor, backgroundColor: surface },
              ]}
            >
              {stackAvatars.length > 0 ? (
                stackAvatars.map((url, index) => (
                  <Image
                    key={url}
                    source={{ uri: url }}
                    style={[
                      styles.stackAvatar,
                      { left: 5 + index * 15, zIndex: 3 - index },
                    ]}
                    contentFit="cover"
                    recyclingKey={url}
                  />
                ))
              ) : (
                <AppText
                  variant="caption"
                  style={{ color: theme.colors.primaryDeep, fontSize: 10 }}
                >
                  {initialsFor(point.title)}
                </AppText>
              )}
            </View>
            <View
              style={[
                styles.checkinCount,
                { borderColor: surface, backgroundColor: ringColor },
              ]}
            >
              <AppText style={styles.checkinCountText}>{group.length}</AppText>
            </View>
            <View style={[styles.checkinTip, { borderTopColor: ringColor }]} />
          </Pressable>
        </MapboxMarker>
      );
    }
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={point.title}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.pinWrap}
        >
          <LivePulse color={ringColor} size={50} style={styles.checkinPulse} />
          <View style={[styles.checkinPin, { borderColor: ringColor, backgroundColor: surface }]}>
            <AppText variant="caption" style={{ color: theme.colors.primaryDeep, fontSize: 10 }}>
              {initialsFor(point.title)}
            </AppText>
            {avatar ? (
              <Image
                source={{ uri: avatar }}
                style={styles.checkinAvatar}
                contentFit="cover"
                recyclingKey={avatar}
              />
            ) : null}
          </View>
          {point.emoji ? (
            <View style={[styles.checkinBadge, { borderColor: surface }]}>
              <AppText style={styles.checkinBadgeText}>{point.emoji}</AppText>
            </View>
          ) : null}
          <View style={[styles.checkinTip, { borderTopColor: ringColor }]} />
        </Pressable>
      </MapboxMarker>
    );
  }

  if (point.label) {
    return (
      <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${point.title}, ${point.label}`}
          onPress={onPress}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          style={styles.pinWrap}
        >
          <View
            style={[
              styles.pricePin,
              {
                backgroundColor: point.color ?? theme.colors.surface,
                borderColor: point.color ?? (point.tone ? toneColor(theme, tone) : theme.colors.primary),
              },
            ]}
          >
            <AppText
              variant="label"
              style={{ color: point.color ? (point.textColor ?? '#FFFFFF') : theme.colors.primaryDeep, fontSize: 11 }}
            >
              {point.label}
            </AppText>
          </View>
          <View
            style={[
              styles.priceTip,
              {
                backgroundColor: point.color ?? theme.colors.surface,
                borderColor: point.color ?? theme.colors.primary,
              },
            ]}
          />
        </Pressable>
      </MapboxMarker>
    );
  }

  return (
    <MapboxMarker id={point.id} coordinate={[point.lng, point.lat]} anchor={{ x: 0.5, y: 1 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={point.title}
        onPress={onPress}
        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        style={styles.pinWrap}
      >
        <View
          style={[
            styles.pin,
            {
              backgroundColor: theme.colors.surface,
              borderColor: toneColor(theme, tone),
            },
          ]}
        >
          <View style={[styles.pinInner, { backgroundColor: toneSoftColor(theme, tone) }]}>
            {point.emoji ? (
              /* Kategori emojisi: düz ikon yerine renkli/"3D" simge. */
              <AppText style={styles.pinEmoji}>{point.emoji}</AppText>
            ) : (
              <IconFor kind={point.kind} icon={point.icon} color={toneColor(theme, tone)} />
            )}
          </View>
        </View>
        <View
          style={[
            styles.pinTip,
            {
              backgroundColor: theme.colors.surface,
              borderColor: toneColor(theme, tone),
            },
          ]}
        />
      </Pressable>
    </MapboxMarker>
  );
}

/** `Mapbox.MarkerView` yalnızca native modül varken çağrılır. */
function MapboxMarker({
  id,
  coordinate,
  anchor,
  children,
}: {
  id: string;
  coordinate: [number, number];
  anchor: { x: number; y: number };
  children: React.ReactElement;
}) {
  if (!Mapbox) {
    return null;
  }
  return (
    <Mapbox.MarkerView id={id} coordinate={coordinate} anchor={anchor}>
      {children}
    </Mapbox.MarkerView>
  );
}

function IconFor({
  kind,
  icon,
  color,
}: {
  kind: Exclude<MapPoint['kind'], 'cluster' | 'friend'>;
  icon?: string | null;
  color: string;
}) {
  const name = (icon as keyof typeof Ionicons.glyphMap | undefined) ?? MAP_KIND_ICON[kind];
  return <Ionicons name={name} size={14} color={color} />;
}

const styles = StyleSheet.create({
  selfDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(56,189,248,0.25)',
  },
  selfDotInner: { width: 8, height: 8, borderRadius: 4 },
  cluster: {
    minWidth: 38,
    height: 38,
    paddingHorizontal: 8,
    borderRadius: 19,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clusterText: { color: '#FFFFFF', fontSize: 13 },
  clusterBadge: {
    position: 'absolute',
    top: -5,
    right: -6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  clusterBadgeText: { color: '#FFFFFF', fontSize: 10 },
  clusterAvatar: {
    position: 'absolute',
    bottom: 2,
    left: 2,
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    zIndex: 1,
  },
  friendWrap: { alignItems: 'center' },
  friendPulse: { left: '50%', top: -1, marginLeft: -22 },
  friendRing: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  friendAvatar: {
    position: 'absolute',
    width: 37,
    height: 37,
    borderRadius: 18.5,
  },
  selfAvatarRing: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  selfAvatarImg: {
    position: 'absolute',
    width: 35,
    height: 35,
    borderRadius: 17.5,
  },
  friendTip: { borderTopWidth: 7, borderLeftWidth: 6, borderRightWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent' },
  checkinPin: {
    width: 46,
    height: 46,
    borderRadius: 16,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  checkinAvatar: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 13,
  },
  checkinTip: {
    width: 0,
    height: 0,
    marginTop: -1,
    borderTopWidth: 9,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  checkinPulse: { left: '50%', top: -2, marginLeft: -25 },
  checkinPulseGroup: { left: '50%', top: -2, marginLeft: -29 },
  checkinStack: {
    width: 68,
    height: 40,
    borderRadius: 14,
    borderWidth: 2.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stackAvatar: {
    position: 'absolute',
    top: 5,
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  checkinCount: {
    position: 'absolute',
    bottom: 5,
    right: -7,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  checkinCountText: { color: '#FFFFFF', fontSize: 10, fontWeight: '700' },
  checkinBadge: {
    position: 'absolute',
    bottom: 5,
    right: -5,
    minWidth: 21,
    height: 21,
    borderRadius: 10.5,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11,18,32,0.85)',
    zIndex: 2,
  },
  checkinBadgeText: { fontSize: 11, lineHeight: 14 },
  pinWrap: { alignItems: 'center' },
  premiumPin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    maxWidth: 118,
    paddingHorizontal: 8,
    borderRadius: 11,
    borderWidth: 1.5,
  },
  premiumIconWrap: {
    width: 19,
    height: 19,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  premiumLabel: { fontSize: 11.5 },
  premiumTip: {
    width: 8,
    height: 8,
    marginTop: -4,
    transform: [{ rotate: '45deg' }],
    borderRadius: 1.5,
  },
  postCard: {
    width: 46,
    height: 46,
    borderRadius: 13,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  postThumb: { position: 'absolute', width: 41, height: 41, borderRadius: 10.5 },
  postText: { flex: 1, width: '100%', padding: 4, justifyContent: 'center' },
  postVideoBadge: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: 'rgba(11,18,32,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyRing: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pin: {
    width: 38,
    height: 38,
    borderRadius: 14,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinInner: { width: 30, height: 30, borderRadius: 10.5, alignItems: 'center', justifyContent: 'center' },
  pinEmoji: { fontSize: 15, lineHeight: 18 },
  capitalPin: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 2,
    backgroundColor: PREMIUM_MARKER.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capitalTip: {
    width: 8,
    height: 8,
    marginTop: -4,
    transform: [{ rotate: '45deg' }],
    borderRadius: 1.5,
  },
  pricePin: {
    minWidth: 52,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  priceTip: {
    width: 8,
    height: 8,
    marginTop: -5,
    transform: [{ rotate: '45deg' }],
    borderBottomWidth: 2,
    borderRightWidth: 2,
  },
  pinTip: {
    width: 9,
    height: 9,
    marginTop: -5,
    transform: [{ rotate: '45deg' }],
    borderBottomWidth: 2,
    borderRightWidth: 2,
  },
});
