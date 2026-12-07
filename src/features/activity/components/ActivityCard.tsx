import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@/utils/router';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { Alert, Pressable, Share, StyleSheet, View } from 'react-native';

import { ActionSheet, AppImage, AppText, Avatar, Button } from '@/components/ui';
import { CommentsSheet } from '@/features/feed/components/CommentsSheet';
import { prefetchComments } from '@/features/comments/prefetch';
import { PostLikersSheet } from '@/features/feed/components/PostLikersSheet';
import { deletePost, togglePostLike } from '@/features/feed/services/feed-service';
import { publicMediaUrl } from '@/features/media/media-service';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { startDirectConversation } from '@/features/messaging/services/messaging-service';
import { blockUser } from '@/features/profile/services/social-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import {
  useCancelJoin,
  useEndActivity,
  useJoinActivity,
  useVenuePeople,
} from '../hooks/use-activities';
import { activityPlaceRegion, type ActivityEntry } from '../types';

// Tam ekran görüntüleyici yalnızca medyaya dokunulduğunda yüklenir.
function preloadMediaViewer() {
  void import('@/features/feed/components/MediaViewer').catch(() => {});
}

function remainingLabel(expiresAt: string): string {
  const left = new Date(expiresAt).getTime() - Date.now();
  if (left <= 0) {
    return 'Süresi doldu';
  }
  const minutes = Math.floor(left / 60000);
  if (minutes < 60) {
    return `${minutes} dk`;
  }
  return `${Math.floor(minutes / 60)} sa`;
}

function authorName(post: ActivityEntry['post']): string {
  const full = [post.author_first_name, post.author_last_name].filter(Boolean).join(' ').trim();
  return full || post.author_username;
}

