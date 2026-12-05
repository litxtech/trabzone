import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { AppText, Avatar, Button, Screen, ScreenHeader } from '@/components/ui';
import { listActivities } from '@/features/activity/services/activity-service';
import type { ActivityEntry } from '@/features/activity/types';
import { MAP_DEFAULT_CAMERA } from '@/features/map/constants';
import { reverseGeocodeDetailed } from '@/features/map/services/map-service';
import { publicMediaUrl } from '@/features/media/media-service';
import { useVenueDiscovery } from '@/features/places/hooks/use-venue';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const FALLBACK_POINT = { lat: MAP_DEFAULT_CAMERA.lat, lng: MAP_DEFAULT_CAMERA.lng };

type VenueGroup = {
  placeId: string;
  name: string;
  coverPath: string | null;
  category: string | null;
  district: string | null;
  distanceM: number | null;
  activeNow: number;
  friendsHere: number;
  people: ActivityEntry[];
};

type LocationState = 'loading' | 'granted' | 'fallback';

function personName(post: ActivityEntry['post']): string {
  const full = [post.author_first_name, post.author_last_name].filter(Boolean).join(' ').trim();
  return full || post.author_username;
}

function remainingLabel(expiresAt: string): string {
  const left = new Date(expiresAt).getTime() - Date.now();
  if (left <= 0) {
    return 'süresi doldu';
  }
  const minutes = Math.floor(left / 60000);
  if (minutes < 60) {
    return `${minutes} dk kaldı`;
  }
  return `${Math.floor(minutes / 60)} sa kaldı`;
}

function distanceLabel(meters: number | null): string | null {
  if (meters == null) {
    return null;
  }
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

/** Nabız atan canlı nokta — kartlardaki "N kişi burada" rozeti için. */
function LiveDot({ color, size = 8 }: { color: string; size?: number }) {
  const [pulse] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const anim = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1400, useNativeDriver: true }),
    );
    anim.start();
    return () => anim.stop();
  }, [pulse]);
  return (
    <View style={{ width: size + 6, height: size + 6, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        style={{
          position: 'absolute',
          width: size + 6,
          height: size + 6,
          borderRadius: (size + 6) / 2,
          backgroundColor: color,
          opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
          transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.6] }) }],
        }}
      />
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}

/**
 * "Kim nerede" ekranı: çevrede aktif check-in'i olan mekânlar, mekân başına
 * görünür kişi listesi ve toplam canlı sayaçlar.
 */
