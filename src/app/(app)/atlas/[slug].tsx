import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, Screen, ScreenHeader } from '@/components/ui';
import { openUrl } from '@/features/in-app-browser';
import { siteBase } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { useHistoryAtlas } from '@/features/history/hooks/use-history';
import {
  CAPITAL_STATUS_LABEL,
  HISTORY_GOLD,
  HISTORY_PERIOD_LABEL,
} from '@/features/history/constants';
import type { HistoryCapitalLink } from '@/features/history/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

function yearRange(start: number | null, end: number | null): string {
  if (start != null && end != null) {
    return `${start}–${end}`;
  }
  if (start != null) {
    return `${start}–`;
  }
  return end != null ? `–${end}` : '';
}

function linkKey(link: HistoryCapitalLink, index: number): string {
  return `${link.state_id}:${link.start_year ?? index}`;
}

/** Tek tarihî merkezin detay sayfası; harita bağlantısı ve paylaşım buradan. */
export default function AtlasCityScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ slug?: string }>();
  const slug = typeof params.slug === 'string' ? params.slug : '';
  const atlas = useHistoryAtlas(true);
  const city = atlas.data?.cities.find((item) => item.slug === slug) ?? null;

  const showOnMap = () => {
    if (!city) {
      return;
    }
    haptics.tap();
    router.push(
      `/map?lat=${city.lat}&lng=${city.lng}&zoom=9&history=1&label=${encodeURIComponent(city.name)}` as never,
    );
  };

  const share = async () => {
    if (!city) {
      return;
    }
    haptics.tap();
    const states = Array.from(new Set(city.capitals.map((link) => link.state_name))).join(', ');
    const link = `${siteBase()}/atlas/${city.slug}`;
    await shareContent({
      title: `${city.name} · Türk Tarih Atlası`,
      message: `${city.name}${city.historical_name ? ` (${city.historical_name})` : ''} — ${states || 'Tarihî Türk başkenti'} · ${city.country}\n\nTrabzone Türk Tarih Atlası'nda keşfet:\n${link}`,
      url: link,
    });
  };

  return (
    <Screen padded={false}>
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16 }}>
        <ScreenHeader
          title={city?.name ?? 'Tarihî merkez'}
          subtitle={city?.historical_name && city.historical_name !== city.name ? city.historical_name : undefined}
          onBack={() => router.back()}
        />
      </View>

      {atlas.isLoading ? (
        <View style={styles.state}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : !city ? (
        <View style={styles.state}>
          <Ionicons name="sparkles-outline" size={26} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textSecondary" align="center">
            Bu tarihî merkez bulunamadı.
          </AppText>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 28 }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.hero, { borderColor: `${HISTORY_GOLD}66`, backgroundColor: `${HISTORY_GOLD}0F` }]}>
            <View style={[styles.heroBadge, { borderColor: HISTORY_GOLD, backgroundColor: `${HISTORY_GOLD}14` }]}>
              <Ionicons name="sparkles" size={26} color={HISTORY_GOLD} />
            </View>
            <AppText variant="label" color="textSecondary" align="center">
              Tarihî Türk başkentlerinden
            </AppText>
            <AppText variant="title" align="center">
              {city.name}
            </AppText>
            {city.historical_name && city.historical_name !== city.name ? (
              <AppText variant="body" color="textSecondary" align="center">
                {city.historical_name}
              </AppText>
            ) : null}
          </View>

          <View style={[styles.infoCard, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted }]}>
            <InfoRow label="Günümüzde" value={city.modern_name ?? city.name} />
            <InfoRow label="Ülke" value={city.country} />
            {city.capitals.length > 0 ? (
              <InfoRow
                label="Tarihî devletler"
                value={Array.from(new Set(city.capitals.map((link) => link.state_name))).join(', ')}
              />
            ) : null}
          </View>

          {city.capitals.length > 0 ? (
            <View style={styles.section}>
              <AppText variant="label" color="textSecondary">
                Başkentlik dönemleri
              </AppText>
              <View style={styles.gap}>
                {city.capitals.map((link, index) => (
                  <View
                    key={linkKey(link, index)}
                    style={[styles.periodCard, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}
                  >
                    <View style={styles.periodHead}>
                      <AppText variant="bodyStrong" style={styles.flex} numberOfLines={1}>
                        {link.state_name}
                      </AppText>
                      <View
                        style={[
                          styles.statusPill,
                          {
                            backgroundColor:
                              link.status === 'capital'
                                ? `${HISTORY_GOLD}22`
                                : link.status === 'seat'
                                  ? theme.colors.primarySoft
                                  : theme.colors.surfaceMuted,
                          },
                        ]}
                      >
                        <AppText
                          variant="caption"
                          style={{
                            color:
                              link.status === 'capital'
                                ? HISTORY_GOLD
                                : link.status === 'seat'
                                  ? theme.colors.primaryDeep
                                  : theme.colors.textSecondary,
                          }}
                        >
                          {CAPITAL_STATUS_LABEL[link.status]}
                        </AppText>
                      </View>
                    </View>
                    <AppText variant="caption" color="textSecondary">
                      {[yearRange(link.start_year, link.end_year), HISTORY_PERIOD_LABEL[link.period] ?? link.period]
                        .filter(Boolean)
                        .join(' · ')}
                    </AppText>
                    {link.rulers.length > 0 ? (
                      <AppText variant="caption" color="textTertiary">
                        Hükümdarlar: {link.rulers.join(', ')}
                      </AppText>
                    ) : null}
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {city.description ? (
            <View style={styles.section}>
              <AppText variant="label" color="textSecondary">
                Tarihçe
              </AppText>
              <AppText variant="body" color="textSecondary">
                {city.description}
              </AppText>
            </View>
          ) : null}

          {city.importance ? (
            <View style={styles.section}>
              <AppText variant="label" color="textSecondary">
                Tarihî önemi
              </AppText>
              <AppText variant="body" color="textSecondary">
                {city.importance}
              </AppText>
            </View>
          ) : null}

          {city.sources.length > 0 ? (
            <View style={styles.section}>
              <AppText variant="label" color="textSecondary">
                Kaynakça
              </AppText>
              <View style={styles.gap}>
                {city.sources.map((source) => (
                  <Pressable
                    key={source.label}
                    accessibilityRole="link"
                    accessibilityLabel={`${source.label} kaynağını aç`}
                    disabled={!source.url}
                    onPress={() => {
                      if (source.url) {
                        haptics.tap();
                        void openUrl(source.url);
                      }
                    }}
                    style={({ pressed }) => [
                      styles.sourceRow,
                      { borderColor: theme.colors.border, opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <Ionicons name="book-outline" size={14} color={theme.colors.textTertiary} />
                    <AppText variant="body" color="primaryDeep" style={styles.flex} numberOfLines={1}>
                      {source.label}
                    </AppText>
                    {source.url ? <Ionicons name="open-outline" size={13} color={theme.colors.textTertiary} /> : null}
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Button label="Haritada göster" onPress={showOnMap} />
            <Button label="Trabzone'da paylaş" variant="secondary" onPress={() => void share()} />
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <AppText variant="caption" color="textTertiary" style={styles.infoLabel}>
        {label}
      </AppText>
      <AppText variant="body" style={styles.flex} numberOfLines={3}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: 16, gap: 16, paddingTop: 8 },
  hero: {
    alignItems: 'center',
    gap: 8,
    borderRadius: 20,
    borderWidth: 1,
    paddingVertical: 24,
    paddingHorizontal: 16,
  },
  heroBadge: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  infoLabel: { width: 104 },
  flex: { flex: 1 },
  section: { gap: 8 },
  gap: { gap: 8 },
  periodCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 4,
  },
  periodHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  actions: { gap: 8, paddingTop: 6 },
  state: { alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 60 },
});
