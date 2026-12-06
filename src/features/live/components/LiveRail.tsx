import { useRouter } from '@/utils/router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useActiveLiveStreams, useMyLiveParticipation } from '@/features/live/hooks/use-live';
import { LivePreviewTile } from '@/features/live/components/LivePreviewTile';
import { useWatchedLiveIds } from '@/features/live/live-watch-store';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/** Rayda gösterilen üst sınır. */
const MAX_PREVIEW_TILES = 8;

/**
 * Feed üstündeki yatay canlı yayın rayı. Aktif yayın yoksa hiçbir şey
 * çizmez; liste `postgres_changes` ile anlık tazelenir. Kartlar yayına
 * bağlanmaz — buzlu önizlemedir, ses/video oynatmaz.
 */
export function LiveRail() {
  const { theme } = useTheme();
  const router = useRouter();
  const streams = useActiveLiveStreams();
  const uid = useAuthStore((state) => state.session?.user?.id);
  const participation = useMyLiveParticipation(uid);
  const watchedIds = useWatchedLiveIds();

  // Kendi yayınımızı ve tam ekran izlediğimiz yayını raydan düşürürüz.
  const items = (streams.data ?? [])
    .filter(
      (stream) =>
        stream.host_id !== uid &&
        !watchedIds.has(stream.id) &&
        !(participation?.status === 'joined' && stream.id === participation.stream_id),
    )
    .slice(0, MAX_PREVIEW_TILES);
  if (items.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <View style={[styles.dot, { backgroundColor: theme.colors.danger }]} />
          <AppText variant="label">Canlı Yayınlar</AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tüm canlı yayınlar"
          onPress={() => {
            haptics.tap();
            router.push('/live' as never);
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
        keyExtractor={(stream) => stream.id}
        renderItem={({ item: stream }) => (
          <LivePreviewTile
            stream={stream}
            onPress={() => router.push(`/live/${stream.id}` as never)}
          />
        )}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        initialNumToRender={4}
        windowSize={3}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 4, paddingBottom: 12, gap: 10 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  row: { paddingHorizontal: 20, gap: 12 },
});
