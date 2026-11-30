import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Screen, ScreenHeader } from '@/components/ui';
import { useHistoryAtlas } from '@/features/history/hooks/use-history';
import { HISTORY_GOLD, HISTORY_PERIODS } from '@/features/history/constants';
import type { HistoryCity, HistoryState } from '@/features/history/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

function normalize(value: string): string {
  return value.toLocaleLowerCase('tr-TR');
}

function cityStates(city: HistoryCity): string {
  return Array.from(new Set(city.capitals.map((link) => link.state_name))).join(', ');
}

/** Türk Tarih Atlası keşif ekranı: dönem, devlet ve ülkeye göre filtreleme. */
export default function AtlasScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const atlas = useHistoryAtlas(true);

  const [period, setPeriod] = useState<string | null>(null);
  const [stateFilter, setStateFilter] = useState<string | null>(null);
  const [countryFilter, setCountryFilter] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const cities = useMemo(() => atlas.data?.cities ?? [], [atlas.data]);

  // Dönem seçiliyken yalnızca o dönemde izi olan devletler gösterilir.
  const states = useMemo(() => {
    const map = new Map<string, HistoryState>();
    for (const city of cities) {
      for (const link of city.capitals) {
        if (period && link.period !== period) {
          continue;
        }
        if (!map.has(link.state_id)) {
          map.set(link.state_id, {
            id: link.state_id,
            name: link.state_name,
            period: link.state_period,
            start_year: link.state_start,
            end_year: link.state_end,
          });
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => (a.start_year ?? 9999) - (b.start_year ?? 9999),
    );
  }, [cities, period]);

  const countries = useMemo(() => {
    const set = new Set<string>();
    for (const city of cities) {
      if (period && !city.capitals.some((link) => link.period === period)) {
        continue;
      }
      if (stateFilter && !city.capitals.some((link) => link.state_id === stateFilter)) {
        continue;
      }
      set.add(city.country);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'tr'));
  }, [cities, period, stateFilter]);

  const filtered = useMemo(() => {
    const needle = normalize(query.trim());
    return cities.filter((city) => {
      if (period && !city.capitals.some((link) => link.period === period)) {
        return false;
      }
      if (stateFilter && !city.capitals.some((link) => link.state_id === stateFilter)) {
        return false;
      }
      if (countryFilter && city.country !== countryFilter) {
        return false;
      }
      if (needle) {
        const haystack = normalize(
          [city.name, city.historical_name, city.modern_name, city.country, cityStates(city)]
            .filter(Boolean)
            .join(' '),
        );
        if (!haystack.includes(needle)) {
          return false;
        }
      }
      return true;
    });
  }, [cities, period, stateFilter, countryFilter, query]);

  const chip = (
    key: string,
    label: string,
    active: boolean,
    onPress: () => void,
    gold = false,
  ) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: active
            ? gold
              ? HISTORY_GOLD
              : theme.colors.primaryDeep
            : theme.colors.surfaceMuted,
          borderColor: active ? (gold ? HISTORY_GOLD : theme.colors.primaryDeep) : theme.colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <AppText
        variant="caption"
        numberOfLines={1}
        style={{ color: active ? (gold ? '#101A2E' : theme.colors.onPrimary) : theme.colors.textSecondary }}
      >
        {label}
      </AppText>
    </Pressable>
  );

  const renderCity = ({ item }: { item: HistoryCity }) => {
    const statesText = cityStates(item);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.name} detayını aç`}
        onPress={() => {
          haptics.tap();
          router.push(`/atlas/${item.slug}` as never);
        }}
        style={({ pressed }) => [
          styles.row,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <View style={[styles.rowBadge, { borderColor: HISTORY_GOLD, backgroundColor: `${HISTORY_GOLD}14` }]}>
          <Ionicons name="sparkles" size={15} color={HISTORY_GOLD} />
        </View>
        <View style={styles.rowText}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {item.name}
          </AppText>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {[item.historical_name && item.historical_name !== item.name ? item.historical_name : null, statesText]
              .filter(Boolean)
              .join(' · ')}
          </AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {item.country}
          </AppText>
        </View>
        <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
      </Pressable>
    );
  };

  return (
    <Screen style={styles.screen} padded={false}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16 }}>
        <ScreenHeader
          title="Türk Tarih Atlası"
          subtitle={atlas.data ? `${cities.length} tarihî merkez` : 'Tarihî Türk başkentleri'}
          onBack={() => router.back()}
        />

        <View
          style={[
            styles.search,
            { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
          ]}
        >
          <Ionicons name="search-outline" size={16} color={theme.colors.textTertiary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Şehir, devlet veya ülke ara…"
            placeholderTextColor={theme.colors.textTertiary}
            style={[styles.searchInput, { color: theme.colors.text }]}
            autoCorrect={false}
            returnKeyType="search"
          />
          {query ? (
            <Pressable accessibilityLabel="Aramayı temizle" hitSlop={8} onPress={() => setQuery('')}>
              <Ionicons name="close-circle" size={16} color={theme.colors.textTertiary} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
          style={styles.chipScroll}
          keyboardShouldPersistTaps="handled"
        >
          {chip('all', 'Tümü', period === null, () => setPeriod(null), true)}
          {HISTORY_PERIODS.map((item) =>
            chip(item.key, item.label, period === item.key, () => setPeriod(item.key), true),
          )}
        </ScrollView>

        {states.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
            style={styles.chipScroll}
            keyboardShouldPersistTaps="handled"
          >
            {chip('state-all', 'Tüm devletler', stateFilter === null, () => setStateFilter(null))}
            {states.map((state) =>
              chip(state.id, state.name, stateFilter === state.id, () =>
                setStateFilter((current) => (current === state.id ? null : state.id)),
              ),
            )}
          </ScrollView>
        ) : null}

        {countries.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
            style={styles.chipScroll}
            keyboardShouldPersistTaps="handled"
          >
            {chip('country-all', 'Tüm ülkeler', countryFilter === null, () => setCountryFilter(null))}
            {countries.map((country) =>
              chip(`c:${country}`, country, countryFilter === country, () =>
                setCountryFilter((current) => (current === country ? null : country)),
              ),
            )}
          </ScrollView>
        ) : null}
      </View>

      {atlas.isLoading ? (
        <View style={styles.state}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : atlas.isError ? (
        <Pressable style={styles.state} onPress={() => void atlas.refetch()}>
          <Ionicons name="cloud-offline-outline" size={24} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textSecondary" align="center">
            Atlas yüklenemedi. Tekrar dene.
          </AppText>
        </Pressable>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.slug}
          renderItem={renderCity}
          contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + 24 }]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.state}>
              <Ionicons name="sparkles-outline" size={24} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary" align="center">
                Bu filtrelere uyan tarihî merkez yok.
              </AppText>
            </View>
          }
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  searchInput: { flex: 1, fontSize: 14, padding: 0 },
  chipScroll: { flexGrow: 0, marginBottom: 4 },
  chipRow: { flexDirection: 'row', gap: 6, paddingVertical: 4, paddingRight: 16 },
  chip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  list: { paddingHorizontal: 16, gap: 8, paddingTop: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  rowBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, gap: 1 },
  state: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 48 },
});
