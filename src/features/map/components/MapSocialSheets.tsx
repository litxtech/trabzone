import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { AppText } from '@/components/ui';
import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';

import type { MapPoint, MapSocialAreaItem } from '../types';
import { initialsFor } from '../utils/map-theme';
import { MapSheet } from './MapSheet';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return 'şimdi';
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} sa`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} g`;
  return new Date(iso).toLocaleDateString('tr-TR');
}

/** İşaret meta'sından yazar bilgisi. */
function authorOf(point: MapPoint) {
  const meta = (point.meta ?? {}) as Record<string, unknown>;
  return {
    id: (meta.author_id as string) ?? point.id,
    name:
      (meta.author_name as string | null) ??
      point.title ??
      'Trabzone üyesi',
    username: (meta.author_username as string | null) ?? point.username ?? null,
    avatar: mediaPublicUrl(
      'avatar',
      (meta.author_avatar as string | null) ?? point.avatarPath,
    ),
    verified: Boolean(meta.verified),
  };
}

/**
 * Avatar işaretine dokununca alttan yükselen profil kartı.
 * Harita arka planda görünür; kart aşağı kapanır.
 */
export function MapPersonSheet({
  point,
  onClose,
  onOpenProfile,
}: {
  point: MapPoint | null;
  onClose: () => void;
  onOpenProfile: (username: string | null) => void;
}) {
  const { theme } = useTheme();
  const author = point ? authorOf(point) : null;
  return (
    <MapSheet
      visible={point !== null}
      onClose={onClose}
      title={author?.name ?? 'Profil'}
      subtitle={author?.username ? `@${author.username}` : undefined}
    >
      {author ? (
        <>
          <View style={styles.personRow}>
            <View
              style={[
                styles.personAvatar,
                { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
              ]}
            >
              <AppText variant="h3" style={{ color: theme.colors.primary }}>
                {initialsFor(author.name)}
              </AppText>
              {author.avatar ? (
                <Image source={{ uri: author.avatar }} style={StyleSheet.absoluteFill} contentFit="cover" />
              ) : null}
            </View>
            <View style={styles.personMeta}>
              <View style={styles.nameRow}>
                <AppText variant="label" numberOfLines={1}>
                  {author.name}
                </AppText>
                {author.verified ? (
                  <VerifiedBadge name="checkmark-circle" size={15} color={theme.colors.info} />
                ) : null}
              </View>
              {author.username ? (
                <AppText variant="caption" color="textSecondary">
                  @{author.username}
                </AppText>
              ) : null}
              {point?.subtitle ? (
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {point.subtitle}
                </AppText>
              ) : null}
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Profili görüntüle"
            onPress={() => onOpenProfile(author.username)}
            style={({ pressed }) => [
              styles.primaryBtn,
              { backgroundColor: theme.colors.primary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Ionicons name="person-outline" size={16} color="#FFFFFF" />
            <AppText variant="label" style={{ color: '#FFFFFF' }}>
              Profili gör
            </AppText>
          </Pressable>
        </>
      ) : null}
    </MapSheet>
  );
}


/** Tek bir gönderi/reels önizleme sayfası (kartın yatay sayfası). */
function PostPage({
  point,
  width,
  onOpenPost,
  onOpenReel,
  onOpenProfile,
}: {
  point: MapPoint;
  width: number;
  onOpenPost: (postId: string) => void;
  onOpenReel: (reelId: string) => void;
  onOpenProfile: (username: string | null) => void;
}) {
  const { theme } = useTheme();
  const meta = (point.meta ?? {}) as {
    post_id?: string;
    reel_id?: string;
    body?: string | null;
    like_count?: number;
    comment_count?: number;
    created_at?: string;
    media?: { path?: string; type?: string }[];
    bucket?: 'posts' | 'reels' | 'stories';
    precise?: boolean;
  };
  const isReel = point.kind === 'reel';
  const author = authorOf(point);
  const media = Array.isArray(meta.media) ? meta.media : [];
  const thumbs = media
    .slice(0, 4)
    .map((item) =>
      item.path ? publicMediaUrl(meta.bucket ?? (isReel ? 'reels' : 'posts'), item.path) : null,
    )
    .filter((url): url is string => Boolean(url));
  const hasVideo = isReel || media.some((item) => item.type === 'video');

  return (
    <View style={[styles.page, { width }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${author.name} profilini aç`}
        onPress={() => onOpenProfile(author.username)}
        style={styles.personRow}
      >
        <View
          style={[
            styles.authorAvatar,
            { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
          ]}
        >
          <AppText variant="caption" style={{ color: theme.colors.primary }}>
            {initialsFor(author.name)}
          </AppText>
          {author.avatar ? (
            <Image source={{ uri: author.avatar }} style={StyleSheet.absoluteFill} contentFit="cover" />
          ) : null}
        </View>
        <View style={styles.personMeta}>
          <View style={styles.nameRow}>
            <AppText variant="label" numberOfLines={1}>
              {author.name}
            </AppText>
            {author.verified ? (
              <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.info} />
            ) : null}
          </View>
          {author.username ? (
            <AppText variant="caption" color="textSecondary">
              @{author.username}
            </AppText>
          ) : null}
          {meta.created_at ? (
            <AppText variant="caption" color="textTertiary">
              {timeAgo(meta.created_at)} · {isReel ? 'reels' : 'gönderi'}
            </AppText>
          ) : null}
        </View>
      </Pressable>

      {thumbs.length > 0 ? (
        <View style={styles.thumbRow}>
          {thumbs.map((url) => (
            <View key={url} style={[styles.thumb, { borderColor: theme.colors.border }]}>
              <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" />
              {hasVideo ? (
                <View style={styles.videoBadge}>
                  <Ionicons name="play" size={10} color="#FFFFFF" />
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {meta.body ? (
        <AppText variant="body" color="textSecondary" numberOfLines={4}>
          {meta.body}
        </AppText>
      ) : null}

      {meta.precise === false ? (
        <View style={[styles.approxRow, { backgroundColor: theme.colors.surfaceMuted }]}>
          <Ionicons name="locate-outline" size={13} color={theme.colors.textSecondary} />
          <AppText variant="caption" color="textSecondary">
            Yaklaşık konum gösteriliyor
          </AppText>
        </View>
      ) : null}

      <View style={styles.countsRow}>
        <View style={styles.countItem}>
          <Ionicons name="heart-outline" size={14} color={theme.colors.textSecondary} />
          <AppText variant="caption" color="textSecondary">
            {meta.like_count ?? 0}
          </AppText>
        </View>
        <View style={styles.countItem}>
          <Ionicons name="chatbubble-outline" size={14} color={theme.colors.textSecondary} />
          <AppText variant="caption" color="textSecondary">
            {meta.comment_count ?? 0}
          </AppText>
        </View>
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isReel ? "Reels'i aç" : 'Gönderiyi aç'}
        onPress={() =>
          isReel
            ? onOpenReel(meta.reel_id ?? point.id)
            : meta.post_id && onOpenPost(meta.post_id)
        }
        style={({ pressed }) => [
          styles.primaryBtn,
          { backgroundColor: theme.colors.primary, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <Ionicons name="open-outline" size={16} color="#FFFFFF" />
        <AppText variant="label" style={{ color: '#FFFFFF' }}>
          {isReel ? "Reels'i aç" : 'Gönderiyi aç'}
        </AppText>
      </Pressable>
    </View>
  );
}

/**
 * Gönderi/reels işaretine dokununca açılan önizleme kartı.
 * Aynı bölgede birden çok paylaşım varsa kart yatay kaydırılarak tümü
 * gezilir; "Bölgedeki tüm içerikler" ile liste sheet'ine geçilir.
 */
export function MapPostSheet({
  points,
  onClose,
  onOpenPost,
  onOpenReel,
  onOpenProfile,
  onBrowseArea,
}: {
  points: MapPoint[];
  onClose: () => void;
  onOpenPost: (postId: string) => void;
  onOpenReel: (reelId: string) => void;
  onOpenProfile: (username: string | null) => void;
  /** "Bölgedeki tüm içerikler" → bölge listesi sheet'i açılır. */
  onBrowseArea: (point: { lat: number; lng: number }) => void;
}) {
  const { theme } = useTheme();
  const { width: screenWidth } = useWindowDimensions();
  const [page, setPage] = useState(0);
  const first = points[0] ?? null;
  const pageWidth = Math.max(screenWidth - 36, 220);

  return (
    <MapSheet
      visible={points.length > 0}
      onClose={() => {
        setPage(0);
        onClose();
      }}
      title={points.length > 1 ? 'Bu bölgedeki paylaşımlar' : 'Paylaşım'}
      subtitle={
        points.length > 1
          ? `${page + 1}/${points.length} · kaydırarak tümünü gör`
          : first?.title ?? undefined
      }
      maxHeightRatio={0.62}
      scroll={false}
      footer={
        points.length > 1 && first ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Bu bölgedeki tüm içerikleri listele"
            onPress={() => onBrowseArea({ lat: first.lat, lng: first.lng })}
            style={({ pressed }) => [
              styles.browseBtn,
              {
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons name="layers-outline" size={15} color={theme.colors.primaryDeep} />
            <AppText variant="label" color="primaryDeep">
              Bölgedeki tüm içerikleri gör
            </AppText>
          </Pressable>
        ) : undefined
      }
    >
      <FlatList
        data={points}
        keyExtractor={(item) => item.id}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_, index) => ({
          length: pageWidth,
          offset: pageWidth * index,
          index,
        })}
        onMomentumScrollEnd={(event) =>
          setPage(Math.round(event.nativeEvent.contentOffset.x / pageWidth))
        }
        renderItem={({ item }) => (
          <PostPage
            point={item}
            width={pageWidth}
            onOpenPost={onOpenPost}
            onOpenReel={onOpenReel}
            onOpenProfile={onOpenProfile}
          />
        )}
      />
      {points.length > 1 ? (
        <View style={styles.dotsRow}>
          {points.map((item, index) => (
            <View
              key={item.id}
              style={[
                styles.dot,
                {
                  backgroundColor:
                    index === page ? theme.colors.primary : theme.colors.border,
                },
              ]}
            />
          ))}
        </View>
      ) : null}
    </MapSheet>
  );
}

/**
 * Haritada boş bölgeye dokununca açılan bölge içerik listesi.
 * Gönderi ve hikâyeler mesafeye göre sıralı kartlar halinde listelenir.
 */
export function MapAreaSheet({
  visible,
  label,
  items,
  loading,
  onClose,
  onOpenPost,
  onOpenStories,
  onOpenReel,
  onOpenProfile,
}: {
  visible: boolean;
  label: string | null;
  items: MapSocialAreaItem[];
  loading: boolean;
  onClose: () => void;
  onOpenPost: (postId: string) => void;
  onOpenStories: (authorId: string) => void;
  onOpenReel: (reelId: string) => void;
  onOpenProfile: (username: string | null) => void;
}) {
  const { theme } = useTheme();
  const posts = items.filter((item) => item.type === 'post').length;
  const stories = items.filter((item) => item.type === 'story').length;
  const reels = items.filter((item) => item.type === 'reel').length;
  const subtitle = items.length
    ? [
        posts ? `${posts} gönderi` : null,
        reels ? `${reels} reels` : null,
        stories ? `${stories} hikâye` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : loading
      ? 'İçerikler aranıyor…'
      : 'Bu bölgede henüz içerik yok';

  return (
    <MapSheet
      visible={visible}
      onClose={onClose}
      title={label ?? 'Bu bölge'}
      subtitle={subtitle}
      maxHeightRatio={0.62}
    >
      {items.map((item) => {
        const name =
          item.authorName ?? item.authorUsername ?? 'Trabzone üyesi';
        const avatar = mediaPublicUrl('avatar', item.authorAvatar);
        const thumb =
          (item.thumb
            ? publicMediaUrl(item.bucket ?? (item.type === 'story' ? 'stories' : 'posts'), item.thumb)
            : null) ?? avatar;
        const itemLabel =
          item.type === 'post' ? 'gönderi' : item.type === 'reel' ? 'reels' : 'hikâye';
        return (
          <Pressable
            key={`${item.type}:${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${name} · ${itemLabel}`}
            onPress={() =>
              item.type === 'post'
                ? onOpenPost(item.id)
                : item.type === 'reel'
                  ? onOpenReel(item.id)
                  : onOpenStories(item.authorId)
            }
            style={({ pressed }) => [
              styles.areaRow,
              {
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.9 : 1,
              },
            ]}
          >
            <View
              style={[
                styles.areaThumb,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor:
                    item.type === 'story' ? theme.colors.info : theme.colors.border,
                  borderWidth: item.type === 'story' ? 2 : StyleSheet.hairlineWidth,
                },
              ]}
            >
              {thumb ? (
                <Image source={{ uri: thumb }} style={StyleSheet.absoluteFill} contentFit="cover" />
              ) : (
                <Ionicons
                  name={
                    item.type === 'post'
                      ? 'images-outline'
                      : item.type === 'reel'
                        ? 'play-outline'
                        : 'aperture-outline'
                  }
                  size={18}
                  color={theme.colors.textSecondary}
                />
              )}
              {item.mediaType === 'video' ? (
                <View style={styles.videoBadge}>
                  <Ionicons name="play" size={9} color="#FFFFFF" />
                </View>
              ) : null}
              {item.mediaCount > 1 ? (
                <View style={styles.multiBadge}>
                  <Ionicons name="copy-outline" size={9} color="#FFFFFF" />
                </View>
              ) : null}
            </View>
            <View style={styles.areaMeta}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${name} profili`}
                hitSlop={6}
                onPress={() => onOpenProfile(item.authorUsername)}
              >
                <View style={styles.nameRow}>
                  <AppText variant="label" numberOfLines={1}>
                    {name}
                  </AppText>
                  {item.verified ? (
                    <VerifiedBadge name="checkmark-circle" size={13} color={theme.colors.info} />
                  ) : null}
                </View>
              </Pressable>
              {item.body ? (
                <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                  {item.body}
                </AppText>
              ) : null}
              <AppText variant="caption" color="textSecondary">
                {item.distanceKm < 1
                  ? `${Math.round(item.distanceKm * 1000)} m`
                  : `${item.distanceKm.toFixed(1)} km`}{' '}
                · {timeAgo(item.createdAt)}
                {item.type === 'post' || item.type === 'reel'
                  ? ` · ${item.likeCount} beğeni`
                  : ''}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.colors.textSecondary} />
          </Pressable>
        );
      })}
    </MapSheet>
  );
}

const styles = StyleSheet.create({
  personRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  personAvatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  authorAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  personMeta: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 14,
    paddingVertical: 11,
  },
  thumbRow: { flexDirection: 'row', gap: 8 },
  thumb: {
    width: 76,
    height: 76,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  videoBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(11,18,32,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  multiBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(11,18,32,0.7)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  approxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  countsRow: { flexDirection: 'row', gap: 16 },
  countItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  areaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 9,
  },
  areaThumb: {
    width: 52,
    height: 52,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  areaMeta: { flex: 1, gap: 2 },
  page: { gap: 12, paddingBottom: 2 },
  browseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  dotsRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
