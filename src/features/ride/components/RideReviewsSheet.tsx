import Ionicons from '@expo/vector-icons/Ionicons';
import { FlatList, StyleSheet, View } from 'react-native';

import { AppText, Avatar, GlassSheet } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';

import { useReviews } from '../hooks/use-ride';
import type { RideReview } from '../types';
import { formatShortDate } from '../utils/format';

const ROLE_LABEL: Record<RideReview['author_role'], string> = {
  driver: 'Sürücü',
  passenger: 'Yolcu',
};

function Stars({ rating, size = 13 }: { rating: number; size?: number }) {
  const { theme } = useTheme();
  return (
    <View style={styles.stars}>
      {[1, 2, 3, 4, 5].map((value) => (
        <Ionicons
          key={value}
          name={value <= Math.round(rating) ? 'star' : 'star-outline'}
          size={size}
          color={value <= Math.round(rating) ? theme.colors.warning : theme.colors.textTertiary}
        />
      ))}
    </View>
  );
}

export function RideReviewsSheet({
  userId,
  subjectName,
  visible,
  onClose,
}: {
  userId: string | null;
  subjectName?: string;
  visible: boolean;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const reviews = useReviews(visible ? userId : null);
  const summary = reviews.data?.summary ?? null;
  const items = reviews.data?.items ?? [];

  return (
    <GlassSheet
      visible={visible}
      onClose={onClose}
      title="Değerlendirmeler"
      subtitle={subjectName ? `${subjectName} hakkındaki yorumlar` : undefined}
    >
      {summary ? (
        <View style={[styles.summary, { borderColor: theme.colors.border }]}>
          <View style={styles.summaryScore}>
            <AppText variant="h2">{summary.rating_avg?.toFixed(1) ?? '—'}</AppText>
            <Stars rating={summary.rating_avg ?? 0} />
          </View>
          <View style={styles.summaryMeta}>
            <AppText variant="caption" color="textSecondary">
              {summary.review_count} değerlendirme
            </AppText>
            <AppText variant="caption" color="textTertiary">
              {summary.completed_trips ?? 0} tamamlanmış yolculuk
            </AppText>
          </View>
        </View>
      ) : null}

      {reviews.isLoading ? (
        <AppText variant="body" color="textSecondary" style={styles.stateText}>
          Değerlendirmeler yükleniyor…
        </AppText>
      ) : items.length === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="star-half-outline" size={26} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textSecondary" style={styles.stateText}>
            Henüz değerlendirme yok. Tamamlanan yolculuklar sonrası yorumlar burada görünür.
          </AppText>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          style={styles.list}
          renderItem={({ item }) => (
            <View style={[styles.item, { borderColor: theme.colors.divider }]}>
              <Avatar
                size={34}
                uri={mediaPublicUrl('avatar', item.author_avatar_path)}
                name={item.author_first_name ?? item.author_username}
              />
              <View style={styles.itemBody}>
                <View style={styles.itemHead}>
                  <AppText variant="bodyStrong" numberOfLines={1} style={styles.itemName}>
                    {item.author_first_name ?? `@${item.author_username}`}
                  </AppText>
                  <View
                    style={[styles.roleChip, { backgroundColor: theme.colors.surfaceMuted }]}
                  >
                    <AppText variant="caption" color="textSecondary" style={styles.roleText}>
                      {ROLE_LABEL[item.author_role]}
                    </AppText>
                  </View>
                </View>
                <View style={styles.itemMeta}>
                  <Stars rating={item.rating} size={11} />
                  <AppText variant="caption" color="textTertiary">
                    {formatShortDate(item.created_at)}
                  </AppText>
                </View>
                {item.comment ? (
                  <AppText variant="body" color="textSecondary" style={styles.comment}>
                    {item.comment}
                  </AppText>
                ) : null}
              </View>
            </View>
          )}
        />
      )}
    </GlassSheet>
  );
}

const styles = StyleSheet.create({
  stars: { flexDirection: 'row', gap: 2 },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  summaryScore: { alignItems: 'center', gap: 3, minWidth: 56 },
  summaryMeta: { flex: 1, gap: 2 },
  list: { maxHeight: 380 },
  item: {
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  itemBody: { flex: 1, minWidth: 0, gap: 3 },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  itemName: { flexShrink: 1 },
  roleChip: { borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  roleText: { fontSize: 9, fontWeight: '600' },
  itemMeta: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  comment: { lineHeight: 19 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 18 },
  stateText: { textAlign: 'center' },
});
