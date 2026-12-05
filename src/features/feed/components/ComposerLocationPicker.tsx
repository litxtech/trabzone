import Ionicons from '@expo/vector-icons/Ionicons';
import * as Location from 'expo-location';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppText, TextField } from '@/components/ui';
import { PlaceTagPicker } from '@/features/explore/components/PlaceTagPicker';
import { useExploreBootstrap, useGeoCities } from '@/features/explore/hooks/use-explore';
import type { ExploreSearchItem } from '@/features/explore/types';
import { MapSheet } from '@/features/map/components/MapSheet';
import { reverseGeocode } from '@/features/map/services/map-service';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/**
 * Besteleyicide seçilebilen konum.
 *
 * - `pin`: cihaz konumu — gönderi `map_pin_set` ile haritada tam noktada
 *   görünür.
 * - `geo`: şehir/ilçe/mahalle etiketi — `content_locations` üzerinden bağlanır,
 *   haritada yalnızca bölge merkezinde (yaklaşık) görünür.
 * - `place`: işletme etiketi — `place_content_links` üzerinden bağlanır,
 *   haritada işletmenin konumunda görünür.
 */
export type ComposerLocation =
  | { type: 'pin'; lat: number; lng: number; label: string | null }
  | {
      type: 'geo';
      kind: 'city' | 'district' | 'neighborhood';
      id: string;
      name: string;
      /** Mahalle için ilçe adı gibi bağlam satırı. */
      hint: string | null;
    }
  | { type: 'place'; place: ExploreSearchItem };

type GeoKind = 'city' | 'district' | 'neighborhood';

const GEO_META: Record<GeoKind, { icon: string; tag: string }> = {
  city: { icon: 'business-outline', tag: 'Şehir' },
  district: { icon: 'map-outline', tag: 'İlçe' },
  neighborhood: { icon: 'home-outline', tag: 'Mahalle' },
};

function normalize(value: string) {
  return value.toLocaleLowerCase('tr').trim();
}

function locationTitle(value: ComposerLocation): string {
  if (value.type === 'pin') {
    return value.label ?? 'Mevcut konum';
  }
  if (value.type === 'geo') {
    return value.name;
  }
  return value.place.title;
}

function locationIcon(value: ComposerLocation): string {
  if (value.type === 'pin') {
    return 'navigate-outline';
  }
  if (value.type === 'geo') {
    return GEO_META[value.kind].icon;
  }
  return 'storefront-outline';
}

function locationHint(value: ComposerLocation): string {
  if (value.type === 'pin') {
    return 'Haritada tam nokta olarak görünür';
  }
  if (value.type === 'geo') {
    return [value.hint, GEO_META[value.kind].tag, 'yaklaşık konum']
      .filter(Boolean)
      .join(' · ');
  }
  return (
    [value.place.category, value.place.subtitle].filter(Boolean).join(' · ') ||
    'İşletme konumunda görünür'
  );
}

/**
 * Gönderi besteleyicisindeki birleşik konum satırı. Şehir, bölge ve işletme
 * seçimi tek kartta toplanır; seçim varsa "haritada görünür" rozeti taşır.
 */
export function ComposerLocationRow({
  value,
  onPress,
  onClear,
  dark = false,
}: {
  value: ComposerLocation | null;
  onPress: () => void;
  onClear: () => void;
  /** Reels gibi her zaman koyu yüzeylerde kullanılan varyant. */
  dark?: boolean;
}) {
  const { theme } = useTheme();
  const muted = dark ? '#8F9BB6' : theme.colors.textTertiary;
  const accent = dark ? '#93C5FD' : theme.colors.primaryDeep;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `Konum: ${locationTitle(value)}` : 'Konum ekle'}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: dark ? '#0E1524' : theme.colors.surface,
          borderColor: value
            ? theme.colors.primary
            : dark
              ? 'rgba(255,255,255,0.08)'
              : theme.colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.rowIcon,
          {
            backgroundColor: dark
              ? 'rgba(96,165,250,0.14)'
              : value
                ? theme.colors.primarySoft
                : theme.colors.surfaceMuted,
          },
        ]}
      >
        <Ionicons
          name={(value ? locationIcon(value) : 'location-outline') as never}
          size={16}
          color={value ? accent : muted}
        />
      </View>
      <View style={styles.flex}>
        <AppText
          variant="body"
          color={value ? (dark ? '#FFFFFF' : 'text') : muted}
          numberOfLines={1}
        >
          {value ? locationTitle(value) : 'Konum ekle'}
        </AppText>
        {value ? (
          <View style={styles.mapBadgeRow}>
            <Ionicons name="map" size={11} color={accent} />
            <AppText variant="caption" color={accent} numberOfLines={1}>
              Sosyal haritada görünür · {locationHint(value)}
            </AppText>
          </View>
        ) : (
          <AppText variant="caption" color={muted}>
            İsteğe bağlı — konumlu paylaşım sosyal haritada görünür
          </AppText>
        )}
      </View>
      {value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Konumu kaldır"
          hitSlop={8}
          onPress={onClear}
        >
          <Ionicons name="close-circle" size={18} color={muted} />
        </Pressable>
      ) : (
        <Ionicons name="chevron-forward" size={16} color={muted} />
      )}
    </Pressable>
  );
}

