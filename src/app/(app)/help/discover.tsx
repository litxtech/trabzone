import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button, QuickRefreshControl, SelectSheet, Skeleton } from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { HelpEmptyState } from '@/features/help/components/HelpBits';
import { HelpRequestCard } from '@/features/help/components/HelpRequestCard';
import { HELP_CATEGORIES, TRABZON_DISTRICTS } from '@/features/help/constants';
import { HELP_DEMO_REQUESTS } from '@/features/help/demo';
import { useHelpDiscover } from '@/features/help/hooks/use-help';
import type { HelpCategory, HelpRequest } from '@/features/help/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

export default function HelpDiscoverScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const [category, setCategory] = useState<HelpCategory | null>(null);
  const [district, setDistrict] = useState<string | null>(null);
  const [districtSheet, setDistrictSheet] = useState(false);

  const query = useHelpDiscover({ category, district });
  const items = useMemo(
    () => (query.data?.pages ?? []).flatMap((page) => page.items),
    [query.data],
  );
  // Geliştirme önizlemesi: tasarım kontrolü için örnek çağrılar gerçek
  // listenin arkasına eklenir; filtreler örneklerde de çalışır.
  const display = useMemo(() => {
    if (!__DEV__) {
      return items;
    }
    const demos = HELP_DEMO_REQUESTS.filter(
      (r) => (!category || r.category === category) && (!district || r.district === district),
    );
    return [...items, ...demos];
  }, [items, category, district]);

  const openRequest = (request: HelpRequest, offer = false) => {
    haptics.tap();
    router.push(`/help/request/${request.id}${offer ? '?offer=1' : ''}` as never);
  };

  return (
    <Screen edges={['top', 'left', 'right']} keyboardAware={false}>
      <ScreenHeader title="Yakındaki Çağrılar" onBack={() => router.back()} />

      {/* Filtreler */}
      <View style={styles.filters}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={[
            { key: null, label: 'Tümü', icon: 'grid-outline' } as const,
            ...HELP_CATEGORIES.map((c) => ({
              key: c.key as HelpCategory | null,
              label: c.label,
              icon: c.icon,
            })),
          ]}
          keyExtractor={(item) => item.key ?? 'all'}
          contentContainerStyle={styles.filterRow}
          renderItem={({ item }) => {
            const active = category === item.key;
            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptics.selection();
                  setCategory(item.key);
                }}
                style={[
                  styles.filterChip,
                  active ? theme.shadows.xs : null,
                  {
                    backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
                    borderColor: active ? theme.colors.primary : 'transparent',
                  },
                ]}
              >
                <Ionicons
                  name={item.icon}
                  size={14}
                  color={active ? theme.colors.onPrimary : theme.colors.textTertiary}
                />
                <AppText
                  variant="caption"
                  color={active ? undefined : 'textSecondary'}
                  style={active ? { color: theme.colors.onPrimary } : undefined}
                >
                  {item.label}
                </AppText>
              </Pressable>
            );
          }}
        />
        <View style={styles.metaBar}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setDistrictSheet(true)}
            style={({ pressed }) => [
              styles.districtBtn,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Ionicons name="map-outline" size={14} color={theme.colors.primaryDeep} />
            <AppText variant="caption">{district ?? 'Tüm ilçeler'}</AppText>
            <Ionicons name="chevron-down" size={13} color={theme.colors.textTertiary} />
            {district ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="İlçe filtresini temizle"
                hitSlop={8}
                onPress={() => setDistrict(null)}
              >
                <Ionicons name="close-circle" size={15} color={theme.colors.textTertiary} />
              </Pressable>
            ) : null}
          </Pressable>
          {!query.isLoading ? (
            <AppText variant="caption" color="textTertiary">
              {display.length > 0 ? `${display.length} açık çağrı` : 'Açık çağrı yok'}
            </AppText>
          ) : null}
        </View>
      </View>

      <FlatList
        data={display}
        keyExtractor={(item) => item.id}
        numColumns={2}
        columnWrapperStyle={styles.columns}
        contentContainerStyle={styles.list}
        refreshControl={
          <QuickRefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
          />
        }
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) {
            void query.fetchNextPage();
          }
        }}
        renderItem={({ item }) => (
          <HelpRequestCard
            request={item}
            grid
            onPress={() => openRequest(item)}
            onHelp={item.is_mine ? undefined : () => openRequest(item, true)}
          />
        )}
        ListEmptyComponent={
          query.isLoading ? (
            <View style={styles.loadingWrap}>
              <Skeleton height={120} radius={18} />
              <Skeleton height={120} radius={18} />
            </View>
          ) : (
            <HelpEmptyState
              icon="compass-outline"
              title="Çağrı bulunamadı"
              message="Bu filtrelerde açık yardım çağrısı yok. Filtreleri genişletebilir veya daha sonra tekrar bakabilirsin."
            />
          )
        }
        ListFooterComponent={
          query.isFetchingNextPage ? (
            <Skeleton height={90} radius={18} />
          ) : display.length > 0 ? (
            <AppText variant="caption" color="textTertiary" align="center">
              Haritada yalnızca paylaşım izni verilen yaklaşık konumlar gösterilir.
            </AppText>
          ) : undefined
        }
      />

      <View style={styles.ctaWrap}>
        <Button
          label="Yardım İste"
          variant="primary"
          onPress={() => router.push('/help/create' as never)}
        />
      </View>

      <SelectSheet
        visible={districtSheet}
        title="İlçe filtrele"
        options={TRABZON_DISTRICTS}
        value={district}
        onSelect={(value) => {
          setDistrict(value);
          setDistrictSheet(false);
        }}
        onClose={() => setDistrictSheet(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { gap: 8, paddingTop: 8 },
  filterRow: { gap: 8, paddingHorizontal: 14 },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1.5,
  },
  metaBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginHorizontal: 14,
  },
  districtBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  list: { padding: 14, gap: 12, paddingBottom: 90 },
  columns: { gap: 12 },
  loadingWrap: { gap: 12 },
  ctaWrap: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 14,
  },
});

