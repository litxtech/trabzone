import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import {
  ProfilePreviewSheet,
  type ProfilePreviewSheetHandle,
} from '@/features/profile/components/ProfilePreviewSheet';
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
  onNavigate?: (action?: () => void) => void;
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

/** Modal içi katmanlara geri tuşunu iletmek için ebeveynin kullandığı kanal. */
export type StoryViewersSheetHandle = {
  /** En üstteki katmanı (önizleme › liste) kapatır. */
  handleBack: () => boolean;
};

/** Hikâyeyi görüntüleyenler — yukarı kaydırmayla açılan liste (yalnızca kendi hikâyesi). */
export const StoryViewersSheet = forwardRef<StoryViewersSheetHandle, Props>(
function StoryViewersSheet({
  storyId,
  visible,
  onClose,
  embedded = false,
  onNavigate,
}: Props, ref) {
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
  const previewRef = useRef<ProfilePreviewSheetHandle>(null);

  // Geri tuşu katman katman iner: önizleme açıkken önce onun iç katmanları
  // (video/avatar görüntüleyici, sonra kart), yoksa liste kapanır.
  const handleBack = () => {
    if (preview) {
      if (previewRef.current?.handleBack()) {
        return true;
      }
      setPreview(null);
      return true;
    }
    onClose();
    return true;
  };
  useImperativeHandle(ref, () => ({ handleBack }));

  const closeAllAndNavigate = (navigate: () => void) => {
    setPreview(null);
    onClose();
    if (onNavigate) {
      onNavigate(navigate);
    } else {
      navigate();
    }
  };

  // Satıra dokununca sayfa değiştirilmez; profil önizleme kartı listenin
  // üstünde açılır — kapanınca liste olduğu yerde durur (akış flaşı yok).
  const openPreview = (viewer: { user_id: string; username: string }) => {
    if (!viewer.username) {
      return;
    }
    haptics.tap();
    setPreview({ userId: viewer.user_id, username: viewer.username });
  };

  const items = viewers.data ?? [];

  const renderItem = ({ item }: { item: (typeof items)[number] }) => {
    const name = displayName(item);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={() => openPreview(item)}
        onPressIn={() => prefetchProfileView(queryClient, item.username)}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
      >
        <Avatar
          uri={mediaPublicUrl('avatar', item.avatar_path)}
          name={name}
          size={44}
          recycleKey={item.user_id}
        />
        <View style={styles.rowText}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.nameText}>
              {name}
            </AppText>
            {item.liked ? (
              <Ionicons name="heart" size={12} color="#FF4D6D" />
            ) : null}
            {item.replied ? (
              <Ionicons name="chatbubble-ellipses" size={12} color={theme.colors.primary} />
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
      ref={previewRef}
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
      onRequestClose={() => {
        handleBack();
      }}
    >
      {sheet}
      {previewOverlay}
    </Modal>
  );
});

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
  list: { paddingHorizontal: 8, paddingTop: 4, paddingBottom: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 8,
    gap: 12,
  },
  rowText: { flex: 1, minWidth: 0, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nameText: { flexShrink: 1 },
  state: { alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 40 },
});
