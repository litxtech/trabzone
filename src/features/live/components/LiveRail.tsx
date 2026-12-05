import { useRouter } from '@/utils/router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useActiveLiveStreams, useMyLiveParticipation } from '@/features/live/hooks/use-live';
import { LivePreviewTile } from '@/features/live/components/LivePreviewTile';
import { useWatchedLiveIds } from '@/features/live/live-watch-store';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/** Aynı anda önizleme üretilen üst sınır: her kart bir LiveKit odasına bağlanır. */
const MAX_PREVIEW_TILES = 8;

/**
 * Feed üstündeki yatay canlı yayın rayı. Aktif yayın yoksa hiçbir şey
 * çizmez; liste `postgres_changes` ile anlık tazelenir.
 */
export function LiveRail() {
  const { theme } = useTheme();
  const router = useRouter();
  // Akış başka sekmenin/ekranın arkasındayken kartların LiveKit odaları
  // açık kalıp video çözmeye devam ediyordu — ısınma ve sekme geçişinde
  // takılmanın ana kaynağı.
  const screenActive = useScreenActive();
  const streams = useActiveLiveStreams();
  const uid = useAuthStore((state) => state.session?.user?.id);
  const participation = useMyLiveParticipation(uid);
  const watchedIds = useWatchedLiveIds();

  // Kendi yayınımızın (veya konuk olduğumuz yayının) önizleme kartı
  // viewer token'ıyla aynı LiveKit kimliğine bağlanırsa sunucu yayıncı
  // bağlantısını "duplicate identity" ile düşürür — kart hiç gösterilmez.
  // Tam ekran izlenen yayın da aynı sebeple bu sürede listeden düşer.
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
      {/* Yatay FlatList: ScrollView'un aksine ekran dışındaki kartlar
          sökülür — her kart bir LiveKit odasına bağlandığı için pencereleme
          feed'in üstündeki eşzamanlı bağlantı sayısını görünür kartlarla
          sınırlar. */}
      <FlatList
        horizontal
        data={items}
        keyExtractor={(stream) => stream.id}
        renderItem={({ item: stream }) => (
          <LivePreviewTile
            stream={stream}
            enabled={screenActive}
            onPress={() => router.push(`/live/${stream.id}` as never)}
          />
        )}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        initialNumToRender={3}
        maxToRenderPerBatch={2}
        windowSize={3}
        removeClippedSubviews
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
