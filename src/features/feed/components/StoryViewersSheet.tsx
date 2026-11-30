import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { ProfilePreviewSheet } from '@/features/profile/components/ProfilePreviewSheet';
import { prefetchProfileView } from '@/features/profile/hooks/use-profile-view';
import { PremiumSheet } from '@/features/overlay/PremiumSheet';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

import { useStoryViewers } from '../hooks/use-stories';

type Props = {
  storyId: string | null;
  visible: boolean;
  onClose: () => void;
  /**
   * StoryViewer gibi zaten bir Modal içinde yaşarken true verilir:
   * RN'de aynı anda tek Modal açılabildiği için ikinci Modal yerine
   * sheet doğrudan mevcut pencerenin içine gömülür.
   */
  embedded?: boolean;
  /** Profil gibi başka bir ekrana geçerken çağrılır (hikâye modalını kapatmak için). */
  onNavigate?: () => void;
};

function displayName(viewer: {
  username: string;
  first_name: string | null;
  last_name: string | null;
}) {
  return (
    [viewer.first_name, viewer.last_name].filter(Boolean).join(' ').trim() ||
    (viewer.username ? `@${viewer.username}` : 'Kullanıcı')
  );
}

/** Hikâyeyi görüntüleyenler — yukarı kaydırmayla açılan liste (yalnızca kendi hikâyesi). */
export function StoryViewersSheet({
  storyId,
  visible,
  onClose,
  embedded = false,
  onNavigate,
}: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const viewers = useStoryViewers(visible ? storyId : null);
  // Avatar'a dokununca liste kapanmaz; profil kartı üstte açılır ve
  // kapatılınca görüntüleyenler listesi olduğu yerden görünür.
  const [preview, setPreview] = useState<{
    userId: string;
    username: string | null;
  } | null>(null);

  const openProfile = (viewer: { user_id: string; username: string }) => {
    haptics.tap();
    setPreview({ userId: viewer.user_id, username: viewer.username || null });
  };

  // "Mesaj Gönder" tam sayfaya gider: önce önizleme ve görüntüleyenler
  // katmanları, sonra hikâye modalı kapanır.
  const closeAllAndNavigate = (navigate: () => void) => {
    setPreview(null);
    onClose();
    onNavigate?.();
    navigate();
  };

  const items = viewers.data ?? [];

  const renderItem = ({ item }: { item: (typeof items)[number] }) => {
    const name = displayName(item);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={() => openProfile(item)}
        onPressIn={() => prefetchProfileView(queryClient, item.username)}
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
          <AppText variant="bodyStrong" numberOfLines={1}>
            {name}
          </AppText>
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

  const sheet = (
    <PremiumSheet
      onClose={onClose}
      open={visible}
        collapsedRatio={0.5}
        expandedRatio={0.9}
        surfaceColor={theme.scheme === 'dark' ? 'rgba(20,28,48,0.97)' : 'rgba(255,255,255,0.98)'}
        borderColor={theme.colors.border}
        grabberColor={theme.colors.borderStrong}
        backdropColor="rgba(3, 7, 14, 0.58)"
        headerAccessibilityLabel="Görüntüleyenler kartını büyüt, küçült veya kapat"
        header={
          <View style={styles.header}>
            <View style={styles.headerText}>
              <AppText variant="title" numberOfLines={1}>
                Görüntüleyenler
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
            accessibilityLabel="Görüntüleyenleri yeniden yükle"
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
              Henüz görüntüleme yok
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
  );

  const previewOverlay = preview ? (
    <ProfilePreviewSheet
      visible
      userId={preview.userId}
      username={preview.username}
      onClose={() => setPreview(null)}
      onOpenChat={(conversationId) =>
        closeAllAndNavigate(() => router.push(`/chat/${conversationId}` as never))
      }
    />
  ) : null;

  if (embedded) {
    // Zaten bir Modal penceresinin içinde: RN aynı anda tek Modal açabildiği
    // için sheet mutlak konumlu bir katman olarak gömülür. Profil önizlemesi
    // listenin ÜSTÜNE çizilir; kapanınca liste state'i korunmuş olur.
    return visible ? (
      <View style={StyleSheet.absoluteFill}>
        {sheet}
        {previewOverlay}
      </View>
    ) : null;
  }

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
      {sheet}
      {previewOverlay}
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
  state: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 40 },
});
