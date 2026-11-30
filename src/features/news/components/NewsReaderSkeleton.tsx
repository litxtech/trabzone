import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { publicMediaUrl } from '@/features/media/media-service';
import { newsCategoryPalette, newsFormatLabel } from '@/features/news/category-theme';
import { NewsImageFrame } from '@/features/news/components/NewsImageFrame';
import type { FeedPost } from '@/features/feed/services/feed-service';
import { previewText, resolveNewsMeta } from '@/features/feed/utils/post-news-meta';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Haber okuyucu iskeleti.
 *
 * Okuyucu ekranı `news_post_detail` yanıtını beklerken boş ekran/spinner yerine
 * akıştan zaten bilinen içerik gösterilir: başlık, spot, kategori, görsel.
 * Ağ yanıtı geldiğinde aynı düzenin üzerine gövde yerleştiği için ekran
 * "açılmış" hissi verir; ikinci bir yükleme karesi oluşmaz.
 */
export function NewsReaderSkeleton({
  postId,
  cachedPost,
  onBack,
}: {
  postId: string;
  cachedPost?: FeedPost | null;
  onBack: () => void;
}) {
  const { theme } = useTheme();
  const meta = cachedPost ? resolveNewsMeta(cachedPost) : null;
  const preview = meta ? previewText(meta) : null;
  const palette = newsCategoryPalette(meta?.category_slug ?? null);
  const hero = cachedPost?.media?.[0] ?? null;
  const heroUri = hero ? publicMediaUrl('posts', hero.storage_path) : null;
  const formatLabel = meta ? newsFormatLabel(meta.body_format ?? null) : null;

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      scroll
      contentContainerStyle={[styles.content, styles.reader]}
    >
      <ScreenHeader title={meta?.category_name ?? 'Haber'} onBack={onBack} />

      <View style={styles.chipRow}>
        {meta?.category_name ? (
          <View style={[styles.chip, { backgroundColor: palette.soft }]}>
            <AppText variant="caption" color={palette.accent}>
              {meta.category_name}
            </AppText>
          </View>
        ) : null}
        {meta?.district ? (
          <View style={[styles.chip, styles.chipNeutral, { borderColor: theme.colors.border }]}>
            <Ionicons name="location-outline" size={11} color={theme.colors.textSecondary} />
            <AppText variant="caption" color="textSecondary">
              {meta.district}
            </AppText>
          </View>
        ) : null}
        {formatLabel ? (
          <AppText variant="caption" color="textTertiary">
            {formatLabel}
          </AppText>
        ) : null}
      </View>

      {meta?.title ? (
        <AppText variant="h1" style={styles.title}>
          {meta.title}
        </AppText>
      ) : (
        <View style={styles.titleSkeleton}>
          <Skeleton height={26} width="92%" radius={6} />
          <Skeleton height={26} width="64%" radius={6} />
        </View>
      )}

      {preview ? (
        <AppText variant="body" color="textSecondary" style={styles.summary}>
          {preview}
        </AppText>
      ) : (
        <View style={styles.summarySkeleton}>
          <Skeleton height={13} width="100%" />
          <Skeleton height={13} width="94%" />
          <Skeleton height={13} width="72%" />
        </View>
      )}

      {heroUri ? (
        <NewsImageFrame
          uri={heroUri}
          width={hero?.width ?? null}
          height={hero?.height ?? null}
          fit="contain"
          maxHeight={420}
          radius={theme.radius.lg}
          recycleKey={`reader-skeleton-${postId}`}
        />
      ) : null}

      {/* Gövde iskeleti: okuma satırlarıyla aynı ritimde, gerçek metinle
          değiştiğinde düzen zıplamaz. */}
      <View style={styles.body}>
        {[1, 0.96, 0.9, 1, 0.82, 0.94, 0.66].map((width, index) => (
          <Skeleton key={index} height={13} width={`${Math.round(width * 100)}%`} />
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, paddingBottom: 40 },
  reader: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  chipRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  chipNeutral: { borderWidth: StyleSheet.hairlineWidth, backgroundColor: 'transparent' },
  title: { letterSpacing: -0.5 },
  titleSkeleton: { gap: 8 },
  summary: { fontSize: 16, lineHeight: 25 },
  summarySkeleton: { gap: 8 },
  body: { gap: 10, paddingTop: 4 },
});
