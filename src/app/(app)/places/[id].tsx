import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Linking,
  Modal,
  Share,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppImage, AppText, Avatar, Button, Screen } from '@/components/ui';
import { useJoinActivity, useVenuePeople } from '@/features/activity/hooks/use-activities';
import type { ActivityEntry, VenueActivePerson } from '@/features/activity/types';
import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { JoinRequestsSheet } from '@/features/activity/components/ActivitySection';
import { CommentsSheet } from '@/features/feed/components/CommentsSheet';
import { prefetchComments } from '@/features/comments/prefetch';
import { PostCard } from '@/features/feed/components/PostCard';
import { useClearPostBodyExpansionsOnBlur } from '@/features/feed/post-body-expansion';
import { togglePostLike } from '@/features/feed/services/feed-service';
import type { FeedPost } from '@/features/feed/services/feed-service';
import { MapCanvas } from '@/features/map/components/MapCanvas';
import type { MapPoint } from '@/features/map/types';
import { pickMedia } from '@/features/media/media-picker';
import { publicMediaUrl, uploadMedia } from '@/features/media/media-service';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { usePlaceContributors } from '@/features/explore/hooks/use-explore';
import {
  useAddVenueMedia,
  useToggleVenueFollow,
  useVenueDetail,
  useVenueMedia,
  useVenuePosts,
  useVenueStats,
} from '@/features/places/hooks/use-venue';
import type { VenueMediaItem } from '@/features/places/types';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { startDirectConversation } from '@/features/messaging/services/messaging-service';
import { useKeyboardBottomInset } from '@/providers/keyboard';
import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { useSession } from '@/stores/auth-store';
import { useTheme, useThemeTokens } from '@/theme/ThemeProvider';
import type { Theme } from '@/theme/themes';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