export default function CheckinsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const screenActive = useScreenActive();

  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locState, setLocState] = useState<LocationState>('loading');
  const [district, setDistrict] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      let point: { lat: number; lng: number } | null = null;
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (permission.granted) {
          const last = await Location.getLastKnownPositionAsync({ maxAge: 180_000 });
          if (last) {
            point = { lat: last.coords.latitude, lng: last.coords.longitude };
          }
        }
      } catch {
        point = null;
      }
      if (cancelled) {
        return;
      }
      if (point) {
        setCoords(point);
        setLocState('granted');
      } else {
        // İzin yoksa/son konum bilinmiyorsa şehir geneli görünüm (Trabzon merkez).
        setCoords(FALLBACK_POINT);
        setLocState('fallback');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!coords || locState !== 'granted') {
      return;
    }
    let cancelled = false;
    void reverseGeocodeDetailed(coords).then((result) => {
      if (cancelled || !result.ok) {
        return;
      }
      const label = result.data.district ?? result.data.neighborhood ?? null;
      if (label) {
        setDistrict(label);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [coords, locState]);

  const live = useQuery({
    queryKey: ['checkins', 'live', coords?.lat ?? null, coords?.lng ?? null],
    enabled: !!coords,
    queryFn: async () => {
      const res = await listActivities({
        sort: 'nearby',
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        limit: 60,
      });
      if (!res.ok) {
        throw res.error;
      }
      return res.data.items;
    },
    staleTime: 30_000,
    refetchInterval: screenActive ? 60_000 : false,
  });

  const disc = useVenueDiscovery({
    lat: coords?.lat ?? null,
    lng: coords?.lng ?? null,
    mode: 'active',
    radiusM: 40000,
    enabled: !!coords,
  });

  // Aktiviteleri mekâna göre grupla; keşif RPC'sindeki mekânlarla birleştir.
  const groups = useMemo<VenueGroup[]>(() => {
    const map = new Map<string, VenueGroup>();
    for (const entry of live.data ?? []) {
      const placeId = entry.activity.place_id;
      if (!placeId) {
        continue;
      }
      const group = map.get(placeId) ?? {
        placeId,
        name: entry.activity.place_name ?? 'Mekân',
        coverPath: entry.activity.place_cover_path ?? null,
        category: entry.activity.place_category ?? null,
        district: null,
        distanceM: null,
        activeNow: 0,
        friendsHere: 0,
        people: [],
      };
      group.people.push(entry);
      group.activeNow = Math.max(group.activeNow, entry.activity.place_active_now ?? 0);
      map.set(placeId, group);
    }
    for (const venue of disc.data ?? []) {
      const group = map.get(venue.id);
      if (group) {
        group.district = group.district ?? venue.district;
        group.distanceM = venue.distance_m;
        group.friendsHere = venue.friends_here;
        group.activeNow = Math.max(group.activeNow, venue.active_now);
        group.coverPath = group.coverPath ?? venue.cover_path;
        group.category = group.category ?? venue.category_slug;
      } else {
        map.set(venue.id, {
          placeId: venue.id,
          name: venue.name,
          coverPath: venue.cover_path,
          category: venue.category_slug,
          district: venue.district,
          distanceM: venue.distance_m,
          activeNow: venue.active_now,
          friendsHere: venue.friends_here,
          people: [],
        });
      }
    }
    return [...map.values()]
      .filter((g) => g.people.length > 0 || g.activeNow > 0)
      .sort(
        (a, b) =>
          b.people.length + b.activeNow - (a.people.length + a.activeNow) ||
          (a.distanceM ?? 999999) - (b.distanceM ?? 999999),
      );
  }, [live.data, disc.data]);

  // Mekâna bağlı olmayan ama konum etiketi/aktivitesi olan paylaşımlar.
  const loose = useMemo(
    () =>
      (live.data ?? []).filter(
        (e) => !e.activity.place_id && (e.activity.place_label || e.activity.items.length > 0),
      ),
    [live.data],
  );

  const peopleTotal = useMemo(() => {
    const seen = new Set<string>();
    for (const entry of live.data ?? []) {
      seen.add(entry.post.author_id);
    }
    return seen.size;
  }, [live.data]);

  const loading = locState === 'loading' || (live.isLoading && !live.data);
  const isEmpty = !loading && groups.length === 0 && loose.length === 0;

  const openCheckin = (group: VenueGroup) => {
    haptics.tap();
    router.push(
      `/checkin?place=${encodeURIComponent(group.placeId)}&name=${encodeURIComponent(group.name)}` as never,
    );
  };

  const personRow = (entry: ActivityEntry, accent = false) => {
    const { post, activity } = entry;
    const name = post.is_mine ? 'Sen' : personName(post);
    const items = activity.items.slice(0, 2);
    return (
      <Pressable
        key={post.id}
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={() => {
          haptics.tap();
          if (!post.is_mine) {
            router.push(`/profile/${post.author_username}` as never);
          }
        }}
        style={({ pressed }) => [styles.personRow, { opacity: pressed ? 0.75 : 1 }]}
      >
        <Avatar
          uri={mediaPublicUrl('avatar', post.author_avatar_path)}
          name={post.author_username}
          size={34}
          recycleKey={post.author_id}
        />
        <View style={styles.personText}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {name}
          </AppText>
          <View style={styles.personMeta}>
            {items.map((item, index) => (
              <View
                key={`${item.code ?? item.label}-${index}`}
                style={[
                  styles.miniChip,
                  { backgroundColor: accent ? 'rgba(255,255,255,0.18)' : theme.colors.surfaceMuted },
                ]}
              >
                {item.emoji ? <AppText variant="caption">{item.emoji}</AppText> : null}
                <AppText variant="caption" color={accent ? '#FFFFFF' : 'textSecondary'} numberOfLines={1}>
                  {item.label}
                </AppText>
              </View>
            ))}
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {formatRelativeTr(post.created_at)}
            </AppText>
          </View>
        </View>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {remainingLabel(activity.expires_at)}
        </AppText>
      </Pressable>
    );
  };

  const venueCard = (group: VenueGroup) => {
    const visibleCount = group.people.length;
    const total = Math.max(group.activeNow, visibleCount);
    const extraPeople = total - Math.min(visibleCount, 3);
    const meta = [group.category, group.district, distanceLabel(group.distanceM)]
      .filter(Boolean)
      .join(' · ');
    return (
      <View
        key={group.placeId}
        style={[
          styles.venueCard,
          { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          theme.shadows.xs,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${group.name} mekânını aç`}
          onPress={() => {
            haptics.tap();
            router.push(`/places/${group.placeId}?tab=people` as never);
          }}
          style={({ pressed }) => [styles.venueHead, { opacity: pressed ? 0.85 : 1 }]}
        >
          <View style={[styles.venueCover, { backgroundColor: theme.colors.primarySoft }]}>
            {group.coverPath ? (
              <Animated.Image
                source={{ uri: publicMediaUrl('place-media', group.coverPath) ?? undefined }}
                style={StyleSheet.absoluteFill}
                resizeMode="cover"
              />
            ) : (
              <Ionicons name="business-outline" size={20} color={theme.colors.primary} />
            )}
          </View>
          <View style={styles.venueHeadText}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {group.name}
            </AppText>
            {meta ? (
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {meta}
              </AppText>
            ) : null}
          </View>
          <View style={[styles.livePill, { backgroundColor: theme.colors.successSoft }]}>
            <LiveDot color={theme.colors.success} size={6} />
            <AppText variant="caption" color="success">
              {total} kişi
            </AppText>
          </View>
        </Pressable>

        {visibleCount > 0 ? (
          <View style={styles.peopleList}>
            {group.people.slice(0, 3).map((entry) => personRow(entry))}
            {extraPeople > 0 ? (
              <AppText variant="caption" color="primary" style={styles.morePeople}>
                +{extraPeople} kişi daha · mekândakileri gör
              </AppText>
            ) : null}
          </View>
        ) : (
          <View style={styles.peopleList}>
            <AppText variant="caption" color="textSecondary" numberOfLines={2}>
              {total} kişi burada aktif — kimliklerini mekân sayfasında gör
            </AppText>
          </View>
        )}

        {group.friendsHere > 0 ? (
          <View style={styles.friendRow}>
            <Ionicons name="people" size={13} color={theme.colors.primary} />
            <AppText variant="caption" color="primary">
              {group.friendsHere} arkadaşın burada
            </AppText>
          </View>
        ) : null}

        <View style={styles.venueActions}>
          <Button
            label="Ben de buradayım"
            size="sm"
            variant="primary"
            onPress={() => openCheckin(group)}
            leftIcon={<Ionicons name="radio" size={14} color={theme.colors.onPrimary} />}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mekân sayfasını aç"
            onPress={() => {
              haptics.tap();
              router.push(`/places/${group.placeId}` as never);
            }}
            style={({ pressed }) => [
              styles.venueLink,
              { borderColor: theme.colors.border, opacity: pressed ? 0.75 : 1 },
            ]}
          >
            <AppText variant="caption" color="primary">
              Mekânı aç
            </AppText>
            <Ionicons name="chevron-forward" size={12} color={theme.colors.primary} />
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <Screen>
      <ScreenHeader
        title="Canlı Mekânlar"
        subtitle="Kim nerede, kaç kişi — anlık check-in haritası"
        onBack={router.canGoBack() ? () => router.back() : undefined}
      />
      <ScrollView
        contentContainerStyle={styles.body}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={live.isRefetching && !live.isLoading}
            onRefresh={() => {
              void live.refetch();
              void disc.refetch();
            }}
            tintColor={theme.colors.primary}
          />
        }
      >
        <LinearGradient
          colors={[theme.gradients.aurora[0], theme.gradients.aurora[1]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[styles.hero, theme.shadows.card]}
        >
          <LiveDot color="#FFFFFF" size={9} />
          <View style={styles.heroText}>
            <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
              {district ? `${district} çevresi canlı` : locState === 'fallback' ? 'Trabzon canlı' : 'Çevren canlı'}
            </AppText>
            <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={2}>
              {loading
                ? 'Canlı mekânlar taranıyor…'
                : isEmpty
                  ? locState === 'fallback'
                    ? 'Konumunu açarsan çevrendeki canlı mekânları görürsün'
                    : 'Şu an yakında aktif check-in yok — ilk sen yap'
                  : `${peopleTotal} kişi · ${groups.length} mekân hareketli`}
            </AppText>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Check-in yap"
            onPress={() => {
              haptics.tap();
              router.push('/checkin' as never);
            }}
            style={({ pressed }) => [styles.heroCta, { opacity: pressed ? 0.85 : 1 }]}
          >
            <Ionicons name="radio" size={13} color={theme.colors.primary} />
            <AppText variant="caption" color="primary" style={styles.heroCtaText}>
              Check-in
            </AppText>
          </Pressable>
        </LinearGradient>

        {loading ? (
          <View style={styles.loadingWrap}>
            <ActivityIndicator size="small" color={theme.colors.primary} />
            <AppText variant="caption" color="textSecondary">
              Kimin nerede olduğu bulunuyor…
            </AppText>
          </View>
        ) : null}

        {isEmpty ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name="moon-outline" size={22} color={theme.colors.primary} />
            </View>
            <AppText variant="bodyStrong">Şu an her yer sakin</AppText>
            <AppText variant="caption" color="textSecondary" style={styles.emptyText}>
              Yakınında aktif check-in görünmüyor. Bir mekânda check-in yap,
              arkadaşların seni görsün.
            </AppText>
            <Button
              label="İlk check-in'i sen yap"
              size="sm"
              variant="primary"
              onPress={() => {
                haptics.tap();
                router.push('/checkin' as never);
              }}
              leftIcon={<Ionicons name="radio" size={14} color={theme.colors.onPrimary} />}
            />
          </View>
        ) : null}

        {!loading && groups.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <AppText variant="bodyStrong">Hareketli mekânlar</AppText>
              <AppText variant="caption" color="textTertiary">
                {groups.length} mekân
              </AppText>
            </View>
            <View style={styles.venueList}>{groups.map(venueCard)}</View>
          </View>
        ) : null}

        {!loading && loose.length > 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <AppText variant="bodyStrong">Konum etiketli aktiviteler</AppText>
              <AppText variant="caption" color="textTertiary">
                {loose.length} kişi
              </AppText>
            </View>
            <View
              style={[
                styles.looseCard,
                { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
              ]}
            >
              {loose.slice(0, 8).map((entry) => (
                <View key={entry.post.id} style={styles.looseRowWrap}>
                  {personRow(entry)}
                  {entry.activity.place_label ? (
                    <View style={styles.loosePlace}>
                      <Ionicons name="location-outline" size={11} color={theme.colors.textTertiary} />
                      <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                        {entry.activity.place_label}
                      </AppText>
                    </View>
                  ) : null}
                </View>
              ))}
              {loose.length > 8 ? (
                <AppText variant="caption" color="primary" style={styles.morePeople}>
                  +{loose.length - 8} kişi daha
                </AppText>
              ) : null}
            </View>
          </View>
        ) : null}

        <View style={styles.bottomPad} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 16, paddingTop: 10, gap: 14 },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderRadius: 18,
  },
  heroText: { flex: 1, gap: 2 },
  heroCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  heroCtaText: { fontWeight: '700' },
  loadingWrap: { alignItems: 'center', gap: 8, paddingVertical: 26 },
  emptyCard: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 22,
    paddingVertical: 26,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyText: { textAlign: 'center', lineHeight: 17 },
  section: { gap: 10 },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  venueList: { gap: 10 },
  venueCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
  },
  venueHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  venueCover: {
    width: 48,
    height: 48,
    borderRadius: 14,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  venueHeadText: { flex: 1, gap: 2 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  peopleList: { gap: 8 },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  personText: { flex: 1, gap: 3 },
  personMeta: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  miniChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  morePeople: { paddingHorizontal: 4, paddingTop: 2 },
  friendRow: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 2 },
  venueActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  venueLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  looseCard: {
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 10,
  },
  looseRowWrap: { gap: 3 },
  loosePlace: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 44 },
  bottomPad: { height: 30 },
});
