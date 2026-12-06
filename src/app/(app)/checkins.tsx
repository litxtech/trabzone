import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { CheckinTile } from '@/features/activity/components/CheckinsRail';
import { useActivities } from '@/features/activity/hooks/use-activities';
import type { ActivityEntry } from '@/features/activity/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

const OTHER_GROUP = 'Diğer';

/**
 * Check-in'in bölge etiketi: mekân ilçesi öncelikli; ilçe yoksa şehir
 * (Trabzon dışındaki işletmeler kendi şehir adıyla düşer); hiçbiri yoksa
 * "Diğer" grubuna gider.
 */
function regionOf(entry: ActivityEntry): string {
  return (
    entry.activity.place_district ?? entry.activity.place_city ?? OTHER_GROUP
  );
}

type RegionGroup = {
  name: string;
  isOther: boolean;
  items: ActivityEntry[];
};

type Row =
  | { type: 'header'; key: string; name: string; count: number; isOther: boolean }
  | { type: 'cells'; key: string; items: ActivityEntry[] };

export default function CheckinsScreen() {
  return (
    <FeatureGate feature="module.checkin" title="Ben Buradayım">
      <CheckinsScreenInner />
    </FeatureGate>
  );
}

function CheckinsScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const query = useActivities('new');

  const entries = useMemo(() => {
    const seen = new Set<string>();
    const out: ActivityEntry[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const entry of page.items) {
        if (seen.has(entry.post.id)) {
          continue;
        }
        seen.add(entry.post.id);
        out.push(entry);
      }
    }
    return out;
  }, [query.data]);

  // Bölge grupları: en çok check-in yapılan ilçe en üstte; "Diğer" hep sonda.
  const groups = useMemo<RegionGroup[]>(() => {
    const byRegion = new Map<string, ActivityEntry[]>();
    for (const entry of entries) {
      const key = regionOf(entry);
      const list = byRegion.get(key) ?? [];
      list.push(entry);
      byRegion.set(key, list);
    }
    return [...byRegion.entries()]
      .map(([name, items]) => ({ name, items, isOther: name === OTHER_GROUP }))
      .sort(
        (a, b) =>
          Number(a.isOther) - Number(b.isOther) ||
          b.items.length - a.items.length ||
          a.name.localeCompare(b.name, 'tr'),
      );
  }, [entries]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    for (const group of groups) {
      out.push({
        type: 'header',
        key: `h:${group.name}`,
        name: group.name,
        count: group.items.length,
        isOther: group.isOther,
      });
      for (let i = 0; i < group.items.length; i += 2) {
        out.push({
          type: 'cells',
          key: `c:${group.name}:${i}`,
          items: group.items.slice(i, i + 2),
        });
      }
    }
    return out;
  }, [groups]);

  const openPost = (entry: ActivityEntry) => {
    haptics.tap();
    router.push(`/post/${entry.post.id}` as never);
  };

  const header = (
    <View style={styles.headWrap}>
      <LinearGradient
        colors={[theme.gradients.aurora[0], theme.gradients.aurora[1]]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.hero, theme.shadows.card]}
      >
        <View style={styles.heroIcon}>
          <Ionicons name="location" size={20} color="#FFFFFF" />
        </View>
        <View style={styles.heroText}>
          <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
            {entries.length > 0
              ? `${entries.length} kişi şu an bir yerde`
              : 'Kim nerede — canlı check-in haritası'}
          </AppText>
          <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={2}>
            {entries.length > 0
              ? `${groups.filter((g) => !g.isOther).length} bölgede hareket var`
              : 'Aktif check-in\'ler burada bölge bölge listelenir'}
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
    </View>
  );

  const empty = query.isLoading ? (
    <View style={styles.skelWrap}>
      <Skeleton height={150} radius={18} />
      <View style={styles.skelRow}>
        <Skeleton height={190} radius={20} style={styles.skelCell} />
        <Skeleton height={190} radius={20} style={styles.skelCell} />
      </View>
    </View>
  ) : (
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
        Aktif check-in görünmüyor. Bir mekânda check-in yap, arkadaşların seni görsün.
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
  );

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader
        title="Check-in'ler"
        subtitle="Bölge bölge — en hareketli ilçe en üstte"
        onBack={router.canGoBack() ? () => router.back() : undefined}
      />
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) =>
          item.type === 'header' ? (
            <View style={styles.regionHead}>
              <View style={styles.regionTitle}>
                <Ionicons
                  name={item.isOther ? 'help-circle-outline' : 'map-outline'}
                  size={15}
                  color={item.isOther ? theme.colors.textTertiary : theme.colors.primary}
                />
                <AppText variant="bodyStrong">{item.name}</AppText>
              </View>
              <View style={[styles.countChip, { backgroundColor: theme.colors.primarySoft }]}>
                <AppText variant="caption" color="primary">
                  {item.count} check-in
                </AppText>
              </View>
            </View>
          ) : (
            <View style={styles.cellRow}>
              {item.items.map((entry) => (
                <View key={entry.post.id} style={styles.cell}>
                  <CheckinTile entry={entry} fill onPress={() => openPost(entry)} />
                </View>
              ))}
              {item.items.length === 1 ? <View style={styles.cell} /> : null}
            </View>
          )
        }
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshing={query.isRefetching && !query.isFetchingNextPage}
        onRefresh={() => void query.refetch()}
        onEndReachedThreshold={0.6}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) {
            void query.fetchNextPage();
          }
        }}
        ListFooterComponent={
          query.isFetchingNextPage ? (
            <ActivityIndicator color={theme.colors.primary} style={styles.footerLoader} />
          ) : undefined
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { paddingHorizontal: 20, paddingBottom: 40, gap: 10 },
  headWrap: { paddingBottom: 8 },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderRadius: 18,
  },
  heroIcon: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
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
  regionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    paddingBottom: 2,
  },
  regionTitle: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  countChip: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  cellRow: { flexDirection: 'row', gap: 10 },
  cell: { flex: 1, minWidth: 0 },
  skelWrap: { gap: 12, paddingTop: 8 },
  skelRow: { flexDirection: 'row', gap: 10 },
  skelCell: { flex: 1 },
  emptyCard: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 22,
    paddingVertical: 26,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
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
  footerLoader: { paddingVertical: 16 },
});
