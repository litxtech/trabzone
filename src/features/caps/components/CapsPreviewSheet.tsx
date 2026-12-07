import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Alert,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import {
  AppImage,
  AppText,
  Avatar,
  Button,
  GlassSheet,
  IconButton,
  VerifiedBadge,
} from '@/components/ui';
import { CapsVideo } from '@/features/caps/components/CapsVideo';
import { useCapsRepost } from '@/features/caps/hooks/use-caps';
import type { CapsPost } from '@/features/caps/types';
import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { openInAppShare } from '@/features/share/in-app/share-store';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const count = (value: number) =>
  value > 999 ? `${(value / 1000).toFixed(1)}B` : String(value);

/**
 * Caps kartına dokununca açılan hızlı önizleme paneli.
 *
 * Detay sayfası yerine hafif bir özet gösterir: caps görseli, sahibi ve
 * "Caps'ime ekle" (repost) eylemi. Sahip satırına dokunmak profil sayfasına,
 * paylaş simgesi uygulama içi paylaşım seçicisini açar.
 */
export function CapsPreviewSheet({
  post,
  onClose,
}: {
  post: CapsPost | null;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const repost = useCapsRepost();

  const visible = Boolean(post);
  const imageUri = post
    ? publicMediaUrl('caps', post.thumb_path || post.image_path)
    : null;
  const videoUri =
    post?.media_type === 'video' && post.video_path
      ? publicMediaUrl('caps', post.video_path)
      : null;
  const aspect =
    post?.width && post?.height
      ? Math.min(1.6, Math.max(0.6, post.width / post.height))
      : 4 / 5;
  // GlassSheet yatay padding'i 18+18; geniş ekranlarda kartı sınırlı tut.
  const mediaWidth = Math.min(width - 36, 440);

  const authorName = post
    ? `${post.author_first_name ?? ''} ${post.author_last_name ?? ''}`.trim() ||
      `@${post.author_username}`
    : '';

  const addToMine = () => {
    if (!post) {
      return;
    }
    repost.mutate(post.id, {
      onSuccess: () => {
        haptics.success();
        onClose();
      },
      onError: (error) => Alert.alert('Eklenemedi', toMessage(error)),
    });
  };

  const share = () => {
    if (!post) {
      return;
    }
    haptics.tap();
    onClose();
    openInAppShare({ kind: 'caps', caps: post });
  };

  const openProfile = () => {
    if (!post) {
      return;
    }
    haptics.tap();
    onClose();
    router.push(`/profile/${post.author_username}` as never);
  };

  return (
    <GlassSheet visible={visible} onClose={onClose} title="Caps">
      {post ? (
        <View style={styles.body}>
          <View
            style={[
              styles.media,
              {
                width: mediaWidth,
                aspectRatio: aspect,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surfaceMuted,
                borderRadius: theme.radius.md,
              },
            ]}
          >
            {videoUri ? (
              <CapsVideo
                uri={videoUri}
                posterUri={imageUri}
                active={visible}
                style={StyleSheet.absoluteFill}
              />
            ) : imageUri ? (
              <AppImage
                source={{ uri: imageUri }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                recycleKey={post.id}
              />
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${authorName} profiline git`}
            onPress={openProfile}
            style={({ pressed }) => [
              styles.authorRow,
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Avatar
              uri={mediaPublicUrl('avatar', post.author_avatar_path)}
              name={authorName}
              size={40}
            />
            <View style={styles.authorText}>
              <View style={styles.authorNameRow}>
                <AppText variant="label" numberOfLines={1}>
                  {authorName}
                </AppText>
                {post.author_is_verified ? <VerifiedBadge size={13} /> : null}
              </View>
              <AppText variant="caption" color="textTertiary">
                @{post.author_username}
              </AppText>
            </View>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={theme.colors.textTertiary}
            />
          </Pressable>

          {post.caption ? (
            <AppText variant="body" numberOfLines={3}>
              {post.caption}
            </AppText>
          ) : null}

          <View style={styles.statsRow}>
            <View style={styles.stat}>
              <Ionicons name="heart" size={13} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary">
                {count(post.like_count)}
              </AppText>
            </View>
            <View style={styles.stat}>
              <Ionicons
                name="chatbubble-outline"
                size={12}
                color={theme.colors.textTertiary}
              />
              <AppText variant="caption" color="textTertiary">
                {count(post.comment_count)}
              </AppText>
            </View>
            <View style={styles.stat}>
              <Ionicons
                name="bookmark-outline"
                size={12}
                color={theme.colors.textTertiary}
              />
              <AppText variant="caption" color="textTertiary">
                {count(post.save_count)}
              </AppText>
            </View>
            <View style={styles.stat}>
              <Ionicons name="eye-outline" size={12} color={theme.colors.textTertiary} />
              <AppText variant="caption" color="textTertiary">
                {count(post.view_count)}
              </AppText>
            </View>
          </View>

          <View style={styles.actionRow}>
            {!post.is_mine ? (
              <View style={styles.addWrap}>
                <Button
                  label="Caps'ime ekle"
                  variant="primary"
                  size="md"
                  loading={repost.isPending}
                  onPress={addToMine}
                />
              </View>
            ) : null}
            <IconButton
              name="share-social-outline"
              accessibilityLabel="Caps’i paylaş"
              variant="surface"
              size={20}
              onPress={share}
            />
          </View>
        </View>
      ) : null}
    </GlassSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 10 },
  media: {
    alignSelf: 'center',
    maxWidth: '100%',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  authorText: { flex: 1, gap: 1 },
  authorNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statsRow: { flexDirection: 'row', gap: 14 },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  addWrap: { flex: 1 },
});
