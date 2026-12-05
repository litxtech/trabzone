import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import {
  useFollowedTags,
  useTagCategories,
  useTagFollowPrefs,
  useTrendingTags,
  useToggleTagFollow,
} from '@/features/tags/hooks/use-tags';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

type Window = 'day' | 'week';

/** Takip edilen etiketler + yükselen etiketler keşif ekranı. */
export default function TagsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const [window, setWindow] = useState<Window>('day');

  const followed = useFollowedTags();
  const categories = useTagCategories();
  const trending = useTrendingTags(window);
  const toggleFollow = useToggleTagFollow('');
  const prefs = useTagFollowPrefs('');
  const tagsOn = useFeature('module.tags');

  const openTag = (slug: string) => {
    haptics.tap();
    router.push(`/tag/${slug}` as never);
  };

  if (!tagsOn) {
    return <FeatureDisabled title="Etiketler" />;
  }

  return (
    <Screen padded={false} edges={['left', 'right']}>
      <View style={styles.padded}>
        <ScreenHeader title="Etiketler" subtitle="Takip ve keşif" onBack={() => router.back()} />
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        {(categories.data ?? []).length > 0 ? (
          <>
            <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
              Konular
            </AppText>
            <View style={styles.catGrid}>
              {(categories.data ?? []).map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name} konusunu aç`}
                  onPress={() => {
                    haptics.tap();
                    router.push(`/category/${item.slug}` as never);
                  }}
                  style={({ pressed }) => [
                    styles.catChip,
                    {
                      backgroundColor: theme.colors.surfaceMuted,
                      borderColor: theme.colors.border,
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={(item.icon || 'pricetag-outline') as never}
                    size={13}
                    color={theme.colors.primaryDeep}
                  />
                  <AppText variant="caption" numberOfLines={1}>
                    {item.name}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </>
        ) : null}

        <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
          Takip ettiklerim
        </AppText>
        {followed.isLoading ? (
          <Skeleton style={{ height: 48, borderRadius: 12 }} />
        ) : (followed.data ?? []).length === 0 ? (
          <AppText variant="caption" color="textTertiary" style={styles.hint}>
            Henüz etiket takip etmiyorsun. Bir etiket sayfasından &quot;Takip et&quot;e dokun.
          </AppText>
        ) : (
          (followed.data ?? []).map((tag) => (
            <View
              key={tag.id}
              style={[styles.row, { borderBottomColor: theme.colors.divider }]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`#${tag.display} etiketini aç`}
                onPress={() => openTag(tag.slug)}
                style={styles.rowMain}
              >
                <View
                  style={[styles.hashBadge, { backgroundColor: theme.colors.primarySoft }]}
                >
                  <AppText variant="label" color="primary">
                    #
                  </AppText>
                </View>
                <View style={styles.rowText}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    #{tag.display}
                  </AppText>
                  <AppText variant="caption" color="textTertiary">
                    {tag.usage_count} içerik
                  </AppText>
                </View>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  tag.notify ? 'Bildirimleri kapat' : 'Bildirimleri aç'
                }
                onPress={() => {
                  haptics.tap();
                  prefs.mutate({ tagId: tag.id, notify: !tag.notify });
                }}
                hitSlop={8}
                style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons
                  name={tag.notify ? 'notifications' : 'notifications-outline'}
                  size={18}
                  color={tag.notify ? theme.colors.primary : theme.colors.textTertiary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Takibi bırak"
                onPress={() => {
                  haptics.tap();
                  toggleFollow.mutate({ tagId: tag.id, follow: false });
                }}
                hitSlop={8}
                style={({ pressed }) => [styles.iconBtn, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="close" size={18} color={theme.colors.textTertiary} />
              </Pressable>
            </View>
          ))
        )}

        <View style={styles.trendHeader}>
          <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
            Yükselen etiketler
          </AppText>
          <View style={[styles.windowRow, { backgroundColor: theme.colors.surfaceMuted }]}>
            {(
              [
                { key: 'day', label: 'Bugün' },
                { key: 'week', label: 'Bu hafta' },
              ] as const
            ).map((item) => {
              const active = window === item.key;
              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  onPress={() => {
                    haptics.tap();
                    setWindow(item.key);
                  }}
                  style={[
                    styles.windowChip,
                    { backgroundColor: active ? theme.colors.surface : 'transparent' },
                  ]}
                >
                  <AppText variant="caption" color={active ? 'text' : 'textTertiary'}>
                    {item.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        {trending.isLoading ? (
          <Skeleton style={{ height: 120, borderRadius: 12 }} />
        ) : (trending.data ?? []).length === 0 ? (
          <AppText variant="caption" color="textTertiary" style={styles.hint}>
            Henüz yükselen etiket yok.
          </AppText>
        ) : (
          (trending.data ?? []).map((tag, index) => (
            <Pressable
              key={tag.id}
              accessibilityRole="button"
              accessibilityLabel={`#${tag.display} etiketini aç`}
              onPress={() => openTag(tag.slug)}
              style={({ pressed }) => [
                styles.row,
                { borderBottomColor: theme.colors.divider, opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <AppText variant="h3" color="textTertiary" style={styles.rank}>
                {index + 1}
              </AppText>
              <View style={styles.rowText}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  #{tag.display}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {tag.post_count} gönderi · {tag.author_count} kişi
                </AppText>
              </View>
              <Ionicons
                name="trending-up"
                size={16}
                color={theme.colors.success}
              />
            </Pressable>
          ))
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  padded: { paddingHorizontal: 16 },
  content: { paddingBottom: 40, paddingHorizontal: 16 },
  sectionTitle: { paddingBottom: 8, paddingTop: 14 },
  catGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catChip: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  hint: { paddingVertical: 12 },
  row: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 11,
  },
  rowMain: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 12, minWidth: 0 },
  hashBadge: {
    alignItems: 'center',
    borderRadius: 10,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  rowText: { flex: 1, minWidth: 0 },
  iconBtn: { padding: 6 },
  trendHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  windowRow: { borderRadius: 10, flexDirection: 'row', padding: 2 },
  windowChip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  rank: { minWidth: 22, textAlign: 'center' },
});
