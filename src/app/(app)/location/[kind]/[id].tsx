import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { PostCard } from '@/features/feed/components/PostCard';
import { useClearPostBodyExpansionsOnBlur } from '@/features/feed/post-body-expansion';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { reelUrl, type Reel } from '@/features/reels/services/reels-service';
import type { FeedPost } from '@/features/feed/services/feed-service';
import {
  useLocationFeed,
  useLocationPage,
  useToggleLocationFollow,
} from '@/features/tags/hooks/use-tags';
import type { LocationKind } from '@/features/tags/types';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const KIND_LABEL: Record<LocationKind, string> = {
  city: 'Şehir',
  district: 'İlçe',
  neighborhood: 'Mahalle',
  place: 'Mekân',
};

export default function LocationScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  useClearPostBodyExpansionsOnBlur();
  const params = useLocalSearchParams<{ kind?: string; id?: string }>();
  const kind = (params.kind ?? '') as LocationKind;
  const id = typeof params.id === 'string' ? params.id : '';
  const valid = ['city', 'district', 'neighborhood', 'place'].includes(kind) && id.length > 0;

  const page = useLocationPage(kind, id);
  const feed = useLocationFeed(kind, id);
  const toggleFollow = useToggleLocationFollow(kind, id);

  const location = page.data;
  // Konum akışı karışık: post + reels öğeleri `content_type` ile ayrışır.
  const items = useMemo(
    () => feed.data?.pages.flatMap((entry) => entry.items) ?? [],
    [feed.data],
  );
  const tagsOn = useFeature('module.tags');

  if (!tagsOn) {
    return <FeatureDisabled title="Konum" />;
  }

  if (!valid) {
    return (
      <Screen padded>
        <ScreenHeader title="Konum" onBack={() => router.back()} />
        <AppText variant="body" color="textSecondary">
          Geçersiz konum.
        </AppText>
      </Screen>
    );
  }

  if (page.isLoading) {
    return (
      <Screen padded={false} edges={['left', 'right']}>
        <View style={styles.padded}>
          <ScreenHeader title={KIND_LABEL[kind]} onBack={() => router.back()} />
          <Skeleton style={{ height: 72, borderRadius: 12 }} />
        </View>
      </Screen>
    );
  }

  if (!location) {
    return (
      <Screen padded>
        <ScreenHeader title={KIND_LABEL[kind]} onBack={() => router.back()} />
        <AppText variant="body" color="textSecondary">
          Bu konum bulunamadı.
        </AppText>
      </Screen>
    );
  }

  return (
    <Screen padded={false} edges={['left', 'right']}>
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <View style={styles.cardWrap}>
            {(item as { content_type?: string }).content_type === 'reel' ? (
              <ReelTile reel={item as Reel} />
            ) : (
              <PostCard post={item as FeedPost} />
            )}
            <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
          </View>
        )}
        ListHeaderComponent={
          <View style={styles.padded}>
            <ScreenHeader
              title={location.name}
              subtitle={KIND_LABEL[kind]}
              onBack={() => router.back()}
            />
            <View style={styles.headRow}>
              <View style={[styles.badge, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="location" size={24} color={theme.colors.primary} />
              </View>
              <View style={styles.headText}>
                <AppText variant="h2" numberOfLines={2}>
                  {location.name}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {location.post_count} içerik
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  location.is_following ? 'Konumu takipten çık' : 'Konumu takip et'
                }
                disabled={toggleFollow.isPending}
                onPress={() => {
                  haptics.tap();
                  toggleFollow.mutate({ follow: !location.is_following });
                }}
                style={({ pressed }) => [
                  styles.followButton,
                  {
                    backgroundColor: location.is_following
                      ? theme.colors.surfaceMuted
                      : theme.colors.primary,
                    opacity: pressed || toggleFollow.isPending ? 0.7 : 1,
                  },
                ]}
              >
                <AppText variant="label" color={location.is_following ? 'text' : 'onPrimary'}>
                  {location.is_following ? 'Takip ediliyor' : 'Takip et'}
                </AppText>
              </Pressable>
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
              <Ionicons name="map-outline" size={30} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary" align="center">
                Bu konumda henüz içerik yok.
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

/** Konum akışındaki reels satırı: kapak + oynat rozeti; dokununca /reel/[id]. */
function ReelTile({ reel }: { reel: Reel }) {
  const { theme } = useTheme();
  const router = useRouter();
  const cover = reelUrl(reel.cover_path, reel.storage_bucket ?? 'reels');
  const name =
    [reel.author_first_name, reel.author_last_name].filter(Boolean).join(' ') ||
    reel.author_username;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} reels videosunu aç`}
      onPress={() => {
        haptics.tap();
        router.push(`/reel/${reel.id}` as never);
      }}
      style={({ pressed }) => [
        styles.reelTile,
        {
          backgroundColor: theme.colors.surfaceMuted,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.reelThumbWrap}>
        {cover ? (
          <AppImage source={{ uri: cover }} style={styles.reelThumb} recycleKey={reel.id} />
        ) : (
          <View style={[styles.reelThumb, { backgroundColor: theme.colors.border }]} />
        )}
        <View style={styles.reelPlay}>
          <Ionicons name="play" size={14} color="#FFFFFF" />
        </View>
      </View>
      <View style={styles.reelBody}>
        <AppText variant="label" numberOfLines={1}>
          {name}
        </AppText>
        {reel.caption ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={2}>
            {reel.caption}
          </AppText>
        ) : null}
        <View style={styles.reelMeta}>
          <Ionicons name="videocam-outline" size={12} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary">
            Reels
          </AppText>
          <Ionicons name="heart-outline" size={12} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary">
            {reel.like_count}
          </AppText>
          <Ionicons name="chatbubble-outline" size={12} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textTertiary">
            {reel.comment_count}
          </AppText>
        </View>
      </View>
    </Pressable>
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
  followButton: { borderRadius: 20, paddingHorizontal: 16, paddingVertical: 9 },
  empty: { alignItems: 'center', gap: 10, paddingVertical: 48 },
  loader: { paddingVertical: 24 },
  reelTile: {
    flexDirection: 'row',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
  },
  reelThumbWrap: { width: 68, height: 90, borderRadius: 10, overflow: 'hidden' },
  reelThumb: { width: '100%', height: '100%' },
  reelPlay: {
    position: 'absolute',
    bottom: 5,
    right: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(11,18,32,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reelBody: { flex: 1, minWidth: 0, gap: 4, justifyContent: 'center' },
  reelMeta: { flexDirection: 'row', alignItems: 'center', gap: 5 },
});
