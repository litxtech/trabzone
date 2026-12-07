import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { AppText, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { PostCard } from '@/features/feed/components/PostCard';
import { useClearPostBodyExpansionsOnBlur } from '@/features/feed/post-body-expansion';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import {
  useTagFeed,
  useTagFollowPrefs,
  useTagPage,
  useToggleTagFollow,
} from '@/features/tags/hooks/use-tags';
import { tagSlug } from '@/features/tags/tag-text';
import type { TagFeedTab } from '@/features/tags/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const TABS: { key: TagFeedTab; label: string; icon: string }[] = [
  { key: 'popular', label: 'Popüler', icon: 'flame-outline' },
  { key: 'latest', label: 'En Yeni', icon: 'time-outline' },
  { key: 'photos', label: 'Fotoğraflar', icon: 'images-outline' },
  { key: 'videos', label: 'Videolar', icon: 'videocam-outline' },
];

export default function TagScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  useClearPostBodyExpansionsOnBlur();
  const params = useLocalSearchParams<{ slug?: string }>();
  const slug = tagSlug(typeof params.slug === 'string' ? params.slug : '') ?? '';

  const [tab, setTab] = useState<TagFeedTab>('popular');

  const page = useTagPage(slug);
  const feed = useTagFeed(slug, tab);
  const toggleFollow = useToggleTagFollow(slug);
  const prefs = useTagFollowPrefs(slug);
  const tagsOn = useFeature('module.tags');

  const tag = page.data;
  const posts = useMemo(
    () => feed.data?.pages.flatMap((entry) => entry.items) ?? [],
    [feed.data],
  );

  if (!tagsOn) {
    return <FeatureDisabled title="Etiket" />;
  }

  const header = (
    <View>
      <View style={styles.headRow}>
        <View
          style={[
            styles.badge,
            { backgroundColor: theme.colors.primarySoft },
          ]}
        >
          <AppText variant="h1" color="primary">
            #
          </AppText>
        </View>
        <View style={styles.headText}>
          <AppText variant="h2" numberOfLines={1}>
            {tag?.display ?? slug}
          </AppText>
          <AppText variant="caption" color="textTertiary">
            {tag ? `${tag.post_count} gönderi · ${tag.follower_count} bağlantı` : ' '}
          </AppText>
        </View>
        {tag ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tag.is_following ? 'Etiketi takipten çık' : 'Etiketi takip et'}
            disabled={toggleFollow.isPending}
            onPress={() => {
              haptics.tap();
              toggleFollow.mutate({ tagId: tag.id, follow: !tag.is_following });
            }}
            style={({ pressed }) => [
              styles.followButton,
              {
                backgroundColor: tag.is_following
                  ? theme.colors.surfaceMuted
                  : theme.colors.primary,
                opacity: pressed || toggleFollow.isPending ? 0.7 : 1,
              },
            ]}
          >
            <AppText
              variant="label"
              color={tag.is_following ? 'text' : 'onPrimary'}
            >
              {tag.is_following ? 'Takip ediliyor' : 'Takip et'}
            </AppText>
          </Pressable>
        ) : null}
      </View>

      {tag?.is_following ? (
        <View style={styles.prefsRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tag.notify ? 'Bildirimleri kapat' : 'Bildirimleri aç'}
            onPress={() => {
              haptics.tap();
              prefs.mutate({ tagId: tag.id, notify: !tag.notify });
            }}
            style={({ pressed }) => [
              styles.prefChip,
              {
                backgroundColor: tag.notify
                  ? theme.colors.primarySoft
                  : theme.colors.surfaceMuted,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons
              name={tag.notify ? 'notifications' : 'notifications-outline'}
              size={13}
              color={tag.notify ? theme.colors.primary : theme.colors.textSecondary}
            />
            <AppText
              variant="caption"
              color={tag.notify ? 'primaryDeep' : 'textSecondary'}
            >
              {tag.notify ? 'Bildirim açık' : 'Bildirim kapalı'}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tag.muted ? 'Sessizi kaldır' : 'Sessize al'}
            onPress={() => {
              haptics.tap();
              prefs.mutate({ tagId: tag.id, muted: !tag.muted });
            }}
            style={({ pressed }) => [
              styles.prefChip,
              {
                backgroundColor: tag.muted
                  ? theme.colors.warningSoft
                  : theme.colors.surfaceMuted,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons
              name={tag.muted ? 'volume-mute' : 'volume-mute-outline'}
              size={13}
              color={tag.muted ? theme.colors.warning : theme.colors.textSecondary}
            />
            <AppText
              variant="caption"
              color={tag.muted ? 'warning' : 'textSecondary'}
            >
              {tag.muted ? 'Sessizde' : 'Sessize al'}
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {tag && tag.related.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.relatedScroll}
        >
          <View style={styles.relatedRow}>
            {tag.related.map((rel) => (
              <Pressable
                key={rel.slug}
                accessibilityRole="button"
                accessibilityLabel={`#${rel.display} etiketine git`}
                onPress={() => {
                  haptics.tap();
                  router.push(`/tag/${rel.slug}` as never);
                }}
                style={({ pressed }) => [
                  styles.relatedChip,
                  {
                    backgroundColor: theme.colors.surfaceMuted,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <AppText variant="caption" color="primary">
                  #{rel.display}
                </AppText>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      ) : null}

      <View
        style={[
          styles.tabRow,
          { borderBottomColor: theme.colors.divider },
        ]}
      >
        {TABS.map((item) => {
          const active = tab === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              accessibilityLabel={`${item.label} sekmesi`}
              onPress={() => {
                haptics.tap();
                setTab(item.key);
              }}
              style={({ pressed }) => [
                styles.tab,
                {
                  borderBottomColor: active ? theme.colors.primary : 'transparent',
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons
                name={item.icon as React.ComponentProps<typeof Ionicons>['name']}
                size={14}
                color={active ? theme.colors.primary : theme.colors.textTertiary}
              />
              <AppText
                variant="label"
                color={active ? 'primary' : 'textTertiary'}
              >
                {item.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  if (!slug) {
    return (
      <Screen padded>
        <ScreenHeader title="Etiket" onBack={() => router.back()} />
        <AppText variant="body" color="textSecondary">
          Geçersiz etiket.
        </AppText>
      </Screen>
    );
  }

  if (page.isLoading) {
    return (
      <Screen padded={false} edges={['left', 'right']}>
        <View style={styles.padded}>
          <ScreenHeader title={`#${slug}`} onBack={() => router.back()} />
          <Skeleton style={{ height: 72, borderRadius: 12 }} />
          <Skeleton style={{ height: 220, borderRadius: 12, marginTop: 12 }} />
        </View>
      </Screen>
    );
  }

  if (!tag) {
    return (
      <Screen padded>
        <ScreenHeader title={`#${slug}`} onBack={() => router.back()} />
        <AppText variant="body" color="textSecondary">
          Bu etiket bulunamadı veya henüz içerikle ilişkilendirilmedi.
        </AppText>
      </Screen>
    );
  }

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
            <ScreenHeader
              title={`#${tag.display}`}
              subtitle="Etiket"
              onBack={() => router.back()}
            />
            {header}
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
              <Ionicons
                name="pricetag-outline"
                size={30}
                color={theme.colors.textTertiary}
              />
              <AppText variant="body" color="textSecondary" align="center">
                Bu sekmede henüz içerik yok.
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
  followButton: {
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  prefsRow: { flexDirection: 'row', gap: 8, paddingBottom: 8 },
  prefChip: {
    alignItems: 'center',
    borderRadius: 16,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  relatedScroll: { paddingVertical: 4 },
  relatedRow: { flexDirection: 'row', gap: 8 },
  relatedChip: {
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tabRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginTop: 8,
  },
  tab: {
    alignItems: 'center',
    borderBottomWidth: 2,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    paddingVertical: 10,
  },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 48 },
  loader: { paddingVertical: 24 },
});
