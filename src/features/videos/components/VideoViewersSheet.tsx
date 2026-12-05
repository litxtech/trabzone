import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { PremiumSheet } from '@/features/overlay/PremiumSheet';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { useVideoViewers } from '../hooks/use-videos';
import type { VideoViewer } from '../services/video-service';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

type Props = {
  videoId: string | null;
  visible: boolean;
  onClose: () => void;
};

function displayName(viewer: VideoViewer) {
  return (
    [viewer.first_name, viewer.last_name].filter(Boolean).join(' ').trim() ||
    (viewer.username ? `@${viewer.username}` : 'Kullanıcı')
  );
}

/** Videoyu izleyenler — yalnızca video sahibine açık (story izleyenleriyle aynı). */
export function VideoViewersSheet({ videoId, visible, onClose }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const viewers = useVideoViewers(visible ? videoId : null, visible);

  const openProfile = (viewer: VideoViewer) => {
    haptics.tap();
    if (viewer.username) {
      onClose();
      router.push(`/profile/${viewer.username}` as never);
    }
  };

  const items = viewers.data ?? [];

  const renderItem = ({ item }: { item: VideoViewer }) => {
    const name = displayName(item);
    return (
      <Pressable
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
          size={44}
          recycleKey={item.user_id}
        />
        <View style={styles.rowText}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
              {name}
            </AppText>
            {item.is_verified ? (
              <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
            ) : null}
          </View>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {item.username ? `@${item.username}` : ''}
          </AppText>
        </View>
        <AppText variant="caption" color="textTertiary">
          {formatRelativeTr(item.viewed_at)}
        </AppText>
      </Pressable>
    );
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={onClose}
    >
      <PremiumSheet
        onClose={onClose}
        open={visible}
        collapsedRatio={0.5}
        expandedRatio={0.9}
        surfaceColor={theme.scheme === 'dark' ? 'rgba(20,28,48,0.97)' : 'rgba(255,255,255,0.98)'}
        borderColor={theme.colors.border}
        grabberColor={theme.colors.borderStrong}
        backdropColor="rgba(3, 7, 14, 0.58)"
        headerAccessibilityLabel="İzleyenler kartını büyüt, küçült veya kapat"
        header={
          <View style={styles.header}>
            <View style={styles.headerText}>
              <AppText variant="title" numberOfLines={1}>
                İzleyenler
              </AppText>
              {viewers.data ? (
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {items.length === 1 ? '1 kişi' : `${items.length} kişi`}
                </AppText>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kapat"
              hitSlop={10}
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: theme.colors.surfaceMuted }]}
            >
              <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
            </Pressable>
          </View>
        }
      >
        {viewers.isLoading ? (
          <View style={styles.state}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        ) : viewers.isError ? (
          <Pressable
            onPress={() => void viewers.refetch()}
            accessibilityRole="button"
            accessibilityLabel="İzleyenleri yeniden yükle"
            style={styles.state}
          >
            <Ionicons name="alert-circle-outline" size={22} color={theme.colors.danger} />
            <AppText variant="caption" color="textSecondary">
              Yüklenemedi — tekrar dene
            </AppText>
          </Pressable>
        ) : items.length === 0 ? (
          <View style={styles.state}>
            <Ionicons name="eye-outline" size={22} color={theme.colors.borderStrong} />
            <AppText variant="caption" color="textSecondary">
              Henüz izleyen yok
            </AppText>
          </View>
        ) : (
          <FlatList
            data={items}
            keyExtractor={(item) => item.user_id}
            renderItem={renderItem}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
          />
        )}
      </PremiumSheet>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  headerText: { flex: 1, minWidth: 0, gap: 1 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 24, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 12,
  },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  flex: { flex: 1 },
  state: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 40 },
});
