import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useTagCategories } from '../hooks/use-tags';
import type { TagCategory } from '../types';

const MAX_TOPICS = 3;

const TONE_COLOR: Record<TagCategory['tone'], keyof ReturnType<typeof useTheme>['theme']['colors']> = {
  primary: 'primary',
  accent: 'accent',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  info: 'info',
};

type Props = {
  selected: string[];
  onChange: (ids: string[]) => void;
};

/**
 * İçerik oluşturma ekranında konu kategorisi seçimi. En fazla MAX_TOPICS
 * kategori seçilebilir; sınır sunucuda da uygulanır.
 */
export function TopicPicker({ selected, onChange }: Props) {
  const { theme } = useTheme();
  const categories = useTagCategories();

  const items = categories.data ?? [];
  if (items.length === 0) {
    return null;
  }

  const toggle = (id: string) => {
    haptics.tap();
    if (selected.includes(id)) {
      onChange(selected.filter((item) => item !== id));
      return;
    }
    if (selected.length >= MAX_TOPICS) {
      return;
    }
    onChange([...selected, id]);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <Ionicons name="pricetags-outline" size={15} color={theme.colors.textSecondary} />
        <AppText variant="caption" color="textSecondary">
          Konu ekle (en fazla {MAX_TOPICS})
        </AppText>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={styles.chips}
      >
        {items.map((item) => {
          const active = selected.includes(item.id);
          const disabled = !active && selected.length >= MAX_TOPICS;
          const tone = theme.colors[TONE_COLOR[item.tone] ?? 'primary'];
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`${item.name} konusu`}
              accessibilityState={{ selected: active, disabled }}
              disabled={disabled}
              onPress={() => toggle(item.id)}
              style={({ pressed }) => [
                styles.chip,
                {
                  backgroundColor: active ? tone : theme.colors.surfaceMuted,
                  borderColor: active ? tone : theme.colors.border,
                  opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
                },
              ]}
            >
              {item.icon ? (
                <Ionicons
                  name={item.icon as never}
                  size={13}
                  color={active ? theme.colors.onPrimary : theme.colors.textSecondary}
                />
              ) : null}
              <AppText
                variant="caption"
                color={active ? 'onPrimary' : 'textSecondary'}
              >
                {item.name}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  header: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  chips: { gap: 8, paddingRight: 8 },
  chip: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
});