export function ActivityCard({
  entry,
  onOpenRequests,
  fullWidth,
}: {
  entry: ActivityEntry;
  onOpenRequests: (entry: ActivityEntry) => void;
  /** Akış/mekân sayfasında tam genişlik; rayda kompakt kalır. */
  fullWidth?: boolean;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { post, activity } = entry;
  const placeRegion = activityPlaceRegion(activity);

  const [commentsOpen, setCommentsOpen] = useState(false);
  const [likersOpen, setLikersOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  // lazy() reddedilen import'u önbelleğe alır; elle import hata durumunda yeniden dener.
  const [ViewerCmp, setViewerCmp] = useState<ComponentType<Record<string, unknown>> | null>(null);
  const [liked, setLiked] = useState(post.liked);
  const [likeCount, setLikeCount] = useState(post.like_count);
  const [messageBusy, setMessageBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [hidden, setHidden] = useState(false);

  const media = useMemo(
    () =>
      (post.media ?? [])
        .map((item) => ({
          id: item.id,
          uri: publicMediaUrl('posts', item.storage_path) ?? '',
          thumbnailUri: publicMediaUrl('posts', item.thumbnail_path),
          media_type: item.media_type,
          duration_ms: item.duration_ms,
        }))
        .filter((item) => item.uri),
    [post.media],
  );

  const openViewer = (index: number) => {
    haptics.tap();
    setViewerIndex(index);
    setViewerOpen(true);
    if (!ViewerCmp) {
      void import('@/features/feed/components/MediaViewer')
        .then((module) => setViewerCmp(() => module.MediaViewer as ComponentType<Record<string, unknown>>))
        .catch(() => {
          setViewerOpen(false);
          Alert.alert('Yüklenemedi', 'Bağlantı kurulamadı. Tekrar dene.');
        });
    }
  };

  const join = useJoinActivity();
  const cancelJoin = useCancelJoin();
  const endActivity = useEndActivity();
  const { openReport } = useReportSheet();

  // Mekândaki canlı kalabalık — kart başına dakikalık RPC yerine mount'ta
  // tek okuma; katıl/bitir mutasyonları listeyi zaten invalidasyonla tazeler.
  const venuePeople = useVenuePeople(activity.place_id ?? null, true, false);
  const livePeople = venuePeople.data?.people ?? [];
  const liveCount = venuePeople.data?.active_now ?? activity.place_active_now ?? 0;

  const pulse = useSharedValue(1);
  const screenActive = useScreenActive();
  useEffect(() => {
    if (!screenActive) {
      pulse.value = 1;
      return;
    }
    pulse.value = withRepeat(withTiming(1.5, { duration: 850 }), -1, true);
  }, [pulse, screenActive]);
  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
    opacity: 1.5 - pulse.value * 0.5,
  }));

  const isMine = post.is_mine;
  const joinStatus = activity.viewer_join_status ?? null;
  const pendingCount = activity.pending_requests ?? 0;

  const name = authorName(post);
  const avatarUrl = mediaPublicUrl('avatar', post.author_avatar_path);

  const toggleLike = async () => {
    haptics.tap();
    const next = !liked;
    setLiked(next);
    setLikeCount((count) => count + (next ? 1 : -1));
    const result = await togglePostLike(post.id);
    if (result.ok) {
      setLiked(result.data.liked);
      setLikeCount(result.data.like_count);
    }
  };

  const openChat = async () => {
    if (messageBusy) {
      return;
    }
    setMessageBusy(true);
    try {
      const result = await startDirectConversation(post.author_id);
      if (result.ok) {
        router.push(`/chat/${result.data.id}` as never);
      }
    } finally {
      setMessageBusy(false);
    }
  };

  const iconButton = (
    icon: keyof typeof Ionicons.glyphMap,
    active: boolean,
    onPress: () => void,
    label?: string,
    count?: number,
    onLongPress?: () => void,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? icon}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.iconPill,
        {
          backgroundColor: active ? theme.colors.primarySoft : theme.colors.surfaceMuted,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <Ionicons
        name={icon}
        size={14}
        color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
      />
      {count && count > 0 ? (
        <AppText variant="caption" color={active ? 'primaryDeep' : 'textTertiary'}>
          {count}
        </AppText>
      ) : null}
    </Pressable>
  );

  if (hidden) {
    return null;
  }

  const openDetail = () => {
    haptics.tap();
    router.push(`/post/${post.id}` as never);
  };

  const openVenue = () => {
    if (activity.place_id) {
      haptics.tap();
      router.push(`/places/${activity.place_id}` as never);
    }
  };

  const openVenuePeople = () => {
    if (activity.place_id) {
      haptics.tap();
      router.push(`/places/${activity.place_id}?tab=people` as never);
    }
  };

  const openPerson = (person: { username: string | null; user_id: string }) => {
    if (!person.username) return;
    haptics.tap();
    router.push(`/profile/${person.username}` as never);
  };

  const openProfile = () => {
    if (post.author_username) {
      haptics.tap();
      router.push(`/profile/${post.author_username}` as never);
    }
  };

  const confirmDelete = () => {
    Alert.alert('Gönderiyi sil', 'Bu check-in paylaşımı kalıcı olarak silinsin mi?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () => {
          void deletePost(post.id).then((res) => {
            if (res.ok) {
              setHidden(true);
            }
          });
        },
      },
    ]);
  };

  const confirmBlock = () => {
    Alert.alert(
      'Kullanıcıyı engelle',
      `@${post.author_username} kişisini engellediğinde paylaşımları sana görünmez.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Engelle',
          style: 'destructive',
          onPress: () => {
            void blockUser(post.author_id).then((res) => {
              if (res.ok) {
                setHidden(true);
              }
            });
          },
        },
      ],
    );
  };

  const menuItems = [
    { key: 'detail', label: 'Detayı aç', icon: 'open-outline' as const },
    ...(activity.place_id
      ? [{ key: 'venue', label: 'Mekânı görüntüle', icon: 'location-outline' as const }]
      : []),
    ...(isMine
      ? [
          {
            key: 'requests',
            label: pendingCount > 0 ? `Katılım istekleri (${pendingCount})` : 'Katılım istekleri',
            icon: 'people-outline' as const,
          },
          { key: 'end', label: 'Aktiviteyi sonlandır', icon: 'stop-circle-outline' as const },
        ]
      : [
          { key: 'profile', label: 'Profili görüntüle', icon: 'person-outline' as const },
          { key: 'message', label: 'Mesaj gönder', icon: 'chatbubble-outline' as const },
        ]),
    { key: 'share', label: 'Bağlantıyı paylaş', icon: 'share-social-outline' as const },
    ...(isMine
      ? [
          {
            key: 'delete',
            label: 'Gönderiyi sil',
            icon: 'trash-outline' as const,
            destructive: true,
          },
        ]
      : [
          {
            key: 'report',
            label: 'Paylaşımı şikâyet et',
            icon: 'flag-outline' as const,
          },
          {
            key: 'block',
            label: 'Kullanıcıyı engelle',
            icon: 'ban-outline' as const,
            destructive: true,
          },
        ]),
  ];

  const handleMenu = (key: string) => {
    setMenuOpen(false);
    switch (key) {
      case 'detail':
        router.push(`/post/${post.id}` as never);
        break;
      case 'venue':
        openVenue();
        break;
      case 'requests':
        onOpenRequests(entry);
        break;
      case 'end':
        void endActivity.mutateAsync(post.id);
        break;
      case 'profile':
        openProfile();
        break;
      case 'message':
        void openChat();
        break;
      case 'share':
        void Share.share({ message: `https://trabzoneapp.com/post/${post.id}` });
        break;
      case 'delete':
        confirmDelete();
        break;
      case 'report':
        openReport({
          targetType: 'post',
          targetId: post.id,
          targetUserId: post.author_id,
          targetLabel: post.body?.slice(0, 60) || 'Aktivite',
        });
        break;
      case 'block':
        confirmBlock();
        break;
    }
  };

  return (
    <View
      style={[
        styles.card,
        fullWidth ? styles.cardFull : null,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          borderRadius: theme.radius.lg,
        },
      ]}
    >
      <View style={styles.head}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name} profilini aç`}
          onPress={openProfile}
          style={styles.headPerson}
        >
          <Avatar uri={avatarUrl} name={name} size={36} recycleKey={post.author_id} />
          <View style={styles.headText}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {name}
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              @{post.author_username}
              {activity.place_name ? ` · şu anda ${activity.place_name}'de` : ''}
              {' · '}
              {formatRelativeTr(post.created_at)}
            </AppText>
          </View>
        </Pressable>
        {activity.duration_minutes == null ? (
          <View style={[styles.timePill, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="infinite-outline" size={11} color={theme.colors.primary} />
            <AppText variant="caption" color="primary">
              Süresiz
            </AppText>
          </View>
        ) : (
          <View style={[styles.timePill, { backgroundColor: theme.colors.warningSoft }]}>
            <Ionicons name="time-outline" size={11} color={theme.colors.warning} />
            <AppText variant="caption" color="warning">
              {remainingLabel(activity.expires_at)}
            </AppText>
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Seçenekler"
          onPress={() => {
            haptics.tap();
            setMenuOpen(true);
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.menuBtn, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Ionicons name="ellipsis-horizontal" size={17} color={theme.colors.textSecondary} />
        </Pressable>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Paylaşım detayını aç"
        onPress={openDetail}
        style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }]}
      >
      <View style={styles.itemsRow}>
        {activity.items.map((item, index) => (
          <View
            key={`${item.code ?? item.label}-${index}`}
            style={[
              styles.itemChip,
              {
                backgroundColor: theme.colors.primarySoft,
                borderRadius: theme.radius.pill,
              },
            ]}
          >
            <AppText variant="caption">{item.emoji ?? '•'}</AppText>
            <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
              {item.label}
            </AppText>
          </View>
        ))}
      </View>

      {post.body ? (
        <AppText variant="caption" color="text" numberOfLines={2} style={styles.body}>
          {post.body}
        </AppText>
      ) : null}
      </Pressable>

      {media.length > 0 ? (
        <View style={styles.mediaRow}>
          {media.slice(0, 3).map((item, index) => (
            <Pressable
              key={item.id}
              accessibilityRole="imagebutton"
              accessibilityLabel="Medyayı tam ekran aç"
              onPress={() => openViewer(index)}
              onPressIn={preloadMediaViewer}
              style={({ pressed }) => [
                styles.mediaCell,
                {
                  borderRadius: theme.radius.md,
                  backgroundColor: theme.colors.surfaceMuted,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              {item.media_type === 'video' ? (
                <>
                  {item.thumbnailUri ? (
                    <VideoThumbnail
                      posterUri={item.thumbnailUri}
                      durationMs={item.duration_ms}
                      style={StyleSheet.absoluteFill}
                    />
                  ) : null}
                  <View style={styles.mediaPlay}>
                    <Ionicons name="play" size={15} color="#FFFFFF" />
                  </View>
                </>
              ) : (
                <AppImage
                  source={{ uri: item.uri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  recycleKey={`activity-${item.id}`}
                />
              )}
              {index === 2 && media.length > 3 ? (
                <View style={styles.mediaMore}>
                  <AppText variant="bodyStrong" color="#FFFFFF">
                    +{media.length - 3}
                  </AppText>
                </View>
              ) : null}
            </Pressable>
          ))}
        </View>
      ) : null}

      {activity.place_id ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`${activity.place_name ?? activity.place_label} mekânını aç`}
          onPress={liveCount > 0 ? openVenuePeople : openVenue}
          style={({ pressed }) => [
            styles.venueCardWrap,
            { borderRadius: theme.radius.md, opacity: pressed ? 0.88 : 1 },
          ]}
        >
          <LinearGradient
            colors={[theme.gradients.aurora[0], theme.gradients.aurora[1]]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.venueCard}
          >
            <View style={styles.venueLiveRow}>
              {activity.is_active || liveCount > 0 ? (
                <View style={styles.liveBadge}>
                  <Animated.View style={[styles.liveDotWrap, pulseStyle]}>
                    <View style={[styles.liveDot, { backgroundColor: '#FFFFFF' }]} />
                  </Animated.View>
                  <AppText variant="caption" color="#FFFFFF" style={styles.liveBadgeText}>
                    CANLI
                  </AppText>
                </View>
              ) : null}
              <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>
                Ben Buradayım
              </AppText>
            </View>
            <View style={styles.venueCardRow}>
              <View style={[styles.venueThumb, styles.venueThumbGlow]}>
              {activity.place_cover_path ? (
                <AppImage
                  source={{ uri: publicMediaUrl('place-media', activity.place_cover_path) ?? undefined }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                  recycleKey={activity.place_id}
                />
              ) : (
                <Ionicons name="business" size={16} color="#FFFFFF" />
              )}
            </View>
            <View style={styles.venueText}>
              <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                {activity.place_name ?? activity.place_label}
              </AppText>
              {placeRegion ? (
                <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>
                  {placeRegion}
                </AppText>
              ) : null}
              <View style={styles.venueMeta}>
                {activity.place_category ? (
                  <AppText variant="caption" color="rgba(255,255,255,0.85)" numberOfLines={1}>
                    {activity.place_category}
                  </AppText>
                ) : null}
                {liveCount > 0 ? (
                  <View style={styles.placeLive}>
                    <Animated.View style={[styles.liveDotWrap, pulseStyle]}>
                      <View style={[styles.liveDot, { backgroundColor: '#7DF0B3' }]} />
                    </Animated.View>
                    <AppText variant="caption" color="#FFFFFF">
                      {liveCount} kişi burada
                    </AppText>
                  </View>
                ) : null}
              </View>
            </View>
            {liveCount > 0 ? (
              <Animated.View
                style={styles.stackRow}
                entering={FadeInDown.delay(140).springify()}
              >
                {livePeople.slice(0, 3).map((person, index) => (
                  <Pressable
                    key={person.post_id}
                    accessibilityRole="button"
                    accessibilityLabel={`${person.username ?? 'Kullanıcı'} profilini aç`}
                    onPress={() => openPerson(person)}
                    style={[
                      styles.stackAvatar,
                      index > 0 ? { marginLeft: -8 } : null,
                      { borderColor: 'rgba(255,255,255,0.85)' },
                    ]}
                  >
                    <Avatar
                      uri={mediaPublicUrl('avatar', person.avatar_path)}
                      name={person.username ?? 'K'}
                      size={24}
                      recycleKey={person.user_id}
                    />
                  </Pressable>
                ))}
                {liveCount > 3 ? (
                  <View style={[styles.stackMore, styles.stackMoreGlow]}>
                    <AppText variant="caption" color="#FFFFFF">
                      +{liveCount - 3}
                    </AppText>
                  </View>
                ) : null}
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color="rgba(255,255,255,0.9)"
                  style={{ marginLeft: 6 }}
                />
              </Animated.View>
            ) : (
              <View style={[styles.venueGo, styles.venueGoGlow]}>
                <AppText variant="caption" color="#FFFFFF">
                  Görüntüle
                </AppText>
              </View>
            )}
            </View>
          </LinearGradient>
        </Pressable>
      ) : activity.place_label || activity.place_name ? (
        <View
          style={[
            styles.venueMini,
            {
              backgroundColor: theme.colors.primarySoft,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.md,
            },
          ]}
        >
          <View style={[styles.venueThumb, { backgroundColor: theme.colors.surface }]}>
            <Ionicons name="location-outline" size={16} color={theme.colors.primary} />
          </View>
          <View style={styles.venueText}>
            <AppText variant="bodyStrong" color="primaryDeep" numberOfLines={1}>
              {activity.place_name ?? activity.place_label}
            </AppText>
          </View>
        </View>
      ) : null}

      <View style={styles.actions}>
        {isMine ? (
          <Button
            label={
              pendingCount > 0 ? `İstekler (${pendingCount})` : 'İstekler'
            }
            size="sm"
            variant="secondary"
            onPress={() => {
              haptics.tap();
              onOpenRequests(entry);
            }}
            leftIcon={<Ionicons name="people-outline" size={15} color={theme.colors.primaryDeep} />}
          />
        ) : joinStatus === 'accepted' ? (
          <View style={styles.joinedRow}>
            <View
              style={[
                styles.joinedPill,
                { backgroundColor: theme.colors.successSoft, borderRadius: theme.radius.pill },
              ]}
            >
              <Ionicons name="checkmark-circle" size={15} color={theme.colors.success} />
              <AppText variant="bodyStrong" color="success">
                Katıldın
              </AppText>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Etkinlik sahibine mesaj gönder"
              disabled={messageBusy}
              onPress={() => void openChat()}
              style={({ pressed }) => [
                styles.joinedChatBtn,
                {
                  backgroundColor: theme.colors.primarySoft,
                  borderRadius: theme.radius.pill,
                  opacity: pressed || messageBusy ? 0.7 : 1,
                },
              ]}
            >
              <Ionicons
                name="chatbubble-outline"
                size={17}
                color={theme.colors.primaryDeep}
              />
            </Pressable>
          </View>
        ) : (
          <Button
            label={joinStatus === 'pending' ? 'İstek gönderildi · geri çek' : 'Katılmak İstiyorum'}
            size="sm"
            variant={joinStatus === 'pending' ? 'secondary' : 'primary'}
            loading={join.isPending || cancelJoin.isPending}
            onPress={() => {
              haptics.tap();
              if (joinStatus === 'pending') {
                void cancelJoin.mutateAsync(post.id);
              } else {
                void join.mutateAsync(post.id);
              }
            }}
            leftIcon={
              <Ionicons
                name={joinStatus === 'pending' ? 'time-outline' : 'person-add-outline'}
                size={15}
                color={
                  joinStatus === 'pending' ? theme.colors.primaryDeep : theme.colors.onPrimary
                }
              />
            }
          />
        )}
      </View>

      <View style={styles.footer}>
        <View style={styles.footerIcons}>
          {!isMine
            ? iconButton('chatbubble-outline', false, () => void openChat(), 'Mesaj gönder')
            : null}
          {iconButton(
            liked ? 'heart' : 'heart-outline',
            liked,
            () => void toggleLike(),
            'Beğen',
            likeCount,
            () => setLikersOpen(true),
          )}
          {iconButton(
            'chatbox-outline',
            false,
            () => {
              prefetchComments(queryClient, 'post', post.id);
              setCommentsOpen(true);
            },
            'Yorum yap',
            post.comment_count,
          )}
        </View>
      </View>

      <CommentsSheet
        visible={commentsOpen}
        postId={post.id}
        commentCount={post.comment_count}
        commentsLocked={Boolean(post.comments_locked) && !post.is_mine}
        onClose={() => setCommentsOpen(false)}
      />
      <PostLikersSheet
        postId={post.id}
        visible={likersOpen}
        onClose={() => setLikersOpen(false)}
      />
      <ActionSheet
        visible={menuOpen}
        title="Check-in paylaşımı"
        items={menuItems}
        onSelect={handleMenu}
        onClose={() => setMenuOpen(false)}
      />
      {viewerOpen && ViewerCmp ? (
        <ViewerCmp
          visible={viewerOpen}
          media={media}
          startIndex={viewerIndex}
          onClose={() => setViewerOpen(false)}
          closeOnBackdropPress
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: 288, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 10 },
  cardFull: { width: '100%' },
  headPerson: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  menuBtn: { padding: 4 },
  venueMini: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  venueThumb: { width: 38, height: 38, borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  venueThumbGlow: {
    backgroundColor: 'rgba(255,255,255,0.22)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.55)',
  },
  venueCardWrap: { overflow: 'hidden' },
  venueCard: { gap: 8, padding: 10 },
  venueLiveRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.24)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  liveBadgeText: { fontWeight: '800', fontSize: 10, letterSpacing: 0.6 },
  venueCardRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  venueText: { flex: 1, gap: 1 },
  venueMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  venueGo: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  venueGoGlow: { backgroundColor: 'rgba(255,255,255,0.22)' },
  liveDotWrap: { width: 10, height: 10, alignItems: 'center', justifyContent: 'center' },
  liveDot: { width: 7, height: 7, borderRadius: 4 },
  stackRow: { flexDirection: 'row', alignItems: 'center' },
  stackAvatar: {
    borderRadius: 15,
    borderWidth: 1.5,
  },
  stackMore: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: -9,
  },
  stackMoreGlow: {
    backgroundColor: 'rgba(255,255,255,0.25)',
    borderColor: 'rgba(255,255,255,0.7)',
    marginLeft: -8,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headText: { flex: 1, gap: 1 },
  timePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  itemsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  itemChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  body: { lineHeight: 17 },
  mediaRow: { flexDirection: 'row', gap: 8 },
  mediaCell: { width: 92, height: 92, overflow: 'hidden' },
  mediaPlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaMore: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  placeLive: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  actions: { marginTop: 1 },
  joinedRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  joinedPill: {
    flex: 1,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  joinedChatBtn: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  footerIcons: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
  },
  cornerIcon: { padding: 6 },
});
