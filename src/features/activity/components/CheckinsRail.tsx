import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { useMemo } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Avatar } from '@/components/ui';
import { useActivities } from '@/features/activity/hooks/use-activities';
import { activityPlaceRegion, type ActivityEntry } from '@/features/activity/types';
import { publicMediaUrl } from '@/features/media/media-service';
import { venueGradient } from '@/features/places/venue-gradient';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/** Ray üstünde gösterilen en yeni check-in üst sınırı. */
const MAX_TILES = 12;

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.max(0, Math.floor(diff / 60000));
  if (minutes < 1) return 'şimdi';
  if (minutes < 60) return `${minutes} dk`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} sa`;
  return `${Math.floor(hours / 24)} g`;
}

function placeName(entry: ActivityEntry): string {
  return entry.activity.place_name ?? entry.activity.place_label ?? 'Konum';
}

function coverUri(entry: ActivityEntry): string | null {
  const media = entry.post.media?.find((item) => item.media_type === 'image');
  if (media) {
    return publicMediaUrl('posts', media.thumbnail_path ?? media.storage_path);
  }
  if (entry.activity.place_cover_path) {
    return publicMediaUrl('place-media', entry.activity.place_cover_path);
  }
  return null;
}

function personName(entry: ActivityEntry): string {
  if (entry.post.is_mine) {
    return 'Sen';
  }
  return entry.post.author_first_name?.trim() || entry.post.author_username || 'Üye';
}

/** Tek pencere: tam-bleed zemin + üstte BURADA rozeti + altta scrim/içerik.
 * `fill`: raydaki sabit 148px yerine hücre genişliğini doldurur (ızgara). */
export function CheckinTile({
  entry,
  onPress,
  fill = false,
}: {
  entry: ActivityEntry;
  onPress: () => void;
  fill?: boolean;
}) {
  const { theme } = useTheme();
  const uri = coverUri(entry);
  const venue = placeName(entry);
  const region = activityPlaceRegion(entry.activity);
  const gradient = venueGradient(venue);
  const activeNow = entry.activity.place_active_now ?? 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${venue} check-in'i`}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [
        styles.tile,
        fill ? styles.tileFill : null,
        theme.shadows.sm,
        { opacity: pressed ? 0.9 : 1 },
      ]}
    >
      {uri ? (
        <AppImage source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <LinearGradient
          colors={[gradient[0], gradient[1]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        >
          <Ionicons
            name="location"
            size={70}
            color="rgba(255,255,255,0.16)"
            style={styles.watermark}
          />
        </LinearGradient>
      )}

      {/* Üst rozetler: canlı pencere dili. BURADA rozeti yalnızca hâlâ
          aktif check-in'lerde durur — geçmiş (profil sekmesi) kiremitlerde
          süresi geçmiş pencere "buradayım" gibi okunmasın. */}
      <View style={styles.topRow} pointerEvents="none">
        {entry.activity.is_active ? (
          <View style={styles.liveBadge}>
            <Ionicons name="location" size={9} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
              BURADA
            </AppText>
          </View>
        ) : (
          <View />
        )}
        {entry.post.is_mine && entry.activity.is_active ? (
          <View style={styles.roleBadge}>
            <AppText variant="caption" color="#FFFFFF" style={styles.badgeText}>
              Senin
            </AppText>
          </View>
        ) : (
          <View style={styles.timeChip}>
            <AppText variant="caption" color="rgba(255,255,255,0.9)" style={styles.badgeText}>
              {timeAgo(entry.activity.created_at)}
            </AppText>
          </View>
        )}
      </View>

      <LinearGradient
        colors={['rgba(4,8,18,0)', 'rgba(4,8,18,0.55)', 'rgba(4,8,18,0.92)']}
        locations={[0.3, 0.65, 1]}
        style={styles.scrim}
        pointerEvents="none"
      />

      <View style={styles.bottom} pointerEvents="none">
        <View style={styles.nameRow}>
          <Avatar
            size={18}
            uri={mediaPublicUrl('avatar', entry.post.author_avatar_path)}
            name={personName(entry)}
          />
          <AppText variant="caption" color="#FFFFFF" numberOfLines={1} style={styles.flex}>
            {personName(entry)}
          </AppText>
        </View>
        <AppText variant="label" color="#FFFFFF" numberOfLines={2} style={styles.venue}>
          {venue}
        </AppText>
        {region ? (
          <View style={styles.metaRow}>
            <Ionicons name="location-outline" size={10} color="rgba(255,255,255,0.85)" />
            <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>
              {region}
            </AppText>
          </View>
        ) : null}
        {activeNow > 0 ? (
          <View style={styles.metaRow}>
            <Ionicons name="people" size={10} color="rgba(255,255,255,0.85)" />
            <AppText variant="caption" color="rgba(255,255,255,0.85)">
              {activeNow} kişi burada
            </AppText>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * Feed üstündeki yatay check-in rayı: canlı yayın rayıyla aynı pencere
 * dili. Aktivite yoksa hiçbir şey çizmez.
 */
export function CheckinsRail() {
  const { theme } = useTheme();
  const router = useRouter();
  const query = useActivities('new');

  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: ActivityEntry[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const entry of page.items) {
        if (seen.has(entry.post.id)) {
          continue;
        }
        seen.add(entry.post.id);
        out.push(entry);
        if (out.length >= MAX_TILES) {
          return out;
        }
      }
    }
    return out;
  }, [query.data]);

  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.dot, { backgroundColor: theme.colors.success }]} />
          <AppText variant="label">Check-in&apos;ler</AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm check-in'ler"
          onPress={() => {
            haptics.tap();
            router.push('/checkins' as never);
          }}
          hitSlop={8}
        >
          <AppText variant="label" color="primary">
            Tümü
          </AppText>
        </Pressable>
      </View>
      <FlatList
        horizontal
        data={items}
        keyExtractor={(entry) => entry.post.id}
        renderItem={({ item }) => (
          <CheckinTile entry={item} onPress={() => router.push(`/post/${item.post.id}` as never)} />
        )}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={5}
        removeClippedSubviews
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  wrap: { gap: 8, paddingTop: 2, paddingBottom: 4 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  row: { gap: 10, paddingHorizontal: 20 },
  // Canlı yayın önizleme kiremitiyle birebir aynı pencere boyutu.
  tile: {
    width: 148,
    height: 208,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
    backgroundColor: 'rgba(11,16,32,0.4)',
  },
  // Izgara hücresi: genişliği hücreden alır; profil ızgarasında raydan
  // biraz daha kısa pencere oranı (0.8) kullanılır.
  tileFill: { width: '100%', height: undefined, aspectRatio: 0.8 },
  watermark: {
    position: 'absolute',
    right: -12,
    top: '32%',
  },
  topRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  badgeText: { fontWeight: '700', letterSpacing: 0.5, fontSize: 9 },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 6,
    backgroundColor: '#22A06B',
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  timeChip: {
    borderRadius: 999,
    backgroundColor: 'rgba(4,8,18,0.45)',
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  roleBadge: {
    borderRadius: 999,
    backgroundColor: '#4169F5',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  scrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '62%' },
  bottom: {
    position: 'absolute',
    left: 9,
    right: 9,
    bottom: 9,
    gap: 2,
  },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  venue: { fontSize: 13 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
