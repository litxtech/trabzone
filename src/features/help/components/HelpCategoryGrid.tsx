import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { HELP_CATEGORIES } from '../constants';
import type { HelpCategory } from '../types';
import { HelpCategoryIcon } from './HelpBits';

/** Yardım İste akışının görsel kategori seçim ızgarası. */
export function HelpCategoryGrid({
  selected,
  onSelect,
}: {
  selected: HelpCategory | null;
  onSelect: (category: HelpCategory) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.grid}>
      {HELP_CATEGORIES.map((category) => {
        const active = selected === category.key;
        return (
          <Pressable
            key={category.key}
            accessibilityRole="button"
            accessibilityLabel={category.label}
            onPress={() => {
              haptics.tap();
              onSelect(category.key);
            }}
            style={({ pressed }) => [
              styles.tile,
              {
                backgroundColor: active ? theme.colors.primarySoft : theme.colors.surface,
                borderColor: active ? theme.colors.primary : theme.colors.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <HelpCategoryIcon category={category.key} size={42} />
            <AppText variant="label" align="center" numberOfLines={2}>
              {category.label}
            </AppText>
            <AppText variant="caption" color="textTertiary" align="center" numberOfLines={2}>
              {category.description}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    alignItems: 'center',
    gap: 7,
    borderRadius: 18,
    borderWidth: 1.5,
    paddingVertical: 16,
    paddingHorizontal: 10,
  },
});
