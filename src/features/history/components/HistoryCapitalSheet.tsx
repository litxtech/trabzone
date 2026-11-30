import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { openUrl } from '@/features/in-app-browser';
import { siteBase } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { CAPITAL_STATUS_LABEL, HISTORY_GOLD, HISTORY_PERIOD_LABEL } from '../constants';
import type { HistoryCity } from '../types';
import { MapSheet } from '@/features/map/components/MapSheet';

function yearRange(start: number | null, end: number | null): string | null {
  if (start == null && end == null) {
    return null;
  }
  if (start != null && end != null) {
    return `${start}–${end}`;
  }
  return start != null ? `${start}–` : `–${end}`;
}

/**
 * Altın başkent simgesine dokununca açılan şehir bilgi kartı.
 * Tarihî doğruluk: her dönem/devlet bağı ayrı satırda, status sınıfı
 * (capital/seat/center) açıkça etiketlenir.
 */
export function HistoryCapitalSheet({
  visible,
  city,
  onClose,
  onShowOnMap,
}: {
  visible: boolean;
  city: HistoryCity | null;
  onClose: () => void;
  onShowOnMap: (city: HistoryCity) => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();

  const share = async () => {
    if (!city) {
      return;
    }
    haptics.tap();
    const states = city.capitals.map((link) => link.state_name).join(', ');
    const link = `${siteBase()}/atlas/${city.slug}`;
    await shareContent({
      title: `${city.name} · Türk Tarih Atlası`,
      message: `${city.name} — ${states || 'Tarihî Türk başkenti'}${city.country ? ` · ${city.country}` : ''}\n\nTrabzone Türk Tarih Atlası'nda keşfet:\n${link}`,
      url: link,
    });
  };

  const openAtlas = () => {
    if (!city) {
      return;
    }
    haptics.tap();
    onClose();
    router.push(`/atlas/${city.slug}` as never);
  };

  const showOnMap = () => {
    if (!city) {
      return;
    }
    haptics.tap();
    onShowOnMap(city);
    onClose();
  };

  if (!city) {
    return null;
  }

  const primaryStates = city.capitals.map((link) => link.state_name);

  return (
    <MapSheet
      visible={visible}
      onClose={onClose}
      title={city.name}
      subtitle={city.historical_name && city.historical_name !== city.name ? city.historical_name : undefined}
    >
      <View style={styles.hero}>
        <View style={[styles.heroBadge, { borderColor: HISTORY_GOLD, backgroundColor: `${HISTORY_GOLD}14` }]}>
          <Ionicons name="sparkles" size={18} color={HISTORY_GOLD} />
        </View>
        <View style={styles.heroText}>
          <AppText variant="label" color="textSecondary">
            Tarihî Türk başkentlerinden
          </AppText>
          {city.importance ? (
            <AppText variant="body" color="textSecondary" numberOfLines={3}>
              {city.importance}
            </AppText>
          ) : null}
        </View>
      </View>

      <View style={[styles.infoCard, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted }]}>
        <InfoRow label="Günümüzde" value={city.modern_name ?? city.name} />
        <InfoRow label="Ülke" value={city.country} />
        {primaryStates.length > 0 ? <InfoRow label="Tarihî devletler" value={primaryStates.join(', ')} /> : null}
      </View>

      {city.capitals.length > 0 ? (
        <View style={styles.section}>
          <AppText variant="label" color="textSecondary">
            Başkentlik dönemleri
          </AppText>
          <View style={styles.gap}>
            {city.capitals.map((link) => {
              const years = yearRange(link.start_year, link.end_year);
              const periodLabel = HISTORY_PERIOD_LABEL[link.period] ?? link.period;
              return (
                <View
                  key={`${link.state_id}:${link.start_year ?? 0}`}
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
                    {[years, periodLabel].filter(Boolean).join(' · ')}
                  </AppText>
                  {link.rulers.length > 0 ? (
                    <AppText variant="caption" color="textTertiary" numberOfLines={2}>
                      Hükümdarlar: {link.rulers.join(', ')}
                    </AppText>
                  ) : null}
                </View>
              );
            })}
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
                <Ionicons name="book-outline" size={13} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="primaryDeep" style={styles.flex} numberOfLines={1}>
                  {source.label}
                </AppText>
                {source.url ? <Ionicons name="open-outline" size={12} color={theme.colors.textTertiary} /> : null}
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Haritada göster"
          onPress={showOnMap}
          style={({ pressed }) => [
            styles.actionPrimary,
            { backgroundColor: HISTORY_GOLD, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Ionicons name="map-outline" size={15} color="#101A2E" />
          <AppText variant="label" style={{ color: '#101A2E' }}>
            Haritada göster
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tarihini keşfet"
          onPress={openAtlas}
          style={({ pressed }) => [
            styles.actionSecondary,
            { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Ionicons name="sparkles-outline" size={15} color={theme.colors.primaryDeep} />
          <AppText variant="label" color="primaryDeep">
            Tarihini keşfet
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Trabzone'da paylaş"
          onPress={() => void share()}
          style={({ pressed }) => [
            styles.actionSecondary,
            { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Ionicons name="share-social-outline" size={15} color={theme.colors.textSecondary} />
          <AppText variant="label" color="textSecondary">
            Paylaş
          </AppText>
        </Pressable>
      </View>
    </MapSheet>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <AppText variant="caption" color="textTertiary" style={styles.infoLabel}>
        {label}
      </AppText>
      <AppText variant="body" style={styles.flex} numberOfLines={2}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroBadge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroText: { flex: 1, gap: 3 },
  infoCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 6 },
  infoLabel: { width: 92 },
  flex: { flex: 1 },
  gap: { gap: 8 },
  section: { gap: 8 },
  periodCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 3,
  },
  periodHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  actions: { flexDirection: 'row', gap: 8, paddingTop: 4 },
  actionPrimary: {
    flex: 1.4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 11,
  },
  actionSecondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 11,
  },
});
