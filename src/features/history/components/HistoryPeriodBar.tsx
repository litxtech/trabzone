import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { HISTORY_GOLD, HISTORY_PERIODS } from '../constants';

/**
 * Harita üzerinde tarih filtresi: "Tümü" + dönem çipleri.
 * Seçim `period` state'ine yazılır; null = tüm dönemler.
 */
export function HistoryPeriodBar({
  period,
  onChange,
}: {
  period: string | null;
  onChange: (period: string | null) => void;
}) {
  const { theme } = useTheme();

  const chip = (key: string | null, label: string) => {
    const active = period === key;
    return (
      <Pressable
        key={key ?? 'all'}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={`${label} dönemini göster`}
        onPress={() => {
          if (!active) {
            haptics.selection();
            onChange(key);
          }
        }}
        style={({ pressed }) => [
          styles.chip,
          {
            backgroundColor: active ? HISTORY_GOLD : theme.colors.surface,
            borderColor: active ? HISTORY_GOLD : theme.colors.border,
            opacity: pressed ? 0.85 : 1,
          },
        ]}
      >
        <AppText
          variant="caption"
          numberOfLines={1}
          style={{ color: active ? '#101A2E' : theme.colors.textSecondary }}
        >
          {label}
        </AppText>
      </Pressable>
    );
  };

  return (
    <View style={[styles.wrap, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        keyboardShouldPersistTaps="handled"
      >
        {chip(null, 'Tümü')}
        {HISTORY_PERIODS.map((item) => chip(item.key, item.label))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 8 },
  chip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
});
