import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';

import {
  ActionSheet,
  AppText,
  Avatar,
  Button,
  Screen,
  ScreenHeader,
  Skeleton,
  QuickRefreshControl,
} from '@/components/ui';
import { isWebOnlyRoute, notificationTarget } from '@/features/notifications/notification-target';
import {
  useDeleteNotifications,
  useMarkNotificationsRead,
  useNotificationRealtime,
  useNotifications,
  useUnreadNotifications,
} from '@/features/notifications/hooks/use-notifications';
import {
  currentPermission,
  registerForPush,
} from '@/features/notifications/push/push-registration';
import {
  notificationQueryKeys,
  type AppNotification,
  type NotificationKind,
} from '@/features/notifications/services/notifications-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { fetchProfileById } from '@/features/profile/services/social-service';
import { useFollowingIds, useToggleFollow } from '@/features/profile/hooks/use-follow';
import { useStartDirectConversation } from '@/features/messaging/hooks/use-chat';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

const ICONS: Record<NotificationKind, React.ComponentProps<typeof Ionicons>['name']> = {
  follow: 'person-add-outline',
  like: 'heart-outline',
  comment: 'chatbubble-outline',
  message: 'chatbubbles-outline',
  group_invite: 'people-outline',
  order: 'bag-check-outline',
  market_message: 'storefront-outline',
  support: 'headset-outline',
  security: 'shield-checkmark-outline',
  system: 'information-circle-outline',
  mention: 'at-outline',
  earthquake: 'pulse-outline',
  sports: 'football-outline',
  ride: 'car-outline',
  pharmacy: 'medkit-outline',
  admin_new_user: 'person-add-outline',
  admin_daily_signups: 'stats-chart-outline',
  new_member: 'sparkles-outline',
  new_member_digest: 'people-outline',
};

/** Sunucudan yeni bir tür gelirse simge boş kalmasın. */
function iconFor(kind: NotificationKind): React.ComponentProps<typeof Ionicons>['name'] {
  return ICONS[kind] ?? 'notifications-outline';
}

const COLORS: Partial<Record<NotificationKind, 'primary' | 'danger' | 'accent' | 'success'>> = {
  like: 'danger',
  message: 'primary',
  order: 'success',
  group_invite: 'accent',
  admin_new_user: 'accent',
  admin_daily_signups: 'accent',
  new_member: 'accent',
  new_member_digest: 'accent',
};

type Permission = Awaited<ReturnType<typeof currentPermission>>;