type GeoItem = {
  type: 'geo';
  kind: GeoKind;
  id: string;
  name: string;
  hint: string | null;
};

/**
 * Modern konum seçici: tek dokunuşla cihaz konumu, aranabilir
 * şehir/ilçe/mahalle listesi ve işletme etiketi tek sheet'te.
 */
export function ComposerLocationSheet({
  visible,
  onClose,
  onSelect,
}: {
  visible: boolean;
  onClose: () => void;
  onSelect: (value: ComposerLocation) => void;
}) {
  const { theme } = useTheme();
  const [query, setQuery] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [placeOpen, setPlaceOpen] = useState(false);
  const debounced = useDebouncedValue(query.trim(), 200);
  const needle = normalize(debounced);

  const bootstrap = useExploreBootstrap({ enabled: visible });
  const cities = useGeoCities();

  const geoItems = useMemo(() => {
    const items: GeoItem[] = [];
    for (const city of cities.data ?? []) {
      if (!city.is_active) {
        continue;
      }
      items.push({
        type: 'geo',
        kind: 'city',
        id: city.id,
        name: city.name,
        hint: null,
      });
    }
    for (const district of bootstrap.data?.districts ?? []) {
      items.push({
        type: 'geo',
        kind: 'district',
        id: String(district.id),
        name: district.name,
        hint: bootstrap.data?.city?.name ?? null,
      });
      for (const nb of district.neighborhoods ?? []) {
        items.push({
          type: 'geo',
          kind: 'neighborhood',
          id: String(nb.id),
          name: nb.name,
          hint: district.name,
        });
      }
    }
    if (!needle) {
      return items;
    }
    return items.filter(
      (item) =>
        normalize(item.name).includes(needle) ||
        (item.hint ? normalize(item.hint).includes(needle) : false),
    );
  }, [bootstrap.data, cities.data, needle]);

  const cityItems = geoItems.filter((item) => item.kind === 'city');
  const districtItems = geoItems.filter((item) => item.kind === 'district');
  const neighborhoodItems = geoItems.filter((item) => item.kind === 'neighborhood');
  // Arama yokken listeyi yöreyle başlat: ilçeler ve mahalleler öncelikli.
  const shownCities = needle ? cityItems : cityItems.slice(0, 8);
  const shownDistricts = needle ? districtItems : districtItems;
  const shownNeighborhoods = needle ? neighborhoodItems : neighborhoodItems.slice(0, 40);

  const close = () => {
    setQuery('');
    setPinError(null);
    onClose();
  };

  const pickGeo = (item: GeoItem) => {
    haptics.selection();
    onSelect({
      type: 'geo',
      kind: item.kind,
      id: item.id,
      name: item.name,
      hint: item.hint,
    });
    close();
  };

  const pickCurrent = async () => {
    if (pinBusy) {
      return;
    }
    setPinBusy(true);
    setPinError(null);
    try {
      const granted = await Location.requestForegroundPermissionsAsync();
      if (!granted.granted) {
        setPinError('Konum izni verilmedi. Ayarlardan izin verip yeniden deneyebilirsin.');
        return;
      }
      const current = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const point = { lat: current.coords.latitude, lng: current.coords.longitude };
      const geo = await reverseGeocode(point);
      haptics.selection();
      onSelect({ type: 'pin', ...point, label: geo.ok ? geo.data : null });
      close();
    } catch {
      setPinError('Konum alınamadı. Bağlantını kontrol edip yeniden dene.');
    } finally {
      setPinBusy(false);
    }
  };

  const renderGeoRow = (item: GeoItem) => (
    <Pressable
      key={`${item.kind}-${item.id}`}
      accessibilityRole="button"
      accessibilityLabel={`${item.name} (${GEO_META[item.kind].tag})`}
      onPress={() => pickGeo(item)}
      style={({ pressed }) => [
        styles.geoRow,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <View style={[styles.geoIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons
          name={GEO_META[item.kind].icon as never}
          size={15}
          color={theme.colors.primaryDeep}
        />
      </View>
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {item.name}
        </AppText>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {[item.hint, GEO_META[item.kind].tag].filter(Boolean).join(' · ')} · yaklaşık konum
        </AppText>
      </View>
      <Ionicons name="add-circle-outline" size={18} color={theme.colors.textTertiary} />
    </Pressable>
  );

  return (
    <>
      <MapSheet
        visible={visible && !placeOpen}
        onClose={close}
        title="Konum ekle"
        subtitle="Konumlu gönderi sosyal haritada görünür. Bölge etiketlerinde tam adresin hiçbir zaman gösterilmez."
        maxHeightRatio={0.9}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mevcut konumumu kullan"
          disabled={pinBusy}
          onPress={() => void pickCurrent()}
          style={({ pressed }) => [
            styles.hero,
            {
              backgroundColor: theme.colors.primarySoft,
              borderColor: theme.colors.primary,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <View style={[styles.heroIcon, { backgroundColor: theme.colors.primary }]}>
            {pinBusy ? (
              <ActivityIndicator size="small" color={theme.colors.onPrimary} />
            ) : (
              <Ionicons name="navigate" size={18} color={theme.colors.onPrimary} />
            )}
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong" color="primaryDeep">
              Mevcut konumum
            </AppText>
            <AppText variant="caption" color="textSecondary">
              {pinBusy ? 'Konum alınıyor…' : 'Haritada seçtiğin noktada görünür'}
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.colors.primaryDeep} />
        </Pressable>

        {pinError ? (
          <View style={[styles.notice, { backgroundColor: theme.colors.dangerSoft }]}>
            <Ionicons name="alert-circle-outline" size={15} color={theme.colors.danger} />
            <AppText variant="caption" color="danger" style={styles.flex}>
              {pinError}
            </AppText>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Mekan ekle"
          onPress={() => setPlaceOpen(true)}
          style={({ pressed }) => [
            styles.hero,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          <View style={[styles.heroIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="storefront-outline" size={18} color={theme.colors.primaryDeep} />
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong">Mekan ekle</AppText>
            <AppText variant="caption" color="textSecondary">
              Gönderi mekanın harita konumunda görünür
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
        </Pressable>

        <TextField
          value={query}
          onChangeText={setQuery}
          placeholder="Şehir, ilçe veya mahalle ara…"
          leftIcon="search"
          autoCapitalize="none"
          returnKeyType="search"
        />

        {geoItems.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="search-outline" size={24} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textTertiary" align="center">
              {bootstrap.isLoading || cities.isLoading
                ? 'Bölgeler yükleniyor…'
                : 'Eşleşen bölge bulunamadı.'}
            </AppText>
          </View>
        ) : (
          <View style={styles.list}>
            {shownDistricts.length > 0 ? (
              <AppText variant="overline" color="textTertiary">
                İLÇELER
              </AppText>
            ) : null}
            {shownDistricts.map(renderGeoRow)}
            {shownNeighborhoods.length > 0 ? (
              <AppText variant="overline" color="textTertiary">
                MAHALLELER
              </AppText>
            ) : null}
            {shownNeighborhoods.map(renderGeoRow)}
            {shownCities.length > 0 ? (
              <AppText variant="overline" color="textTertiary">
                ŞEHİRLER
              </AppText>
            ) : null}
            {shownCities.map(renderGeoRow)}
          </View>
        )}

        <View style={[styles.privacy, { backgroundColor: theme.colors.surfaceMuted }]}>
          <Ionicons name="shield-checkmark-outline" size={15} color={theme.colors.textSecondary} />
          <AppText variant="caption" color="textSecondary" style={styles.flex}>
            Şehir, ilçe ve mahalle etiketlerinde haritada yalnızca bölge merkezi gösterilir — tam
            adresin hiçbir zaman paylaşılmaz.
          </AppText>
        </View>
      </MapSheet>

      <PlaceTagPicker
        visible={placeOpen}
        onClose={() => setPlaceOpen(false)}
        onSelect={(item) => {
          onSelect({ type: 'place', place: item });
          setPlaceOpen(false);
          close();
        }}
        onClear={() => setPlaceOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 14,
  },
  rowIcon: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  mapBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  heroIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    padding: 10,
    borderRadius: 12,
  },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 24, paddingHorizontal: 12 },
  list: { gap: 8, paddingBottom: 4 },
  geoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  geoIcon: { width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  privacy: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: 12,
  },
});