const TABS = [
  { key: 'overview', label: 'Genel Bakış' },
  { key: 'people', label: 'Kimler Burada' },
  { key: 'photos', label: 'Fotoğraflar' },
  { key: 'activity', label: 'Hareketlilik' },
  { key: 'posts', label: 'Paylaşımlar' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

const DAY_LABELS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

function personName(p: { first_name: string | null; last_name: string | null; username: string | null }) {
  const full = [p.first_name, p.last_name].filter(Boolean).join(' ').trim();
  return full || (p.username ? `@${p.username}` : 'Kullanıcı');
}

/** Kapak rayı öğesi: mekân kapağı ya da kullanıcı fotoğrafı. */
type HeroItem = { id: string; uri: string };

export default function VenueSocialScreen() {
  const params = useLocalSearchParams<{ id?: string; tab?: string }>();
  useClearPostBodyExpansionsOnBlur();
  const placeId = typeof params.id === 'string' ? params.id : null;
  const router = useRouter();
  const queryClient = useQueryClient();
  const theme = useThemeTokens();
  const session = useSession();
  const myId = session?.user?.id ?? null;
  const insets = useSafeAreaInsets();
  const keyboardInset = useKeyboardBottomInset();
  const { width } = useWindowDimensions();
  const { openReport } = useReportSheet();

  const initialTab: TabKey =
    params.tab === 'people' || params.tab === 'photos' || params.tab === 'activity' || params.tab === 'posts'
      ? params.tab
      : 'overview';
  const [tab, setTab] = useState<TabKey>(initialTab);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [captionOpen, setCaptionOpen] = useState(false);
  const [caption, setCaption] = useState('');
  const [pendingAssets, setPendingAssets] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [commentsPost, setCommentsPost] = useState<string | null>(null);
  const [requestsEntry, setRequestsEntry] = useState<ActivityEntry | null>(null);

  const detail = useVenueDetail(placeId, Boolean(placeId));
  const stats = useVenueStats(placeId, tab === 'activity' && Boolean(placeId));
  const media = useVenueMedia(placeId, Boolean(placeId));
  const posts = useVenuePosts(placeId, tab === 'posts' && Boolean(placeId));
  const people = useVenuePeople(placeId, tab === 'people' && Boolean(placeId));
  const follow = useToggleVenueFollow(placeId ?? '');
  const addMedia = useAddVenueMedia(placeId ?? '');

  const venue = detail.data ?? null;
  const mediaItems = useMemo(
    () => media.data?.pages.flatMap((p) => p.items) ?? [],
    [media.data],
  );

  const heroItems = useMemo<HeroItem[]>(() => {
    const items: HeroItem[] = [];
    if (venue?.cover_path) {
      items.push({ id: 'cover', uri: publicMediaUrl('place-media', venue.cover_path) ?? '' });
    }
    for (const m of mediaItems) {
      const uri = publicMediaUrl(
        // Post'a bağlı medya 'posts' kovasında durur (post_media ile aynı dosya).
        m.post_id ? 'posts' : 'place-media',
        m.thumb_path ?? m.storage_path,
      );
      if (uri) items.push({ id: m.id, uri });
    }
    return items.filter((i) => i.uri);
  }, [venue, mediaItems]);

  const openCheckin = useCallback(() => {
    if (!venue) return;
    router.push(
      `/checkin?place=${venue.id}&name=${encodeURIComponent(venue.name)}` as never,
    );
  }, [router, venue]);

  const openDirections = useCallback(() => {
    if (!venue) return;
    void Linking.openURL(
      `https://www.google.com/maps/dir/?api=1&destination=${venue.lat},${venue.lng}`,
    );
  }, [venue]);

  const pickPhotos = useCallback(async () => {
    const assets = await pickMedia({ source: 'library', kind: 'image', multiple: true, limit: 10 });
    if (!assets || assets.length === 0) return;
    setPendingAssets(assets.map((a) => a.uri));
    setCaption('');
    setCaptionOpen(true);
  }, []);

  const submitPhotos = useCallback(async () => {
    if (!placeId || !myId || uploading || pendingAssets.length === 0) return;
    setUploading(true);
    try {
      const uploaded = [];
      for (const uri of pendingAssets) {
        const res = await uploadMedia({
          bucket: 'posts',
          // Sahiplik kuralı: ilk yol parçası uid olmalı (r2-sign + tz_validate_media_path).
          folder: myId,
          uri,
          compressImages: true,
        });
        if (res.ok) uploaded.push(res.data);
      }
      if (uploaded.length === 0) return;
      await addMedia.mutateAsync({
        caption: caption.trim() || null,
        media: uploaded.map((item) => ({
          storage_path: item.path,
          thumbnail_path: item.thumbnailPath ?? null,
          media_type: 'image',
          width: item.width,
          height: item.height,
        })),
      });
      haptics.success();
      setCaptionOpen(false);
      setPendingAssets([]);
    } finally {
      setUploading(false);
    }
  }, [addMedia, caption, myId, pendingAssets, placeId, uploading]);

  const venuePoint = useMemo<MapPoint[]>(() => {
    if (!venue) return [];
    return [
      {
        id: venue.id,
        kind: 'place',
        lat: venue.lat,
        lng: venue.lng,
        title: venue.name,
      },
    ];
  }, [venue]);

  return (
    <Screen edges={['top', 'left', 'right']} padded={false}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
      >
        {/* --- Kapak rayı + cam aksiyonlar --- */}
        <View style={styles.hero}>
          {heroItems.length > 0 ? (
            <FlatList
              data={heroItems}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              keyExtractor={(i) => i.id}
              renderItem={({ item }) => (
                <AppImage source={{ uri: item.uri }} style={{ width, height: 220 }} contentFit="cover" />
              )}
            />
          ) : (
            <View style={[styles.heroFallback, { backgroundColor: theme.colors.surfaceMuted }]}>
              <Ionicons name="business-outline" size={44} color={theme.colors.textTertiary} />
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Geri"
            onPress={() => router.back()}
            style={[styles.glassBtn, { top: insets.top + 10, left: 14 }]}
          >
            <Ionicons name="chevron-back" size={20} color="#fff" />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="İşletme profili"
            onPress={() => router.push(`/marketplace/place/${placeId}` as never)}
            style={[styles.glassBtn, { top: insets.top + 10, right: 14 }]}
          >
            <Ionicons name="storefront-outline" size={18} color="#fff" />
          </Pressable>
        </View>

        {/* --- Mekân bilgisi + aksiyonlar --- */}
        {venue ? (
          <View style={styles.info}>
            <View style={styles.nameRow}>
              <AppText variant="title" style={styles.name}>
                {venue.name}
              </AppText>
              {venue.is_verified ? (
                <VerifiedBadge name="checkmark-circle" size={18} color={theme.colors.primary} />
              ) : null}
            </View>
            <AppText variant="caption" color="textSecondary">
              {[venue.category_name, venue.district, venue.city].filter(Boolean).join(' · ')}
              {venue.rating ? ` · ★ ${Number(venue.rating).toFixed(1)}` : ''}
            </AppText>
            <View style={styles.statRow}>
              <StatChip
                icon="radio-outline"
                tint={theme.colors.primary}
                label={`Şu an ${venue.active_now}`}
                theme={theme}
              />
              <StatChip
                icon="today-outline"
                label={`Bugün ${venue.checkins_today}`}
                theme={theme}
              />
              <StatChip
                icon="location-outline"
                label={`${venue.checkins_total} check-in`}
                theme={theme}
              />
              <StatChip icon="images-outline" label={`${venue.photos_count} foto`} theme={theme} />
            </View>
            <View style={styles.actionRow}>
              <Button
                variant="primary"
                size="sm"
                style={styles.actionFlex}
                onPress={openCheckin}
                label="Check-in yap"
              />
              <Button
                variant={venue.viewer_follows ? 'secondary' : 'ghost'}
                size="sm"
                onPress={() => follow.mutate()}
                label={venue.viewer_follows ? 'Takiptesin' : 'Takip et'}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Yol tarifi"
                onPress={openDirections}
                style={[styles.iconAction, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}
              >
                <Ionicons name="navigate-outline" size={17} color={theme.colors.primary} />
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* --- Sekmeler --- */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsRow}
        >
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setTab(t.key)}
                style={[
                  styles.tabChip,
                  {
                    backgroundColor: active ? theme.colors.primarySoft : 'transparent',
                    borderColor: active ? theme.colors.primary : theme.colors.border,
                  },
                ]}
              >
                <AppText
                  variant="caption"
                  style={{ color: active ? theme.colors.primaryDeep : theme.colors.textSecondary }}
                >
                  {t.label}
                </AppText>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* --- Sekme içerikleri --- */}
        {venue ? (
          <View style={styles.tabBody}>
            {tab === 'overview' ? (
              <OverviewTab venue={venue} theme={theme} points={venuePoint} onDirections={openDirections} />
            ) : null}
            {tab === 'people' ? (
              <PeopleTab
                people={people.data?.people ?? []}
                activeNow={people.data?.active_now ?? venue.active_now}
                loading={people.isLoading}
                theme={theme}
                router={router}
              />
            ) : null}
            {tab === 'photos' ? (
              <PhotosTab
                items={mediaItems}
                width={width}
                theme={theme}
                onAdd={pickPhotos}
                onOpen={(i) => setViewerIndex(i)}
                hasMore={Boolean(media.hasNextPage)}
                onMore={() => void media.fetchNextPage()}
              />
            ) : null}
            {tab === 'activity' ? <ActivityTab stats={stats.data} theme={theme} /> : null}
            {tab === 'posts' ? (
              <View style={styles.postList}>
                {posts.data?.pages.flatMap((p) => p.items as FeedPost[]).map((post) =>
                  post.activity ? (
                    <ActivityCard
                      key={post.id}
                      entry={{ post, activity: post.activity }}
                      onOpenRequests={setRequestsEntry}
                      fullWidth
                    />
                  ) : (
                    <PostCard key={post.id} post={post} />
                  ),
                )}
                {!posts.isLoading && (posts.data?.pages[0]?.items.length ?? 0) === 0 ? (
                  <EmptyNote text="Bu mekânda henüz paylaşım yok." theme={theme} />
                ) : null}
                {posts.hasNextPage ? (
                  <Button variant="ghost" size="sm" onPress={() => void posts.fetchNextPage()} label="Daha fazla" />
                ) : null}
              </View>
            ) : null}
          </View>
        ) : (
          <AppText variant="caption" color="textSecondary" style={styles.loadingNote}>
            Mekân yükleniyor…
          </AppText>
        )}
      </ScrollView>

      {/* --- Tam ekran fotoğraf görüntüleyici --- */}
      {viewerIndex !== null ? (
        <VenuePhotoViewer
          items={mediaItems}
          startIndex={viewerIndex}
          width={width}
          onClose={() => setViewerIndex(null)}
          onComments={(postId) => {
            prefetchComments(queryClient, 'post', postId);
            setCommentsPost(postId);
          }}
          onReport={(item) =>
            openReport({
              targetType: 'post',
              targetId: item.post_id ?? item.id,
              targetLabel: item.caption ?? 'Mekân fotoğrafı',
            })
          }
        />
      ) : null}

      {/* --- Fotoğraf yükleme (açıklama isteğe bağlı) --- */}
      <Modal visible={captionOpen} transparent animationType="fade" onRequestClose={() => setCaptionOpen(false)}>
        <Animated.View style={[styles.captionBackdrop, keyboardInset]}>
          <View style={[styles.captionCard, { backgroundColor: theme.colors.surface }]}>
            <AppText variant="bodyStrong">{pendingAssets.length} fotoğraf · {venue?.name}</AppText>
            <TextInput
              value={caption}
              onChangeText={setCaption}
              placeholder="Açıklama ekle (isteğe bağlı)"
              placeholderTextColor={theme.colors.textTertiary}
              style={[styles.captionInput, { color: theme.colors.text, borderColor: theme.colors.border }]}
              maxLength={300}
              multiline
            />
            <AppText variant="caption" color="textTertiary">
              Fotoğraflar bu mekânın sayfasında ve akışta paylaşılır.
            </AppText>
            <View style={styles.captionActions}>
              <Button variant="ghost" size="sm" onPress={() => { setCaptionOpen(false); setPendingAssets([]); }} label="Vazgeç" />
              <Button variant="primary" size="sm" loading={uploading} onPress={() => void submitPhotos()} label="Paylaş" />
            </View>
          </View>
        </Animated.View>
      </Modal>

      {commentsPost ? (
        <CommentsSheet
          visible
          postId={commentsPost}
          commentCount={0}
          onClose={() => setCommentsPost(null)}
        />
      ) : null}
    </Screen>
  );
}

// ---------------------------------------------------------------------------

function StatChip({
  icon,
  label,
  theme,
  tint,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  theme: Theme;
  tint?: string;
}) {
  return (
    <View
      style={[
        styles.statChip,
        { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
      ]}
    >
      <Ionicons name={icon} size={13} color={tint ?? theme.colors.textSecondary} />
      <AppText variant="caption" style={{ color: theme.colors.text }}>
        {label}
      </AppText>
    </View>
  );
}

function EmptyNote({ text, theme }: { text: string; theme: Theme }) {
  return (
    <View style={[styles.empty, { borderColor: theme.colors.border }]}>
      <AppText variant="caption" color="textSecondary">
        {text}
      </AppText>
    </View>
  );
}

function OverviewTab({
  venue,
  theme,
  points,
  onDirections,
}: {
  venue: NonNullable<ReturnType<typeof useVenueDetail>['data']>;
  theme: Theme;
  points: MapPoint[];
  onDirections: () => void;
}) {
  const contributors = usePlaceContributors(venue.id);
  const founder = contributors.data?.added_by;
  return (
    <View>
      <View style={[styles.mapWrap, { borderColor: theme.colors.border }]}>
        <MapCanvas
          initialCamera={{ lat: venue.lat, lng: venue.lng, zoom: 15.5 }}
          markers={points}
          dark={theme.scheme === 'dark'}
          onMarkerPress={() => {}}
          onCameraChange={() => {}}
        />
        <Pressable onPress={onDirections} style={[styles.dirPill, { backgroundColor: theme.colors.surface }]}>
          <Ionicons name="navigate" size={13} color={theme.colors.primary} />
          <AppText variant="caption" style={{ color: theme.colors.primaryDeep }}>
            Yol tarifi
          </AppText>
        </Pressable>
      </View>
      {venue.address ? (
        <View style={styles.rowItem}>
          <Ionicons name="location-outline" size={16} color={theme.colors.textSecondary} />
          <AppText variant="caption" color="textSecondary" style={styles.rowText}>
            {venue.address}
          </AppText>
        </View>
      ) : null}
      <View style={styles.metricGrid}>
        <MetricCard label="Şu an burada" value={venue.active_now} accent theme={theme} />
        <MetricCard label="Bugün" value={venue.checkins_today} theme={theme} />
        <MetricCard label="Son 7 gün" value={venue.checkins_7d} theme={theme} />
        <MetricCard label="Toplam" value={venue.checkins_total} theme={theme} />
      </View>
      {venue.last_checkin_at ? (
        <AppText variant="caption" color="textTertiary" style={styles.lastNote}>
          Son check-in {formatRelativeTr(venue.last_checkin_at)}
        </AppText>
      ) : null}
      {founder ? (
        <View
          style={[
            styles.rowItem,
            {
              backgroundColor: theme.colors.surfaceMuted,
              borderRadius: 10,
              paddingHorizontal: 10,
              paddingVertical: 8,
              marginTop: 4,
              alignItems: 'center',
            },
          ]}
        >
          <Ionicons name="sparkles-outline" size={14} color={theme.colors.primaryDeep} />
          <AppText variant="caption" color="textSecondary" style={styles.rowText}>
            Bu mekânı Trabzone’a kazandıran:{' '}
            <AppText variant="caption" color="primaryDeep">
              @{founder.username}
            </AppText>
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function MetricCard({
  label,
  value,
  theme,
  accent,
}: {
  label: string;
  value: number;
  theme: Theme;
  accent?: boolean;
}) {
  return (
    <View
      style={[
        styles.metric,
        {
          backgroundColor: accent ? theme.colors.primarySoft : theme.colors.surface,
          borderColor: accent ? theme.colors.primary : theme.colors.border,
        },
      ]}
    >
      <AppText variant="title" style={{ color: accent ? theme.colors.primaryDeep : theme.colors.text }}>
        {value}
      </AppText>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
    </View>
  );
}

function PeopleTab({
  people,
  activeNow,
  loading,
  theme,
  router,
}: {
  people: VenueActivePerson[];
  activeNow: number;
  loading: boolean;
  theme: Theme;
  router: ReturnType<typeof useRouter>;
}) {
  const join = useJoinActivity();
  if (!loading && people.length === 0) {
    return <EmptyNote text="Şu anda görünür check-in yapan kimse yok." theme={theme} />;
  }
  return (
    <View>
      <AppText variant="caption" color="textSecondary" style={styles.peopleCount}>
        Şu anda bu mekânda {activeNow} kişi var.
      </AppText>
      {people.map((p) => {
        const name = personName(p);
        const items = (p.items ?? []).slice(0, 3);
        return (
          <View
            key={p.post_id}
            style={[styles.personCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
          >
            <Pressable onPress={() => p.username && router.push(`/profile/${p.username}` as never)}>
              <Avatar
                uri={mediaPublicUrl('avatar', p.avatar_path)}
                name={name}
                size={44}
                recycleKey={p.user_id}
              />
            </Pressable>
            <View style={styles.personBody}>
              <AppText variant="bodyStrong" numberOfLines={1}>
                {name}
              </AppText>
              {items.length > 0 ? (
                <View style={styles.personChips}>
                  {items.map((it) => (
                    <View key={it.label} style={[styles.miniChip, { backgroundColor: theme.colors.primarySoft }]}>
                      <AppText variant="caption" style={{ color: theme.colors.primaryDeep, fontSize: 10 }}>
                        {it.emoji ? `${it.emoji} ` : ''}{it.label}
                      </AppText>
                    </View>
                  ))}
                </View>
              ) : null}
              <AppText variant="caption" color="textTertiary">
                {formatRelativeTr(p.created_at)}
              </AppText>
            </View>
            {!p.mine ? (
              <View style={styles.personActions}>
                {p.join_status === 'accepted' ? (
                  <AppText variant="caption" style={{ color: theme.colors.success }}>
                    Katıldın
                  </AppText>
                ) : p.join_status === 'pending' ? (
                  <AppText variant="caption" color="textSecondary">
                    İstekte
                  </AppText>
                ) : (
                  <Button variant="secondary" size="sm" onPress={() => join.mutate(p.post_id)} label="Katıl" />
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Mesaj gönder"
                  onPress={async () => {
                    const res = await startDirectConversation(p.user_id);
                    if (res.ok) router.push(`/chat/${res.data.id}` as never);
                  }}
                  style={[styles.msgBtn, { borderColor: theme.colors.border }]}
                >
                  <Ionicons name="chatbubble-outline" size={14} color={theme.colors.textSecondary} />
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function PhotosTab({
  items,
  width,
  theme,
  onAdd,
  onOpen,
  hasMore,
  onMore,
}: {
  items: VenueMediaItem[];
  width: number;
  theme: Theme;
  onAdd: () => void;
  onOpen: (index: number) => void;
  hasMore: boolean;
  onMore: () => void;
}) {
  const cardW = Math.round(width * 0.62);
  return (
    <View>
      <FlatList
        data={items}
        horizontal
        showsHorizontalScrollIndicator={false}
        snapToInterval={cardW + 10}
        decelerationRate="fast"
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.photoRail}
        ListHeaderComponent={
          <Pressable
            onPress={onAdd}
            style={[
              styles.photoAdd,
              { width: cardW * 0.62, borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft },
            ]}
          >
            <Ionicons name="camera-outline" size={26} color={theme.colors.primary} />
            <AppText variant="caption" style={{ color: theme.colors.primaryDeep }}>
              Fotoğraf ekle
            </AppText>
          </Pressable>
        }
        renderItem={({ item, index }) => {
          const uri = publicMediaUrl(
            item.post_id ? 'posts' : 'place-media',
            item.thumb_path ?? item.storage_path,
          );
          return (
            <Pressable onPress={() => onOpen(index)} style={styles.photoCardWrap}>
              <AppImage
                source={{ uri: uri ?? undefined }}
                style={[styles.photoCard, { width: cardW, backgroundColor: theme.colors.surfaceMuted }]}
                contentFit="cover"
              />
              <View style={styles.photoMeta}>
                <Avatar
                  uri={mediaPublicUrl('avatar', item.avatar_path)}
                  name={personName(item)}
                  size={18}
                  recycleKey={item.username ?? item.id}
                />
                <AppText variant="caption" numberOfLines={1} style={styles.photoMetaText}>
                  {personName(item)} · {formatRelativeTr(item.created_at)}
                </AppText>
              </View>
            </Pressable>
          );
        }}
        ListFooterComponent={
          hasMore ? (
            <Pressable onPress={onMore} style={styles.moreCard}>
              <AppText variant="caption" color="textSecondary">
                Daha fazla
              </AppText>
            </Pressable>
          ) : undefined
        }
      />
      {items.length === 0 ? (
        <AppText variant="caption" color="textTertiary" style={styles.photoEmpty}>
          İlk fotoğrafı sen paylaş — sağdaki kartı kullan.
        </AppText>
      ) : null}
    </View>
  );
}

function ActivityTab({ stats, theme }: { stats: ReturnType<typeof useVenueStats>['data']; theme: Theme }) {
  if (!stats) {
    return <EmptyNote text="İstatistikler yükleniyor…" theme={theme} />;
  }
  if ((stats.sample_90d ?? 0) < 5) {
    return <EmptyNote text="Henüz yeterli hareketlilik verisi yok." theme={theme} />;
  }
  const hourlyMax = Math.max(1, ...stats.hourly.map((h) => h.count));
  const weeklyMax = Math.max(1, ...stats.weekly.map((w) => w.count));
  return (
    <View>
      <AppText variant="bodyStrong" style={styles.chartTitle}>
        Saatlere göre
      </AppText>
      <View style={styles.bars}>
        {stats.hourly.map((h) => (
          <View key={h.bucket} style={styles.barCol}>
            <View style={styles.barTrack}>
              <View
                style={[
                  styles.barFill,
                  { height: `${Math.max(4, (h.count / hourlyMax) * 100)}%`, backgroundColor: theme.colors.primary },
                ]}
              />
            </View>
            <AppText variant="caption" color="textTertiary" style={styles.barLabel}>
              {h.bucket}
            </AppText>
          </View>
        ))}
      </View>
      <AppText variant="bodyStrong" style={styles.chartTitle}>
        Günlere göre
      </AppText>
      <View style={styles.bars}>
        {stats.weekly.map((w) => (
          <View key={w.day} style={styles.barCol}>
            <View style={styles.barTrack}>
              <View
                style={[
                  styles.barFill,
                  { height: `${Math.max(4, (w.count / weeklyMax) * 100)}%`, backgroundColor: theme.colors.primary },
                ]}
              />
            </View>
            <AppText variant="caption" color="textTertiary" style={styles.barLabel}>
              {DAY_LABELS[w.day - 1]}
            </AppText>
          </View>
        ))}
      </View>
      <AppText variant="caption" color="textTertiary" style={styles.lastNote}>
        Son 90 gündeki {stats.sample_90d} gerçek check-in kaydına göre.
      </AppText>
    </View>
  );
}

/** Tam ekran galeri: yatay kaydırma + beğeni/yorum/şikâyet (post üzerinden). */
function VenuePhotoViewer({
  items,
  startIndex,
  width,
  onClose,
  onComments,
  onReport,
}: {
  items: VenueMediaItem[];
  startIndex: number;
  width: number;
  onClose: () => void;
  onComments: (postId: string) => void;
  onReport: (item: VenueMediaItem) => void;
}) {
  const theme = useThemeTokens();
  const [index, setIndex] = useState(startIndex);
  const item = items[index];

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewerBackdrop}>
        <FlatList
          data={items}
          horizontal
          pagingEnabled
          initialScrollIndex={startIndex}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          showsHorizontalScrollIndicator={false}
          keyExtractor={(i) => i.id}
          onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item: m }) => (
            <AppImage
              source={{
                uri:
                  publicMediaUrl(m.post_id ? 'posts' : 'place-media', m.storage_path) ?? undefined,
              }}
              style={{ width, height: '100%' }}
              contentFit="contain"
            />
          )}
        />
        <Pressable onPress={onClose} style={[styles.glassBtn, { top: 52, right: 14 }]}>
          <Ionicons name="close" size={20} color="#fff" />
        </Pressable>
        {item ? (
          <View style={styles.viewerBar}>
            <Avatar
              uri={mediaPublicUrl('avatar', item.avatar_path)}
              name={personName(item)}
              size={30}
              recycleKey={item.username ?? item.id}
            />
            <View style={styles.viewerMeta}>
              <AppText variant="caption" style={{ color: '#fff' }}>
                {personName(item)}
              </AppText>
              {item.caption ? (
                <AppText variant="caption" numberOfLines={1} style={{ color: 'rgba(255,255,255,0.75)' }}>
                  {item.caption}
                </AppText>
              ) : null}
            </View>
            {item.post_id ? (
              <View style={styles.viewerActions}>
                <ViewerLike item={item} theme={theme} />
                <Pressable onPress={() => onComments(item.post_id!)} style={styles.viewerIcon}>
                  <Ionicons name="chatbubble-outline" size={19} color="#fff" />
                </Pressable>
                <Pressable
                  onPress={() => {
                    const uri = publicMediaUrl(
                      item.post_id ? 'posts' : 'place-media',
                      item.storage_path,
                    );
                    if (uri) void Share.share({ message: uri });
                  }}
                  style={styles.viewerIcon}
                >
                  <Ionicons name="share-social-outline" size={19} color="#fff" />
                </Pressable>
                <Pressable onPress={() => onReport(item)} style={styles.viewerIcon}>
                  <Ionicons name="flag-outline" size={18} color="#fff" />
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function ViewerLike({ item, theme }: { item: VenueMediaItem; theme: Theme }) {
  const [liked, setLiked] = useState(false);
  const [count, setCount] = useState(item.like_count ?? 0);
  return (
    <Pressable
      onPress={async () => {
        if (!item.post_id) return;
        const res = await togglePostLike(item.post_id);
        if (res.ok) {
          setLiked(res.data.liked);
          setCount(res.data.like_count);
          haptics.tap();
        }
      }}
      style={styles.viewerIcon}
    >
      <Ionicons name={liked ? 'heart' : 'heart-outline'} size={21} color={liked ? '#ff4d6d' : '#fff'} />
      <AppText variant="caption" style={{ color: '#fff', fontSize: 10 }}>
        {count}
      </AppText>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  hero: { position: 'relative' },
  heroFallback: { height: 220, alignItems: 'center', justifyContent: 'center' },
  glassBtn: {
    position: 'absolute',
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(15,23,42,0.45)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: { paddingHorizontal: 16, paddingTop: 14, gap: 8 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { flexShrink: 1 },
  statRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  statChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  actionFlex: { flex: 1 },
  iconAction: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabsRow: { paddingHorizontal: 16, paddingVertical: 12, gap: 8 },
  tabChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1 },
  tabBody: { paddingHorizontal: 16 },
  loadingNote: { textAlign: 'center', marginTop: 40 },
  mapWrap: { height: 150, borderRadius: 16, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, marginBottom: 12 },
  dirPill: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  rowItem: { flexDirection: 'row', gap: 8, marginBottom: 10, alignItems: 'flex-start' },
  rowText: { flex: 1 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metric: { flexBasis: '47%', flexGrow: 1, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 2 },
  lastNote: { marginTop: 10 },
  peopleCount: { marginBottom: 10 },
  personCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    marginBottom: 8,
  },
  personBody: { flex: 1, gap: 3 },
  personChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  miniChip: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 3 },
  personActions: { alignItems: 'flex-end', gap: 6 },
  msgBtn: { width: 30, height: 30, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  photoRail: { gap: 10, paddingVertical: 4 },
  photoAdd: {
    height: 170,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  photoCardWrap: {},
  photoCard: { height: 170, borderRadius: 16 },
  photoMeta: {
    position: 'absolute',
    left: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15,23,42,0.5)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
    maxWidth: '92%',
  },
  photoMetaText: { color: '#fff', flexShrink: 1 },
  moreCard: { justifyContent: 'center', paddingHorizontal: 14 },
  photoEmpty: { marginTop: 8 },
  chartTitle: { marginTop: 6, marginBottom: 8 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, height: 110, marginBottom: 14 },
  barCol: { flex: 1, alignItems: 'center', gap: 4 },
  barTrack: { flex: 1, justifyContent: 'flex-end', width: '100%' },
  barFill: { borderRadius: 6, minHeight: 3, width: '100%' },
  barLabel: { fontSize: 9 },
  postList: { gap: 10 },
  empty: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 18,
    alignItems: 'center',
  },
  captionBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  captionCard: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18, gap: 10 },
  captionInput: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, padding: 10, minHeight: 64, textAlignVertical: 'top' },
  captionActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
  viewerBackdrop: { flex: 1, backgroundColor: '#000' },
  viewerBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  viewerMeta: { flex: 1, gap: 2 },
  viewerActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  viewerIcon: { alignItems: 'center', justifyContent: 'center' },
});
