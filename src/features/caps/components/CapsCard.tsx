import Ionicons from '@expo/vector-icons/Ionicons';
import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppImage, AppText, Avatar, VerifiedBadge } from '@/components/ui';

import { CapsVideo } from './CapsVideo';
import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import type { CapsPost } from '../types';

function CountBadge({ icon, value }: { icon: keyof typeof Ionicons.glyphMap; value: number }) {
  if (value <= 0) {
    return null;
  }
  return (
    <View style={styles.badge}>
      <Ionicons name={icon} size={11} color="rgba(255,255,255,0.92)" />
      <AppText variant="caption" style={styles.badgeText}>
        {value > 999 ? `${(value / 1000).toFixed(1)}B` : value}
      </AppText>
    </View>
  );
}

/**
 * Keşfet/profil ızgarasındaki caps kartı: küçük thumb üzerinde üretici ve
 * etkileşim rozeti. Büyük görsel yalnızca detayda yüklenir.
 */
export const CapsCard = memo(function CapsCard({
  post,
  width,
  onPress,
  onLongPress,
  compact = false,
  active = false,
}: {
  post: CapsPost;
  width: number | '100%';
  onPress: (post: CapsPost) => void;
  onLongPress?: (post: CapsPost) => void;
  /** 4'lü ızgarada meta satırı ve sayaçlar kaldırılır — yalnızca görsel. */
  compact?: boolean;
  /**
   * Liste görünürlüğü (onViewableItemsChanged). Video caps'ler yalnızca
   * görünürken oynar — 2 tur sonra durur.
   */
  active?: boolean;
}) {
  const { theme } = useTheme();
  const uri = publicMediaUrl('caps', post.thumb_path || post.image_path);
  const aspect =
    post.width && post.height ? Math.min(4, Math.max(0.25, post.width / post.height)) : 1;
  const authorName =
    `${post.author_first_name ?? ''} ${post.author_last_name ?? ''}`.trim() ||
    `@${post.author_username}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Caps — ${authorName}`}
      onPress={
        post.media_type === 'video'
          ? undefined
          : () => {
              haptics.tap();
              onPress(post);
            }
      }
      onLongPress={
        post.media_type === 'video'
          ? undefined
          : onLongPress
            ? () => {
                haptics.tap();
                onLongPress(post);
              }
            : undefined
      }
      delayLongPress={350}
      style={({ pressed }) => [
        styles.card,
        {
          width,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface,
          borderRadius: compact ? theme.radius.sm : theme.radius.md,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={[styles.imageWrap, { aspectRatio: aspect }]}>
        {post.media_type === 'video' && post.video_path ? (
          <CapsVideo
            uri={publicMediaUrl('caps', post.video_path) ?? ''}
            posterUri={uri}
            active={active}
            onPress={() => {
              haptics.tap();
              onPress(post);
            }}
            onLongPress={onLongPress ? () => onLongPress(post) : undefined}
            style={styles.image}
          />
        ) : uri ? (
          <AppImage source={{ uri }} style={styles.image} recycleKey={post.id} />
        ) : null}
        {/* Sayaç şeridi görselin altında ince karartıyla */}
        {compact ? (
          <View style={styles.badgeRow}>
            <CountBadge icon="heart" value={post.like_count} />
            {post.repost_of ? (
              <View style={styles.badge}>
                <Ionicons name="repeat" size={10} color="rgba(255,255,255,0.92)" />
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.badgeRow}>
            <CountBadge icon="heart" value={post.like_count} />
            <CountBadge icon="chatbubble" value={post.comment_count} />
            <CountBadge icon="eye" value={post.view_count} />
            {post.repost_of ? (
              <View style={styles.badge}>
                <Ionicons name="repeat" size={11} color="rgba(255,255,255,0.92)" />
              </View>
            ) : null}
          </View>
        )}
      </View>
      {compact ? null : (
        <View style={styles.meta}>
          <Avatar uri={mediaPublicUrl('avatar', post.author_avatar_path)} size={20} />
          <AppText variant="caption" numberOfLines={1} style={styles.author}>
            {authorName}
          </AppText>
          {post.author_is_verified ? <VerifiedBadge size={11} /> : null}
        </View>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: { alignSelf: 'flex-start', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  imageWrap: { position: 'relative', width: '100%' },
  image: { width: '100%', height: '100%' },
  badgeRow: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 6,
    flexDirection: 'row',
    gap: 6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    backgroundColor: 'rgba(6,10,22,0.55)',
  },
  badgeText: { color: 'rgba(255,255,255,0.95)', fontSize: 10, fontWeight: '600' },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 7,
  },
  author: { flex: 1, fontWeight: '600' },
});
