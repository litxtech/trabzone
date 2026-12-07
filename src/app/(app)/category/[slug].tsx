import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { PostCard } from '@/features/feed/components/PostCard';
import { useClearPostBodyExpansionsOnBlur } from '@/features/feed/post-body-expansion';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { useCategoryFeed, useCategoryPage } from '@/features/tags/hooks/use-tags';
import type { TagCategory } from '@/features/tags/types';
import { useTheme } from '@/theme/ThemeProvider';
import type { ThemeColors } from '@/theme';

const TONE_ICON: Record<TagCategory['tone'], keyof ThemeColors> = {
  primary: 'primary',
  accent: 'accent',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
  info: 'info',
};

/** Merkezi konu kategorisi keşif sayfası (/category/gundem gibi). */
export default function CategoryScreen() {
  const { theme } = useTheme();
  // PostCard gövde genişletmeleri blur'da kapanır (eskiden kart başına
  // `useIsFocused` effect'iydi; artık ekran tek abonesi).
  useClearPostBodyExpansionsOnBlur();
  const params = useLocalSearchParams<{ slug?: string }>();
  const slug = typeof params.slug === 'string' ? params.slug : '';

  const page = useCategoryPage(slug);
  const feed = useCategoryFeed(slug);
  const tagsOn = useFeature('module.tags');

  const category = page.data;
  const posts = useMemo(
    () => feed.data?.pages.flatMap((entry) => entry.items) ?? [],
    [feed.data],
  );

  if (!tagsOn) {
    return <FeatureDisabled title="Konu" />;
  }

  if (page.isLoading) {
    return (
      <Screen padded={false} edges={['left', 'right']}>
        <View style={styles.padded}>
          <ScreenHeader title="Konu" />
          <Skeleton style={{ height: 72, borderRadius: 12 }} />
        </View>
      </Screen>
    );
  }

  if (!category) {
    return (
      <Screen padded>
        <ScreenHeader title="Konu" />
        <AppText variant="body" color="textSecondary">
          Bu konu kategorisi bulunamadı.
        </AppText>
      </Screen>
    );
  }

  const tone = theme.colors[TONE_ICON[category.tone] ?? 'primary'];

  return (
    <Screen padded={false} edges={['left', 'right']}>
      <FlatList
        data={posts}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.cardWrap}>
            <PostCard post={item} />
            <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
          </View>
        )}
        ListHeaderComponent={
          <View style={styles.padded}>
            <ScreenHeader title={category.name} subtitle="Konu kategorisi" />
            <View style={styles.headRow}>
              <View style={[styles.badge, { backgroundColor: `${tone}1F` }]}>
                <Ionicons
                  name={(category.icon || 'pricetag-outline') as never}
                  size={26}
                  color={tone}
                />
              </View>
              <View style={styles.headText}>
                <AppText variant="h2" numberOfLines={2}>
                  {category.name}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {category.post_count} gönderi
                </AppText>
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={
          feed.isLoading ? (
            <ActivityIndicator
              size="small"
              color={theme.colors.primary}
              style={styles.loader}
            />
          ) : (
            <View style={styles.empty}>
              <Ionicons name="albums-outline" size={30} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary" align="center">
                Bu konuda henüz içerik yok.
              </AppText>
            </View>
          )
        }
        ListFooterComponent={
          feed.isFetchingNextPage ? (
            <ActivityIndicator
              size="small"
              color={theme.colors.primary}
              style={styles.loader}
            />
          ) : undefined
        }
        onEndReached={() => {
          if (feed.hasNextPage && !feed.isFetchingNextPage) {
            void feed.fetchNextPage();
          }
        }}
        onEndReachedThreshold={0.6}
        contentContainerStyle={styles.listContent}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  padded: { paddingHorizontal: 16 },
  listContent: { paddingBottom: 32 },
  cardWrap: { paddingHorizontal: 16 },
  divider: { height: StyleSheet.hairlineWidth, marginTop: 8 },
  headRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 10,
  },
  badge: {
    alignItems: 'center',
    borderRadius: 14,
    height: 52,
    justifyContent: 'center',
    width: 52,
  },
  headText: { flex: 1, minWidth: 0 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 48 },
  loader: { paddingVertical: 24 },
});
