import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle as SvgCircle, Polygon } from 'react-native-svg';

import { AppText } from '@/components/ui';
import { publicMediaUrl, type MediaBucket } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';

import { hasMapboxToken, staticMapUrl } from '../services/map-service';
import type { MapCamera, MapPoint } from '../types';
import { clamp, projectToPixels } from '../utils/geo';
import { PREMIUM_MARKER, initialsFor, markerTone, toneColor } from '../utils/map-theme';
import { LivePulse } from './LivePulse';
import { MapCanvasFallback } from './MapCanvasFallback';
import type { MapCanvasProps } from './map-canvas-types';

/**
 * Web: native harita motoru yok. Mapbox Static Images API ile gerçek harita
 * karoları gösterilir; işaretler mercator projeksiyonuyla yerleştirilir.
 * Yakınlaştırma düğmeleri çalışır, serbest kaydırma yoktur — bu sınırlama
 * arayüzde açıkça belirtilir.
 */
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
  preview = false,
  onMarkerPress,
  onCameraChange,
}: MapCanvasProps) {
  const { theme } = useTheme();
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Web'de kamera kontrol edilen state'tir: odak, arama ve zoom aynı kaynaktan
  // gelir. `focus` geldiğinde kamera taşınır; ekranlar da bu sayede işarete
  // veya sonuç kümesine odaklanabilir.
  const [camera, setCamera] = useState<MapCamera>(initialCamera);

  useEffect(() => {
    // Kamera, çağıran ekranın verdiği başlangıç kamerasıyla eşitlenir.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCamera((current) =>
      current.lat === initialCamera.lat &&
      current.lng === initialCamera.lng &&
      current.zoom === initialCamera.zoom
        ? current
        : initialCamera,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCamera.lat, initialCamera.lng, initialCamera.zoom]);

  useEffect(() => {
    if (!focus) {
      return;
    }
    // Yalnızca programatik odak isteklerinde kamera taşınır.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCamera(focus.camera);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.nonce]);

  const url = useMemo(() => {
    if (!hasMapboxToken() || size.width < 20) {
      return null;
    }
    return staticMapUrl({
      center: { lat: camera.lat, lng: camera.lng },
      zoom: camera.zoom,
      width: size.width,
      height: Math.max(size.height, 240),
      dark,
      route: route ?? undefined,
    });
  }, [camera.lat, camera.lng, camera.zoom, dark, route, size.height, size.width]);

  if (!hasMapboxToken()) {
    return (
      <MapCanvasFallback
        camera={camera}
        markers={markers}
        message="Web haritası için Mapbox anahtarı gerekli."
        onMarkerPress={onMarkerPress}
      />
    );
  }

  const zoomBy = (delta: number) => {
    const next = {
      lat: camera.lat,
      lng: camera.lng,
      zoom: clamp(camera.zoom + delta, 3, 18),
    };
    setCamera(next);
    onCameraChange(next);
  };

  const polygonPoints =
    polygon && polygon.length >= 3 && size.width > 20
      ? polygon
          .map((point) => {
            const position = projectToPixels(point, camera, size);
            return `${position.x},${position.y}`;
          })
          .join(' ')
      : null;

  return (
    <View
      style={StyleSheet.absoluteFill}
      onLayout={(event) =>
        setSize({
          width: event.nativeEvent.layout.width,
          height: event.nativeEvent.layout.height,
        })
      }
    >
      {url ? (
        <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" transition={180} />
      ) : null}

      {polygonPoints ? (
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          <Polygon
            points={polygonPoints}
            fill={theme.colors.primary}
            fillOpacity={0.16}
            stroke={theme.colors.primary}
            strokeWidth={2.5}
            strokeDasharray="6 5"
          />
        </Svg>
      ) : null}

      {heat && heat.length > 0 ? (
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          {heat.map((cell, index) => {
            const position = projectToPixels(cell, camera, size);
            const max = Math.max(...heat.map((c) => c.intensity), 1);
            const t = Math.min(1, cell.intensity / max);
            const fill =
              t < 0.3 ? '#3882F6'
              : t < 0.55 ? '#FFD640'
              : t < 0.8 ? '#FF8C42'
              : '#EB4034';
            return (
              <SvgCircle
                key={`heat-${index}`}
                cx={position.x}
                cy={position.y}
                r={22 + 26 * t}
                fill={fill}
                fillOpacity={0.5}
              />
            );
          })}
        </Svg>
      ) : null}

      {hotspots && hotspots.length > 0 ? (
        <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
          {hotspots.map((spot, index) => {
            const position = projectToPixels(spot, camera, size);
            const r = Math.min(48, 24 + spot.intensity * 4);
            return (
              <SvgCircle
                key={`hotspot-${index}`}
                cx={position.x}
                cy={position.y}
                r={r}
                fill="#EB4034"
                fillOpacity={0.55}
              />
            );
          })}
        </Svg>
      ) : null}

      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Mapbox ve OpenStreetMap telif bilgisi"
        onPress={() => void Linking.openURL('https://www.mapbox.com/about/maps/')}
        style={styles.attribution}
      >
        <AppText variant="caption" style={styles.attributionText}>
          © Mapbox © OpenStreetMap
        </AppText>
      </Pressable>

      {markers.slice(0, 120).map((point) => {
        if (size.width < 20) {
          return null;
        }
        const position = projectToPixels(point, camera, size);
        if (
          position.x < -24 ||
          position.y < -24 ||
          position.x > size.width + 24 ||
          position.y > size.height + 24
        ) {
          return null;
        }
        // Premium işaret (otel/tesis): altın çerçeveli koyu kart, ikon + etiket.
        if (point.premium) {
          return (
            <Pressable
              key={point.id}
              accessibilityRole="button"
              accessibilityLabel={`${point.title}${point.label ? `, ${point.label}` : ''}`}
              onPress={() => onMarkerPress(point)}
              style={[styles.premiumWrap, { left: position.x - 44, top: position.y - 46 }]}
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
                    name={(point.icon as never) ?? 'bed'}
                    size={12}
                    color={PREMIUM_MARKER.iconColor}
                  />
                </View>
                <AppText
                  variant="caption"
                  numberOfLines={1}
                  style={[
                    styles.premiumLabel,
                    { color: point.textColor ?? PREMIUM_MARKER.text },
                  ]}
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
          );
        }
        return (
          <Pressable
            key={point.id}
            accessibilityRole="button"
            accessibilityLabel={point.title}
            onPress={() => onMarkerPress(point)}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            style={[styles.pin, { left: position.x - 15, top: position.y - 30 }]}
          >
            {point.kind === 'friend' ? (
              <LivePulse
                color={toneColor(theme, markerTone(point.kind))}
                size={40}
                style={styles.pinPulse}
              />
            ) : null}
            {point.kind === 'cluster' ? (
              (() => {
                // Aynı-bölge kümesi: önizleme üyesinin görseli + üye sayısı.
                const preview = (point.meta as { preview?: MapPoint } | undefined)?.preview;
                const social =
                  preview?.kind === 'post' ||
                  preview?.kind === 'reel' ||
                  preview?.kind === 'story';
                if (social && preview) {
                  const pmeta = (preview.meta ?? {}) as {
                    media?: { path?: string; type?: string }[];
                    bucket?: Exclude<MediaBucket, 'message-media'>;
                  };
                  const first = Array.isArray(pmeta.media) ? pmeta.media[0] : null;
                  const thumb = first?.path
                    ? publicMediaUrl(pmeta.bucket ?? 'posts', first.path)
                    : null;
                  const previewAvatar =
                    preview.avatarUrl ?? mediaPublicUrl('avatar', preview.avatarPath);
                  const img = thumb ?? previewAvatar;
                  return (
                    <View style={styles.clusterWrap}>
                      <View
                        style={[
                          styles.socialRing,
                          { borderColor: theme.colors.accent, backgroundColor: theme.colors.surface },
                        ]}
                      >
                        <AppText variant="caption" style={{ color: theme.colors.primaryDeep, fontSize: 9 }}>
                          {initialsFor(preview.title)}
                        </AppText>
                        {img ? (
                          <Image source={{ uri: img }} style={styles.socialImg} contentFit="cover" />
                        ) : null}
                      </View>
                      <View style={[styles.clusterBadge, { backgroundColor: theme.colors.primary }]}>
                        <AppText variant="label" style={{ color: '#FFFFFF', fontSize: 9 }}>
                          {point.count ?? ''}
                        </AppText>
                      </View>
                    </View>
                  );
                }
                return (
                  <View
                    style={[
                      styles.pinBody,
                      {
                        backgroundColor: point.color ?? theme.colors.primary,
                        borderColor: point.color ?? toneColor(theme, markerTone(point.kind)),
                      },
                    ]}
                  >
                    <AppText variant="caption" style={{ color: '#FFFFFF', fontSize: 9 }}>
                      {String(point.count ?? '')}
                    </AppText>
                  </View>
                );
              })()
            ) : point.kind === 'post' || point.kind === 'reel' || point.kind === 'story' ? (
              (() => {
                const meta = (point.meta ?? {}) as {
                  media?: { path?: string; type?: string }[];
                  bucket?: Exclude<MediaBucket, 'message-media'>;
                  unseen?: boolean;
                };
                const thumb =
                  point.kind === 'post' || point.kind === 'reel'
                    ? (Array.isArray(meta.media) && meta.media[0]?.path
                        ? publicMediaUrl(meta.bucket ?? 'posts', meta.media[0].path)
                        : null) ?? (point.avatarUrl ?? mediaPublicUrl('avatar', point.avatarPath))
                    : point.avatarUrl ?? mediaPublicUrl('avatar', point.avatarPath);
                const ring =
                  point.kind === 'post' || point.kind === 'reel'
                    ? theme.colors.accent
                    : meta.unseen
                      ? theme.colors.info
                      : theme.colors.border;
                return (
                  <View
                    style={[
                      styles.socialRing,
                      { borderColor: ring, backgroundColor: theme.colors.surface },
                    ]}
                  >
                    <AppText variant="caption" style={{ color: theme.colors.primaryDeep, fontSize: 9 }}>
                      {initialsFor(point.title)}
                    </AppText>
                    {thumb ? (
                      <Image
                        source={{ uri: thumb }}
                        style={styles.socialImg}
                        contentFit="cover"
                      />
                    ) : null}
                  </View>
                );
              })()
            ) : (
            <View
              style={[
                styles.pinBody,
                point.label ? styles.pinBodyWide : null,
                {
                  backgroundColor: point.color ?? theme.colors.surface,
                  borderColor: point.color ?? toneColor(theme, markerTone(point.kind)),
                },
              ]}
            >
              <AppText
                variant="caption"
                style={{
                  color: point.color ? (point.textColor ?? '#FFFFFF') : toneColor(theme, markerTone(point.kind)),
                  fontSize: point.emoji ? 13 : 9,
                }}
                numberOfLines={1}
              >
                {point.label ?? point.emoji ?? '•'}
              </AppText>
            </View>
            )}
            {point.kind === 'cluster' ? null : (
              <View
                style={[
                  styles.pinTip,
                  { borderTopColor: point.color ?? toneColor(theme, markerTone(point.kind)) },
                ]}
              />
            )}
          </Pressable>
        );
      })}

      {userLocation ? (
        selfAvatar ? (
          <View
            style={[
              styles.selfAvatarRing,
              {
                left: projectToPixels(userLocation, camera, size).x - 19,
                top: projectToPixels(userLocation, camera, size).y - 19,
                borderColor: theme.colors.info,
                backgroundColor: theme.colors.surface,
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
          <View
            style={[
              styles.self,
              {
                left: projectToPixels(userLocation, camera, size).x - 8,
                top: projectToPixels(userLocation, camera, size).y - 8,
                backgroundColor: theme.colors.info,
              },
            ]}
          />
        )
      ) : null}

      {!preview ? (
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yakınlaştır"
            onPress={() => zoomBy(1)}
            style={[styles.control, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
          >
            <Ionicons name="add" size={18} color={theme.colors.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Uzaklaştır"
            onPress={() => zoomBy(-1)}
            style={[styles.control, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
          >
            <Ionicons name="remove" size={18} color={theme.colors.text} />
          </Pressable>
        </View>
      ) : null}

      {!preview ? (
        <View style={styles.noteWrap} pointerEvents="none">
          <AppText variant="caption" style={styles.note}>
            Web önizleme · Mapbox · Serbest kaydırma mobil uygulamada
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  pin: { position: 'absolute', alignItems: 'center' },
  pinTip: {
    width: 0,
    height: 0,
    marginTop: -1,
    borderTopWidth: 8,
    borderLeftWidth: 6.5,
    borderRightWidth: 6.5,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  pinPulse: { left: '50%', top: -5, marginLeft: -20 },
  pinBody: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinBodyWide: { width: 54, height: 26, borderRadius: 8 },
  premiumWrap: { position: 'absolute', width: 88, alignItems: 'center' },
  premiumPin: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    maxWidth: 88,
    paddingHorizontal: 7,
    borderRadius: 10,
    borderWidth: 1.5,
  },
  premiumIconWrap: {
    width: 18,
    height: 18,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  premiumLabel: { fontSize: 10.5, fontWeight: '700' },
  premiumTip: {
    width: 8,
    height: 8,
    marginTop: -4,
    transform: [{ rotate: '45deg' }],
    borderRadius: 1.5,
  },
  self: { position: 'absolute', width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: '#FFFFFF' },
  selfAvatarRing: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  selfAvatarImg: { position: 'absolute', width: 33, height: 33, borderRadius: 16.5 },
  socialRing: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  socialImg: { position: 'absolute', width: 34, height: 34, borderRadius: 17 },
  clusterWrap: { alignItems: 'center', justifyContent: 'center' },
  clusterBadge: {
    position: 'absolute',
    top: -5,
    right: -5,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  controls: { position: 'absolute', right: 12, top: 64, gap: 8 },
  control: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteWrap: { position: 'absolute', left: 12, top: 10 },
  note: { color: 'rgba(255,255,255,0.72)', fontSize: 9 },
  attribution: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 6,
    backgroundColor: 'rgba(15,23,42,0.62)',
  },
  attributionText: { color: '#FFFFFF', fontSize: 9 },
});
