import { useRouter } from '@/utils/router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';

import { AppText } from '@/components/ui';
import { PlaceCoverImage } from '@/features/explore/components/PlaceCoverImage';
import { FeedWindowTile } from '@/features/feed/components/FeedWindowTile';
import { venueGradient } from '@/features/places/venue-gradient';
import { usePharmacies } from '@/features/pharmacy/hooks/use-pharmacy';
import type { PharmacySummary } from '@/features/pharmacy/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/** Ray üstünde gösterilen en yeni nöbetçi eczane üst sınırı. */
const MAX_TILES = 12;

function dutyBadge(item: PharmacySummary): { icon: 'medkit'; text: string; color?: string } {
  const state = item.state;
  if (state?.on_duty_now) {
    return { icon: 'medkit', text: 'NÖBETÇİ', color: '#B3261E' };
  }
  if (state?.duty_today) {
    return { icon: 'medkit', text: 'BUGÜN NÖBETÇİ', color: '#B26A00' };
  }
  if (state?.work_state === 'open') {
    return { icon: 'medkit', text: 'AÇIK', color: '#166953' };
  }
  return { icon: 'medkit', text: 'ECZANE' };
}

function meta(item: PharmacySummary): { icon: 'location'; text: string } | null {
  const parts: string[] = [];
  if (item.distance_km != null) {
    parts.push(`${item.distance_km.toFixed(1)} km`);
  }
  if (item.district) {
    parts.push(item.district);
  }
  return parts.length > 0 ? { icon: 'location', text: parts.join(' · ') } : null;
}

/**
 * Akış rayı: nöbetçi/açık eczaneler — Check-insRail ile aynı pencere
 * dili. Önce "şu an nöbetçi" liste çekilir; boşsa "bugün nöbetçi"ye
 * düşer, o da boşsa ray kendini gizler.
 */
export function PharmaciesRail() {
  const { theme } = useTheme();
  const router = useRouter();
  const now = usePharmacies({ mode: 'on_duty_now', limit: MAX_TILES });
  const today = usePharmacies(
    { mode: 'duty_today', limit: MAX_TILES },
    { enabled: now.isSuccess && (now.data?.items.length ?? 0) === 0 },
  );
  const items = (now.data?.items.length ?? 0) > 0 ? now.data!.items : (today.data?.items ?? []);

  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.dot, { backgroundColor: theme.colors.danger }]} />
          <AppText variant="label">Nöbetçi Eczaneler</AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm eczaneler"
          onPress={() => {
            haptics.tap();
            router.push('/nobetci-eczaneler' as never);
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
        data={items.slice(0, MAX_TILES)}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <FeedWindowTile
            background={
              <PlaceCoverImage
                coverPath={item.cover_path}
                name={item.name}
                lat={item.lat}
                lng={item.lng}
                size="card"
                attribution="badge"
                style={StyleSheet.absoluteFill}
                recycleKey={item.id}
                fallback={
                  <LinearGradient
                    colors={[venueGradient(item.name)[0], venueGradient(item.name)[1]]}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 1 }}
                    style={StyleSheet.absoluteFill}
                  >
                    <Ionicons
                      name="medkit"
                      size={70}
                      color="rgba(255,255,255,0.16)"
                      style={styles.watermark}
                    />
                  </LinearGradient>
                }
              />
            }
            gradient={venueGradient(item.name)}
            watermarkIcon="medkit"
            badge={dutyBadge(item)}
            title={item.name}
            meta={meta(item)}
            accessibilityLabel={`${item.name} eczanesi`}
            onPress={() => router.push(`/eczaneler/${item.slug}` as never)}
          />
        )}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        initialNumToRender={6}
        windowSize={5}
        removeClippedSubviews
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 8 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  list: { paddingHorizontal: 4 },
  watermark: { position: 'absolute', right: -10, bottom: -6 },
});