export default function NotificationsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  useNotificationRealtime();

  const notifications = useNotifications();
  const unread = useUnreadNotifications();
  const markRead = useMarkNotificationsRead();
  const remove = useDeleteNotifications();
  const { data: followingIds } = useFollowingIds();
  const toggleFollow = useToggleFollow();
  const startChat = useStartDirectConversation();
  const followingSet = new Set(followingIds ?? []);
  const [menuFor, setMenuFor] = useState<AppNotification | null>(null);

  // Ekran açıkken okunmamış bildirimler otomatik okundu sayılır; rozet de
  // PushBridge üzerinden sıfırlanır. Aynı sayı için ikinci kez denenmez ki
  // başarısız bir istek döngüye girmesin.
  const isFocused = useIsFocused();
  const unreadCount = unread.data ?? 0;
  const autoReadFor = useRef(0);
  const markAllRead = markRead.mutate;
  useEffect(() => {
    if (!isFocused || unreadCount === autoReadFor.current) {
      return;
    }
    autoReadFor.current = unreadCount;
    if (unreadCount > 0) {
      markAllRead(undefined);
    }
  }, [isFocused, unreadCount, markAllRead]);

  // Bildirim izni hiç istenmediyse bu ekran doğal karşılama noktasıdır.
  const [permission, setPermission] = useState<Permission>('undetermined');
  useEffect(() => {
    let alive = true;
    void currentPermission().then((value) => {
      if (alive) setPermission(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  const enablePush = async () => {
    haptics.tap();
    await registerForPush({ prompt: true });
    const next = await currentPermission();
    setPermission(next);
    if (next === 'granted') {
      await queryClient.invalidateQueries({ queryKey: notificationQueryKeys.prefs });
    }
  };

  const [bulkMenu, setBulkMenu] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  // Yönetim paneli hedefli bildirimler native uygulamada açılamaz; bu durumda
  // kullanıcıyı ana sayfaya savurmak yerine bilgi kartı gösterilir.
  const [adminTarget, setAdminTarget] = useState<AppNotification | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [openingProfile, setOpeningProfile] = useState(false);

  const items = notifications.data?.items ?? [];
  const hasUnread = Boolean(unread.data && unread.data > 0);

  const openMenu = (notification: AppNotification) => {
    haptics.tap();
    setMenuFor(notification);
  };

  const openNotification = useCallback(
    (notification: AppNotification) => {
      haptics.tap();
      setOpenError(null);
      if (!notification.read_at) {
        markRead.mutate([notification.id]);
      }
      const target = notificationTarget(notification);
      if (!target) {
        return;
      }
      if (Platform.OS !== 'web' && isWebOnlyRoute(target)) {
        setAdminTarget(notification);
        return;
      }
      router.push(target as never);
    },
    [markRead, router],
  );

  const openMemberChat = useCallback(
    (memberId: string) => {
      if (!memberId || startChat.isPending) return;
      haptics.tap();
      startChat.mutate(memberId, {
        onSuccess: ({ id }) => router.push(`/chat/${id}` as never),
      });
    },
    [router, startChat],
  );

  const toggleMemberFollow = useCallback(
    (notification: AppNotification) => {
      const memberId = notification.entity_id;
      if (!memberId || toggleFollow.isPending) return;
      haptics.tap();
      if (!notification.read_at) {
        markRead.mutate([notification.id]);
      }
      toggleFollow.mutate({ userId: memberId, follow: !followingSet.has(memberId) });
    },
    [followingSet, markRead, toggleFollow],
  );

  const openAdminProfile = useCallback(
    async (notification: AppNotification) => {
      setAdminTarget(null);
      if (notification.entity_type !== 'profile' || !notification.entity_id) {
        return;
      }
      setOpeningProfile(true);
      const result = await fetchProfileById(notification.entity_id);
      setOpeningProfile(false);
      if (result.ok && result.data?.username) {
        router.push(`/profile/${result.data.username}` as never);
        return;
      }
      setOpenError('Kayıt olan kullanıcının profili açılamadı.');
    },
    [router],
  );

  return (
    <Screen
      edges={['top', 'left', 'right']}
      scroll
      refreshControl={
        <QuickRefreshControl
          refreshing={notifications.isRefetching}
          onRefresh={() => void notifications.refetch()}
          tintColor={theme.colors.primary}
          colors={[theme.colors.primary]}
        />
      }
    >
      <ScreenHeader
        title="Bildirimler"
        subtitle={unread.data && unread.data > 0 ? `${unread.data} okunmamış` : 'Tümü okundu'}
        onBack={() => router.back()}
        right={
          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Bildirim ayarları"
              hitSlop={8}
              onPress={() => {
                haptics.tap();
                router.push('/notification-settings' as never);
              }}
              style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Ionicons name="settings-outline" size={20} color={theme.colors.text} />
            </Pressable>
            {items.length > 0 && hasUnread ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tümünü okundu işaretle"
                onPress={() => markRead.mutate(undefined)}
                style={({ pressed }) => [styles.markAll, { opacity: pressed ? 0.6 : 1 }]}
              >
                <AppText variant="label" color="primaryDeep">
                  Tümünü oku
                </AppText>
              </Pressable>
            ) : null}
            {items.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Bildirim seçenekleri"
                hitSlop={8}
                onPress={() => setBulkMenu(true)}
                style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="ellipsis-horizontal" size={20} color={theme.colors.text} />
              </Pressable>
            ) : null}
          </View>
        }
      />

      {permission === 'undetermined' ? (
        <View style={[styles.pushBanner, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="notifications-outline" size={18} color={theme.colors.primaryDeep} />
          <AppText variant="caption" color="textSecondary" style={styles.flex}>
            Bu cihazda anlık bildirimler kapalı. Beğeni, yorum ve mesajları kaçırmamak için aç.
          </AppText>
          <Button label="Aç" size="sm" onPress={() => void enablePush()} />
        </View>
      ) : null}

      {remove.isError ? (
        <View style={[styles.errorBar, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={styles.flex}>
            Bildirim silinemedi. Bağlantını kontrol edip tekrar dene.
          </AppText>
        </View>
      ) : null}

      {openError ? (
        <View style={[styles.errorBar, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={styles.flex}>
            {openError}
          </AppText>
        </View>
      ) : null}

      {notifications.isLoading ? (
        <View style={styles.skeletons}>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} height={66} radius={18} />
          ))}
        </View>
      ) : notifications.isError ? (
        <View style={styles.empty}>
          <Ionicons name="cloud-offline-outline" size={30} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Bildirimler yüklenemedi.
          </AppText>
          <Button
            label="Tekrar dene"
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => void notifications.refetch()}
          />
        </View>
      ) : items.length === 0 ? (
        <View style={styles.empty}>
          <View style={[styles.emptyIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="notifications-outline" size={26} color={theme.colors.primaryDeep} />
          </View>
          <AppText variant="h3" align="center">
            Bildirim yok
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            Yeni takipçi, beğeni, yorum ve siparişler burada görünecek. Sohbet mesajları Mesajlar
            sekmesinde listelenir.
          </AppText>
        </View>
      ) : (
        <View style={styles.list}>
          {items.map((notification) => {
            const name = notification.actor_username
              ? `${notification.actor_first_name ?? ''} ${notification.actor_last_name ?? ''}`.trim() ||
                notification.actor_username
              : null;
            const accentColor = theme.colors[COLORS[notification.kind] ?? 'primary'];
            const unreadItem = !notification.read_at;

            return (
              <Pressable
                key={notification.id}
                accessibilityRole="button"
                accessibilityLabel={notification.title}
                accessibilityHint="Seçenekler için basılı tutun"
                onPress={() => openNotification(notification)}
                onLongPress={() => openMenu(notification)}
                style={({ pressed }) => [
                  styles.row,
                  {
                    backgroundColor: unreadItem ? theme.colors.primarySoft : theme.colors.surface,
                    borderColor: theme.colors.border,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                {notification.actor_avatar_path ? (
                  <Avatar
                    uri={mediaPublicUrl('avatar', notification.actor_avatar_path)}
                    name={name ?? undefined}
                    size={42}
                  />
                ) : (
                  <View style={[styles.icon, { backgroundColor: theme.colors.surfaceMuted }]}>
                    <Ionicons name={iconFor(notification.kind)} size={19} color={accentColor} />
                  </View>
                )}

                <View style={styles.rowText}>
                  <AppText variant="bodyStrong" numberOfLines={2}>
                    {notification.title}
                  </AppText>
                  {notification.body ? (
                    <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                      {notification.body}
                    </AppText>
                  ) : null}
                  <AppText variant="caption" color="textTertiary">
                    {formatRelativeTr(notification.created_at)}
                  </AppText>

                  {notification.kind === 'new_member' && notification.entity_id ? (
                    <View style={styles.memberActions}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Profilini aç"
                        onPress={() => openNotification(notification)}
                        style={({ pressed }) => [
                          styles.memberAction,
                          {
                            backgroundColor: theme.colors.primarySoft,
                            opacity: pressed ? 0.7 : 1,
                          },
                        ]}
                      >
                        <Ionicons
                          name="person-outline"
                          size={13}
                          color={theme.colors.primaryDeep}
                        />
                        <AppText variant="caption" color="primaryDeep">
                          Profili gör
                        </AppText>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Mesaj gönder"
                        disabled={startChat.isPending}
                        onPress={() => openMemberChat(notification.entity_id as string)}
                        style={({ pressed }) => [
                          styles.memberAction,
                          {
                            backgroundColor: theme.colors.surfaceMuted,
                            opacity: pressed || startChat.isPending ? 0.6 : 1,
                          },
                        ]}
                      >
                        <Ionicons
                          name="chatbubble-outline"
                          size={13}
                          color={theme.colors.text}
                        />
                        <AppText variant="caption" color="text">
                          Mesaj
                        </AppText>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          followingSet.has(notification.entity_id)
                            ? 'Takibi bırak'
                            : 'Takip et'
                        }
                        disabled={toggleFollow.isPending}
                        onPress={() => toggleMemberFollow(notification)}
                        style={({ pressed }) => [
                          styles.memberAction,
                          {
                            backgroundColor: theme.colors.surfaceMuted,
                            borderColor: theme.colors.border,
                            borderWidth: StyleSheet.hairlineWidth,
                            opacity: pressed || toggleFollow.isPending ? 0.6 : 1,
                          },
                        ]}
                      >
                        <Ionicons
                          name={
                            followingSet.has(notification.entity_id)
                              ? 'checkmark'
                              : 'person-add-outline'
                          }
                          size={13}
                          color={theme.colors.text}
                        />
                        <AppText variant="caption" color="text">
                          {followingSet.has(notification.entity_id)
                            ? 'Takiptesin'
                            : 'Takip et'}
                        </AppText>
                      </Pressable>
                    </View>
                  ) : null}

                  {notification.kind === 'earthquake' ? (
                    <View style={styles.memberActions}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Deprem bildirimlerini kapat"
                        onPress={() => {
                          haptics.tap();
                          if (!notification.read_at) {
                            markRead.mutate([notification.id]);
                          }
                          router.push('/deprem/bildirimler' as never);
                        }}
                        style={({ pressed }) => [
                          styles.memberAction,
                          {
                            backgroundColor: theme.colors.surfaceMuted,
                            borderColor: theme.colors.border,
                            borderWidth: StyleSheet.hairlineWidth,
                            opacity: pressed ? 0.6 : 1,
                          },
                        ]}
                      >
                        <Ionicons
                          name="notifications-off-outline"
                          size={13}
                          color={theme.colors.text}
                        />
                        <AppText variant="caption" color="text">
                          Bildirimleri kapat
                        </AppText>
                      </Pressable>
                    </View>
                  ) : null}
                </View>

                {unreadItem ? (
                  <View style={[styles.unreadDot, { backgroundColor: theme.colors.primary }]} />
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Bildirim seçenekleri"
                  hitSlop={6}
                  onPress={() => openMenu(notification)}
                  style={({ pressed }) => [styles.rowMenu, { opacity: pressed ? 0.5 : 1 }]}
                >
                  <Ionicons
                    name="ellipsis-horizontal"
                    size={18}
                    color={theme.colors.textTertiary}
                  />
                </Pressable>
              </Pressable>
            );
          })}
        </View>
      )}

      {markRead.isPending || remove.isPending || openingProfile ? (
        <ActivityIndicator color={theme.colors.primary} style={styles.busy} />
      ) : null}

      <ActionSheet
        visible={menuFor !== null}
        title={menuFor?.title}
        items={[
          ...(menuFor && !menuFor.read_at
            ? [{ key: 'read', label: 'Okundu işaretle', icon: 'checkmark-done-outline' as const }]
            : []),
          ...(menuFor?.kind === 'earthquake'
            ? [{ key: 'mute-earthquake', label: 'Deprem bildirimlerini kapat', icon: 'notifications-off-outline' as const }]
            : []),
          { key: 'delete', label: 'Bildirimi sil', icon: 'trash-outline', destructive: true },
        ]}
        onClose={() => setMenuFor(null)}
        onSelect={(key) => {
          const target = menuFor;
          setMenuFor(null);
          if (!target) return;
          if (key === 'read') {
            markRead.mutate([target.id]);
          } else if (key === 'mute-earthquake') {
            router.push('/deprem/bildirimler' as never);
          } else if (key === 'delete') {
            haptics.tap();
            remove.mutate([target.id]);
          }
        }}
      />

      <ActionSheet
        visible={bulkMenu}
        title="Bildirimler"
        items={[
          ...(hasUnread
            ? [
                {
                  key: 'read-all',
                  label: 'Tümünü okundu işaretle',
                  icon: 'checkmark-done-outline' as const,
                },
              ]
            : []),
          {
            key: 'delete-all',
            label: 'Tüm bildirimleri sil',
            icon: 'trash-outline',
            destructive: true,
          },
        ]}
        onClose={() => setBulkMenu(false)}
        onSelect={(key) => {
          setBulkMenu(false);
          if (key === 'read-all') {
            markRead.mutate(undefined);
          } else if (key === 'delete-all') {
            setConfirmClear(true);
          }
        }}
      />

      <ActionSheet
        visible={confirmClear}
        title="Tüm bildirimler silinsin mi?"
        message="Bu işlem geri alınamaz."
        items={[{ key: 'confirm', label: 'Tümünü sil', icon: 'trash-outline', destructive: true }]}
        onClose={() => setConfirmClear(false)}
        onSelect={() => {
          setConfirmClear(false);
          haptics.tap();
          remove.mutate(undefined);
        }}
      />
      <ActionSheet
        visible={adminTarget !== null}
        title={adminTarget?.title}
        message={
          adminTarget
            ? [adminTarget.body, 'Bu bildirimin yönetim ekranı yalnızca web panelinde açılır.']
                .filter(Boolean)
                .join('\n\n')
            : undefined
        }
        cancelLabel="Kapat"
        items={
          adminTarget?.entity_type === 'profile' && adminTarget.entity_id
            ? [{ key: 'profile', label: 'Kullanıcı profilini aç', icon: 'person-outline' as const }]
            : []
        }
        onClose={() => setAdminTarget(null)}
        onSelect={(key) => {
          const target = adminTarget;
          if (!target) return;
          if (key === 'profile') {
            haptics.tap();
            void openAdminProfile(target);
          }
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  markAll: { paddingHorizontal: 8, paddingVertical: 6 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  iconButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  rowMenu: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  pushBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    marginTop: 8,
  },
  errorBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    marginTop: 6,
  },
  flex: { flex: 1 },
  list: { gap: 8, paddingTop: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  unreadDot: { width: 8, height: 8, borderRadius: 4 },
  memberActions: { flexDirection: 'row', gap: 6, marginTop: 6 },
  memberAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  empty: { paddingVertical: 46, alignItems: 'center', gap: 9 },
  emptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skeletons: { gap: 9, paddingTop: 8 },
  busy: { paddingVertical: 16 },
});
