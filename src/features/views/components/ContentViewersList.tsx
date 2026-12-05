import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import type { ContentViewer, ViewContentType } from '../types';
import { useContentViewers } from '../use-content-views';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

type Props = {
  type: ViewContentType;
  id: string | null;
  /** Listeye eklenecek üst sınır; sunucu en fazla 200 döndürür. */
  limit?: number;
  enabled?: boolean;
};

function displayName(viewer: ContentViewer) {
  return (
    [viewer.first_name, viewer.last_name].filter(Boolean).join(' ').trim() ||
    (viewer.username ? `@${viewer.username}` : 'Kullanıcı')
  );
}

/**
 * İçeriği görüntüleyen hesapların listesi — yalnızca `report.view`
 * yetkisine sahip yöneticiler için. Moderasyon drawer'larına ve
 * ContentStatsSheet'e gömülebilir; kendi başına modal açmaz.
 */
export function ContentViewersList({ type, id, limit = 60, enabled = true }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const viewers = useContentViewers(type, id, enabled && Boolean(id), limit);

  const openProfile = (viewer: ContentViewer) => {
    haptics.tap();
    if (viewer.username) {
      router.push(`/profile/${viewer.username}` as never);
    }
  };

  const items = viewers.data?.items ?? [];

  if (viewers.isLoading) {
    return (
      <View style={styles.state}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  if (viewers.isError) {
    return (
      <View style={styles.state}>
        <Ionicons name="alert-circle-outline" size={18} color={theme.colors.danger} />
        <AppText variant="caption" color="textSecondary">
          Görüntüleyenler yüklenemedi — yetki veya bağlantı sorunu olabilir.
        </AppText>
      </View>
    );
  }

  if (items.length === 0) {
    return (
      <View style={styles.state}>
        <Ionicons name="eye-outline" size={18} color={theme.colors.textTertiary} />
        <AppText variant="caption" color="textTertiary">
          Henüz kayıtlı görüntüleyen yok.
        </AppText>
      </View>
    );
  }

  return (
    <View style={styles.list}>
      {items.map((item) => {
        const name = displayName(item);
        const suspended = item.account_status && item.account_status !== 'active';
        return (
          <Pressable
            key={item.user_id}
            accessibilityRole="button"
            accessibilityLabel={`${name} profilini aç`}
            onPress={() => openProfile(item)}
            style={({ pressed }) => [
              styles.row,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <Avatar
              uri={mediaPublicUrl('avatar', item.avatar_path)}
              name={name}
              size={40}
              recycleKey={item.user_id}
            />
            <View style={styles.rowText}>
              <View style={styles.nameRow}>
                <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
                  {name}
                  {item.is_self ? ' (siz)' : ''}
                </AppText>
                {item.is_verified ? (
                  <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
                ) : null}
              </View>
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {item.username ? `@${item.username}` : ''}
                {suspended ? ' · hesap kısıtlı' : ''}
              </AppText>
            </View>
            <AppText variant="caption" color="textTertiary">
              {formatRelativeTr(item.viewed_at)}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 7,
    paddingHorizontal: 10,
    gap: 10,
  },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  flex: { flex: 1 },
  state: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 18,
  },
});
