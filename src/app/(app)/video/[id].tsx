import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';

import { AppText, Avatar, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useToggleFollow } from '@/features/profile/hooks/use-follow';
import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import {
  useShareVideo,
  useToggleVideoLike,
  useToggleVideoSave,
  useVideo,
  useVideos,
} from '@/features/videos/hooks/use-videos';
import { VIDEO_CATEGORY_LABEL } from '@/features/videos/constants';
import { VideoCard } from '@/features/videos/components/VideoCard';
import { VideoCommentsSheet } from '@/features/videos/components/VideoCommentsSheet';
import { VideoLikersSheet } from '@/features/videos/components/VideoLikersSheet';
import { VideoPlayer } from '@/features/videos/components/VideoPlayer';
import { VideoStatsPanel } from '@/features/videos/components/VideoStatsPanel';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

function formatCount(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace('.0', '')}M`;
  }
  if (n >= 1_000) {
    return `${(n / 1_000).toFixed(1).replace('.0', '')}B`;
  }
  return `${n}`;
}

export default function VideoScreen() {
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const videoId = Array.isArray(params.id) ? params.id[0] : params.id;
  const { theme } = useTheme();
  const router = useRouter();
  const { openReport } = useReportSheet();

  const video = useVideo(videoId ?? null);
  const related = useVideos({
    sort: 'recommended',
    category: video.data?.category ?? null,
    limit: 6,
  });
  const toggleLike = useToggleVideoLike();
  const toggleSave = useToggleVideoSave();
  const shareVideo = useShareVideo();
  const toggleFollow = useToggleFollow();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [likersOpen, setLikersOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [railHidden, setRailHidden] = useState(false);

  const detail = video.data;
  const authorName =
    [detail?.profile?.first_name, detail?.profile?.last_name]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    detail?.profile?.username ||
    'Kullanıcı';

  const relatedItems = useMemo(
    () =>
      (related.data?.pages.flatMap((page) => page.items) ?? []).filter(
        (item) => item.id !== videoId,
      ),
    [related.data, videoId],
  );

  const action = (
    key: string,
    icon: React.ComponentProps<typeof Ionicons>['name'],
    label: string,
    active: boolean,
    onPress: () => void,
    onLongPress?: () => void,
  ) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      onLongPress={
        onLongPress
          ? () => {
              haptics.tap();
              onLongPress();
            }
          : undefined
      }
      delayLongPress={350}
      style={({ pressed }) => [
        styles.actionPill,
        {
          backgroundColor: active ? theme.colors.primarySoft : theme.colors.surfaceMuted,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <Ionicons
        name={icon}
        size={17}
        color={active ? theme.colors.primary : theme.colors.textSecondary}
      />
      <AppText variant="caption" color={active ? 'primary' : 'textSecondary'}>
        {label}
      </AppText>
    </Pressable>
  );

  return (
    <Screen>
      <ScreenHeader
        title="Uzun Video"
        onBack={() => router.back()}
        right={
          detail?.is_mine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Video istatistikleri"
              onPress={() => setStatsOpen(true)}
            >
              <Ionicons name="stats-chart-outline" size={20} color={theme.colors.primary} />
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Videoyu şikâyet et"
              onPress={() => {
                if (!detail) {
                  return;
                }
                openReport({
                  targetType: 'video',
                  targetId: detail.id,
                  targetUserId: detail.author_id,
                  targetLabel: detail.title,
                });
              }}
            >
              <Ionicons name="flag-outline" size={19} color={theme.colors.textTertiary} />
            </Pressable>
          )
        }
      />

      <ScrollView contentContainerStyle={styles.body}>
        {video.isLoading ? (
          <Skeleton style={styles.playerSkeleton} />
        ) : !detail ? (
          <View style={styles.missing}>
            <Ionicons name="film-outline" size={28} color={theme.colors.textTertiary} />
            <AppText variant="body" color="textSecondary" align="center">
              Video bulunamadı veya görüntüleme iznin yok.
            </AppText>
          </View>
        ) : (
          <>
            {/* Oynatıcının sağ kenarına YouTube tarzı aksiyon rayı. */}
            <View style={styles.playerWrap}>
              <VideoPlayer video={detail} source="direct" />
              {railHidden ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Düğmeleri göster"
                  onPress={() => {
                    haptics.tap();
                    setRailHidden(false);
                  }}
                  style={({ pressed }) => [
                    styles.railShowButton,
                    { opacity: pressed ? 0.75 : 1 },
                  ]}
                >
                  <View style={[styles.railCircle, { backgroundColor: 'rgba(8,12,24,0.6)' }]}>
                    <Ionicons name="eye-outline" size={19} color="#fff" />
                  </View>
                </Pressable>
              ) : (
              <View style={styles.actionRail} pointerEvents="box-none">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Düğmeleri gizle"
                  onPress={() => {
                    haptics.tap();
                    setRailHidden(true);
                  }}
                  style={styles.railButton}
                >
                  <View style={[styles.railCircle, { backgroundColor: 'rgba(8,12,24,0.6)' }]}>
                    <Ionicons name="eye-off-outline" size={18} color="#fff" />
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={detail.liked ? 'Beğenmekten vazgeç' : 'Beğen'}
                  onPress={() => {
                    haptics.tap();
                    void toggleLike.mutateAsync(detail.id);
                  }}
                  onLongPress={() => setLikersOpen(true)}
                  delayLongPress={350}
                  style={styles.railButton}
                >
                  <View style={[styles.railCircle, { backgroundColor: 'rgba(8,12,24,0.6)' }]}>
                    <Ionicons
                      name={detail.liked ? 'heart' : 'heart-outline'}
                      size={20}
                      color={detail.liked ? '#ff4d6d' : '#fff'}
                    />
                  </View>
                  <AppText variant="caption" style={styles.railCount}>
                    {formatCount(detail.like_count)}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Yorumlar"
                  onPress={() => {
                    haptics.tap();
                    setCommentsOpen(true);
                  }}
                  style={styles.railButton}
                >
                  <View style={[styles.railCircle, { backgroundColor: 'rgba(8,12,24,0.6)' }]}>
                    <Ionicons name="chatbubble-outline" size={19} color="#fff" />
                  </View>
                  <AppText variant="caption" style={styles.railCount}>
                    {formatCount(detail.comment_count)}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={detail.saved ? 'Kaydı kaldır' : 'Kaydet'}
                  onPress={() => {
                    haptics.tap();
                    void toggleSave.mutateAsync(detail.id);
                  }}
                  style={styles.railButton}
                >
                  <View style={[styles.railCircle, { backgroundColor: 'rgba(8,12,24,0.6)' }]}>
                    <Ionicons
                      name={detail.saved ? 'bookmark' : 'bookmark-outline'}
                      size={19}
                      color={detail.saved ? '#ffd166' : '#fff'}
                    />
                  </View>
                  <AppText variant="caption" style={styles.railCount}>
                    {formatCount(detail.save_count)}
                  </AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Paylaş"
                  onPress={() => {
                    haptics.tap();
                    void shareVideo.mutateAsync(detail.id).catch(() => undefined);
                    void Share.share({
                      message: `${detail.title}\nhttps://trabzoneapp.com/video/${detail.id}`,
                    }).catch(() => undefined);
                  }}
                  style={styles.railButton}
                >
                  <View style={[styles.railCircle, { backgroundColor: 'rgba(8,12,24,0.6)' }]}>
                    <Ionicons name="share-social-outline" size={19} color="#fff" />
                  </View>
                  <AppText variant="caption" style={styles.railCount}>
                    {formatCount(detail.share_count)}
                  </AppText>
                </Pressable>
              </View>
              )}
            </View>

            <View style={styles.info}>
              <AppText variant="title">{detail.title}</AppText>
              <AppText variant="caption" color="textSecondary">
                {formatCount(detail.view_count)} görüntülenme
                {VIDEO_CATEGORY_LABEL[detail.category]
                  ? ` · ${VIDEO_CATEGORY_LABEL[detail.category]}`
                  : ''}
              </AppText>

              <View style={styles.authorRow}>
                <Avatar
                  uri={mediaPublicUrl('avatar', detail.profile?.avatar_path)}
                  name={authorName}
                  size={38}
                />
                <View style={styles.authorText}>
                  <AppText variant="bodyStrong">{authorName}</AppText>
                  {detail.profile?.username ? (
                    <AppText variant="caption" color="textSecondary">
                      @{detail.profile.username}
                    </AppText>
                  ) : null}
                </View>
                {detail.is_mine ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Videoyu düzenle"
                    onPress={() => router.push('/video-manage' as never)}
                    style={({ pressed }) => [
                      styles.manageButton,
                      {
                        backgroundColor: theme.colors.surfaceMuted,
                        opacity: pressed ? 0.75 : 1,
                      },
                    ]}
                  >
                    <AppText variant="caption" color="textSecondary">
                      Yönet
                    </AppText>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={detail.following_author ? 'Bağlantıyı kaldır' : 'Bağlantı kur'}
                    onPress={() => {
                      haptics.tap();
                      toggleFollow.mutate({
                        userId: detail.author_id,
                        follow: !detail.following_author,
                      });
                    }}
                    style={({ pressed }) => [
                      styles.manageButton,
                      {
                        backgroundColor: detail.following_author
                          ? theme.colors.surfaceMuted
                          : theme.colors.primaryDeep,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}
                  >
                    <AppText
                      variant="caption"
                      style={
                        detail.following_author
                          ? { color: theme.colors.textSecondary }
                          : { color: theme.colors.onPrimary }
                      }
                    >
                      {detail.following_author ? 'Bağlantı kuruldu' : 'Bağlantı kur'}
                    </AppText>
                  </Pressable>
                )}
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.actions}
              >
                {action(
                  'like',
                  detail.liked ? 'heart' : 'heart-outline',
                  formatCount(detail.like_count),
                  detail.liked,
                  () => void toggleLike.mutateAsync(detail.id),
                  () => setLikersOpen(true),
                )}
                {action(
                  'comment',
                  'chatbubble-outline',
                  formatCount(detail.comment_count),
                  false,
                  () => setCommentsOpen(true),
                )}
                {action(
                  'save',
                  detail.saved ? 'bookmark' : 'bookmark-outline',
                  'Kaydet',
                  detail.saved,
                  () => void toggleSave.mutateAsync(detail.id),
                )}
                {action('share', 'share-social-outline', 'Paylaş', false, () => {
                  void shareVideo.mutateAsync(detail.id).catch(() => undefined);
                  void Share.share({
                    message: `${detail.title}\nhttps://trabzoneapp.com/video/${detail.id}`,
                  }).catch(() => undefined);
                })}
                {action('report', 'flag-outline', 'Şikâyet', false, () =>
                  openReport({
                    targetType: 'video',
                    targetId: detail.id,
                    targetUserId: detail.author_id,
                    targetLabel: detail.title,
                  }),
                )}
              </ScrollView>

              {detail.description ? (
                <AppText variant="body" color="textSecondary" style={styles.description}>
                  {detail.description}
                </AppText>
              ) : null}

              {detail.tags?.length ? (
                <View style={styles.tagRow}>
                  {detail.tags.map((tag) => (
                    <View
                      key={tag}
                      style={[
                        styles.tag,
                        {
                          backgroundColor: theme.colors.primarySoft,
                          borderRadius: 999,
                        },
                      ]}
                    >
                      <AppText variant="caption" color="primaryDeep">
                        #{tag}
                      </AppText>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>

            {relatedItems.length ? (
              <View style={styles.related}>
                <AppText variant="bodyStrong" style={styles.relatedTitle}>
                  İlgili videolar
                </AppText>
                {relatedItems.slice(0, 6).map((item) => (
                  <VideoCard key={item.id} video={item} />
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      <VideoCommentsSheet
        videoId={videoId ?? null}
        locked={detail?.comments_locked}
        visible={commentsOpen}
        onClose={() => setCommentsOpen(false)}
      />
      {detail ? (
        <VideoLikersSheet
          videoId={detail.id}
          visible={likersOpen}
          onClose={() => setLikersOpen(false)}
        />
      ) : null}
      <VideoStatsPanel
        videoId={detail?.is_mine ? detail.id : null}
        visible={statsOpen}
        onClose={() => setStatsOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: 40 },
  playerWrap: { position: 'relative' },
  actionRail: {
    position: 'absolute',
    right: 10,
    bottom: 56,
    alignItems: 'center',
    gap: 14,
  },
  railButton: { alignItems: 'center', gap: 3 },
  railCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  railCount: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 4,
  },
  railShowButton: {
    position: 'absolute',
    right: 10,
    bottom: 56,
  },
  playerSkeleton: { width: '100%', aspectRatio: 16 / 9 },
  missing: { alignItems: 'center', gap: 10, padding: 40 },
  info: { padding: 16, gap: 12 },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  authorText: { flex: 1, gap: 1 },
  manageButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 999,
  },
  description: { lineHeight: 20 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { paddingHorizontal: 10, paddingVertical: 5 },
  related: { padding: 16, gap: 12 },
  relatedTitle: { marginBottom: 2 },
});
