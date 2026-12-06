import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  SectionList,
  StyleSheet,
  View,
} from 'react-native';

import {
  ActionSheet,
  AppText,
  Avatar,
  QuickRefreshControl,
  Screen,
  ScreenHeader,
  Skeleton,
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
import { useRespondFriendRequest } from '@/features/profile/hooks/use-friend-requests';
import { useStartDirectConversation } from '@/features/messaging/hooks/use-chat';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

type FilterTab = 'all' | 'requests' | 'interactions' | 'system';

type KindMeta = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  badgeBg: string;
  badgeIconColor: string;
};

const KIND_METAS: Record<NotificationKind, KindMeta> = {
  follow: { icon: 'person-add', badgeBg: '#3B82F6', badgeIconColor: '#FFFFFF' },
  like: { icon: 'heart', badgeBg: '#EF4444', badgeIconColor: '#FFFFFF' },
  comment: { icon: 'chatbubble', badgeBg: '#10B981', badgeIconColor: '#FFFFFF' },
  message: { icon: 'chatbubbles', badgeBg: '#3B82F6', badgeIconColor: '#FFFFFF' },
  group_invite: { icon: 'people', badgeBg: '#8B5CF6', badgeIconColor: '#FFFFFF' },
  order: { icon: 'bag-check', badgeBg: '#10B981', badgeIconColor: '#FFFFFF' },
  market_message: { icon: 'storefront', badgeBg: '#F59E0B', badgeIconColor: '#FFFFFF' },
  support: { icon: 'headset', badgeBg: '#6366F1', badgeIconColor: '#FFFFFF' },
  security: { icon: 'shield-checkmark', badgeBg: '#F59E0B', badgeIconColor: '#FFFFFF' },
  system: { icon: 'information', badgeBg: '#64748B', badgeIconColor: '#FFFFFF' },
  mention: { icon: 'at', badgeBg: '#EC4899', badgeIconColor: '#FFFFFF' },
  earthquake: { icon: 'pulse', badgeBg: '#EF4444', badgeIconColor: '#FFFFFF' },
  ride: { icon: 'car', badgeBg: '#06B6D4', badgeIconColor: '#FFFFFF' },
  pharmacy: { icon: 'medkit', badgeBg: '#10B981', badgeIconColor: '#FFFFFF' },
  admin_new_user: { icon: 'person-add', badgeBg: '#8B5CF6', badgeIconColor: '#FFFFFF' },
  admin_daily_signups: { icon: 'stats-chart', badgeBg: '#8B5CF6', badgeIconColor: '#FFFFFF' },
  new_member: { icon: 'sparkles', badgeBg: '#F59E0B', badgeIconColor: '#FFFFFF' },
  new_member_digest: { icon: 'people', badgeBg: '#8B5CF6', badgeIconColor: '#FFFFFF' },
  community: { icon: 'chatbubbles', badgeBg: '#3B82F6', badgeIconColor: '#FFFFFF' },
  community_post: { icon: 'megaphone', badgeBg: '#F59E0B', badgeIconColor: '#FFFFFF' },
  konsey_join: { icon: 'people', badgeBg: '#8B5CF6', badgeIconColor: '#FFFFFF' },
  konsey_hot: { icon: 'flame', badgeBg: '#EF4444', badgeIconColor: '#FFFFFF' },
  help: { icon: 'heart-half', badgeBg: '#0EA5E9', badgeIconColor: '#FFFFFF' },
};

function metaForKind(kind: NotificationKind): KindMeta {
  return (
    KIND_METAS[kind] ?? {
      icon: 'notifications',
      badgeBg: '#64748B',
      badgeIconColor: '#FFFFFF',
    }
  );
}

function getTimeGroup(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 'Önceki';
  const now = new Date();
  const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays <= 0) return 'Bugün';
  if (diffDays === 1) return 'Dün';
  if (diffDays <= 7) return 'Bu hafta';
  if (diffDays <= 30) return 'Bu ay';
  return 'Daha önce';
}

type Permission = Awaited<ReturnType<typeof currentPermission>>;

export default function NotificationsScreen() {
  return (
    <FeatureGate feature="module.notifications" title="Bildirimler">
      <NotificationsScreenInner />
    </FeatureGate>
  );
}

function NotificationsScreenInner() {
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
  const respondRequest = useRespondFriendRequest();
  const startChat = useStartDirectConversation();

  const followingSet = useMemo(() => new Set(followingIds ?? []), [followingIds]);
  const [menuFor, setMenuFor] = useState<AppNotification | null>(null);
  const [activeTab, setActiveTab] = useState<FilterTab>('all');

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
  const [adminTarget, setAdminTarget] = useState<AppNotification | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);

  const rawItems = useMemo(
    () => notifications.data?.items ?? [],
    [notifications.data?.items],
  );
  const hasUnread = Boolean(unread.data && unread.data > 0);

  // Tab filtreleme
  const filteredItems = useMemo(() => {
    if (activeTab === 'all') return rawItems;
    if (activeTab === 'requests') {
      return rawItems.filter(
        (n) =>
          n.entity_type === 'friend_request' ||
          n.kind === 'follow' ||
          n.kind === 'new_member' ||
          n.kind === 'group_invite',
      );
    }
    if (activeTab === 'interactions') {
      return rawItems.filter(
        (n) =>
          n.kind === 'like' ||
          n.kind === 'comment' ||
          n.kind === 'mention' ||
          n.kind === 'community_post',
      );
    }
    if (activeTab === 'system') {
      return rawItems.filter(
        (n) =>
          n.kind === 'system' ||
          n.kind === 'security' ||
          n.kind === 'support' ||
          n.kind === 'order' ||
          n.kind === 'earthquake' ||
          n.kind === 'ride',
      );
    }
    return rawItems;
  }, [activeTab, rawItems]);

  // Instagram tarzı zaman gruplaması (Bugün, Dün, Bu hafta, Bu ay, Daha önce)
  const sections = useMemo(() => {
    const groups: { [key: string]: AppNotification[] } = {};
    const groupOrder = ['Bugün', 'Dün', 'Bu hafta', 'Bu ay', 'Daha önce'];

    for (const item of filteredItems) {
      const g = getTimeGroup(item.created_at);
      if (!groups[g]) groups[g] = [];
      groups[g].push(item);
    }

    return groupOrder
      .filter((title) => groups[title] && groups[title].length > 0)
      .map((title) => ({
        title,
        data: groups[title]!,
      }));
  }, [filteredItems]);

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

  const respondToRequest = useCallback(
    (notification: AppNotification, action: 'accepted' | 'rejected') => {
      const requestId = notification.entity_id;
      if (!requestId || respondRequest.isPending) return;
      haptics.tap();
      if (!notification.read_at) {
        markRead.mutate([notification.id]);
      }
      respondRequest.mutate(
        { requestId, action },
        {
          onSuccess: () =>
            void queryClient.invalidateQueries({ queryKey: notificationQueryKeys.list }),
          onError: () =>
            setOpenError(
              action === 'accepted'
                ? 'Bağlantı isteği kabul edilemedi.'
                : 'Bağlantı isteği reddedilemedi.',
            ),
        },
      );
    },
    [markRead, queryClient, respondRequest],
  );

  const openAdminProfile = useCallback(
    async (notification: AppNotification) => {
      setAdminTarget(null);
      if (notification.entity_type !== 'profile' || !notification.entity_id) {
        return;
      }
      const result = await fetchProfileById(notification.entity_id);
      if (result.ok && result.data?.username) {
        router.push(`/profile/${result.data.username}` as never);
        return;
      }
      setOpenError('Kayıt olan kullanıcının profili açılamadı.');
    },
    [router],
  );

  const renderNotificationItem = ({ item: notification }: { item: AppNotification }) => {
    const actorName = notification.actor_username
      ? `${notification.actor_first_name ?? ''} ${notification.actor_last_name ?? ''}`.trim() ||
        notification.actor_username
      : notification.kind === 'security'
        ? 'Trabzone Review'
        : null;
    const kindMeta = metaForKind(notification.kind);
    const unreadItem = !notification.read_at;

    const isFriendReq =
      notification.entity_type === 'friend_request' && Boolean(notification.entity_id);
    const isNewMember = notification.kind === 'new_member' && Boolean(notification.entity_id);
    const isFollowType = notification.kind === 'follow' && Boolean(notification.entity_id);

    return (
      <Pressable
        key={notification.id}
        accessibilityRole="button"
        accessibilityLabel={notification.title}
        onPress={() => openNotification(notification)}
        onLongPress={() => openMenu(notification)}
        style={({ pressed }) => [
          styles.itemRow,
          unreadItem && { backgroundColor: theme.colors.primarySoft },
          { opacity: pressed ? 0.75 : 1 },
        ]}
      >
        {/* Sol Avatar + İkon Rozeti */}
        <View style={styles.avatarWrap}>
          {notification.actor_avatar_path ? (
            <Avatar
              uri={mediaPublicUrl('avatar', notification.actor_avatar_path)}
              name={actorName ?? undefined}
              size={48}
            />
          ) : (
            <View
              style={[
                styles.avatarFallback,
                { backgroundColor: theme.colors.surfaceMuted },
              ]}
            >
              <Ionicons name={kindMeta.icon} size={22} color={theme.colors.primaryDeep} />
            </View>
          )}

          {/* Sağ alt köşe rozet simgesi (Instagram tarzı) */}
          <View
            style={[
              styles.badgeBadge,
              { backgroundColor: kindMeta.badgeBg, borderColor: theme.colors.background },
            ]}
          >
            <Ionicons name={kindMeta.icon} size={10} color={kindMeta.badgeIconColor} />
          </View>
        </View>

        {/* Orta Metin Alanı */}
        <View style={styles.contentWrap}>
          <AppText variant="body" style={styles.textLine}>
            {actorName ? (
              <AppText variant="bodyStrong">{actorName} </AppText>
            ) : null}
            <AppText variant="body">{notification.title} </AppText>
            <AppText variant="caption" color="textTertiary">
              {formatRelativeTr(notification.created_at)}
            </AppText>
          </AppText>

          {notification.body ? (
            <AppText
              variant="caption"
              color="textSecondary"
              numberOfLines={2}
              style={styles.bodySnippet}
            >
              {notification.body}
            </AppText>
          ) : null}

          {/* İstek aksiyonları (Kabul / Reddet) */}
          {isFriendReq ? (
            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kabul et"
                disabled={respondRequest.isPending}
                onPress={() => respondToRequest(notification, 'accepted')}
                style={({ pressed }) => [
                  styles.primaryActionButton,
                  {
                    backgroundColor: theme.colors.primary,
                    opacity: pressed || respondRequest.isPending ? 0.7 : 1,
                  },
                ]}
              >
                <AppText variant="caption" color="#FFFFFF" style={styles.btnText}>
                  Onayla
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reddet"
                disabled={respondRequest.isPending}
                onPress={() => respondToRequest(notification, 'rejected')}
                style={({ pressed }) => [
                  styles.secondaryActionButton,
                  {
                    backgroundColor: theme.colors.surfaceMuted,
                    opacity: pressed || respondRequest.isPending ? 0.6 : 1,
                  },
                ]}
              >
                <AppText variant="caption" color="text" style={styles.btnText}>
                  Sil
                </AppText>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Sağ Taraf: Takip Butonu / Sağ Eylem / Okunmadı Noktası */}
        <View style={styles.rightSide}>
          {isFollowType && notification.entity_id ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                followingSet.has(notification.entity_id) ? 'Bağlantın' : 'Bağlantı kur'
              }
              disabled={toggleFollow.isPending}
              onPress={() => toggleMemberFollow(notification)}
              style={({ pressed }) => {
                const isFollowing = followingSet.has(notification.entity_id!);
                return [
                  styles.followButton,
                  {
                    backgroundColor: isFollowing
                      ? theme.colors.surfaceMuted
                      : theme.colors.primary,
                    opacity: pressed || toggleFollow.isPending ? 0.7 : 1,
                  },
                ];
              }}
            >
              <AppText
                variant="caption"
                color={followingSet.has(notification.entity_id) ? 'text' : '#FFFFFF'}
                style={styles.btnText}
              >
                {followingSet.has(notification.entity_id) ? 'Bağlantın' : 'Bağlantı kur'}
              </AppText>
            </Pressable>
          ) : isNewMember && notification.entity_id ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Mesaj at"
              disabled={startChat.isPending}
              onPress={() => openMemberChat(notification.entity_id as string)}
              style={({ pressed }) => [
                styles.iconActionBtn,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  opacity: pressed || startChat.isPending ? 0.6 : 1,
                },
              ]}
            >
              <Ionicons name="chatbubble-outline" size={16} color={theme.colors.text} />
            </Pressable>
          ) : unreadItem ? (
            <View style={[styles.unreadDot, { backgroundColor: theme.colors.primary }]} />
          ) : null}
        </View>
      </Pressable>
    );
  };

  return (
    <Screen edges={['top', 'left', 'right']}>
      {/* Instagram tarzı sade başlık */}
      <ScreenHeader
        title="Bildirimler"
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
              <Ionicons name="settings-outline" size={21} color={theme.colors.text} />
            </Pressable>
            {rawItems.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Seçenekler"
                hitSlop={8}
                onPress={() => setBulkMenu(true)}
                style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="ellipsis-horizontal" size={21} color={theme.colors.text} />
              </Pressable>
            ) : null}
          </View>
        }
      />

      {/* Filtreleme Hapları (Instagram Sekmeleri) */}
      <View style={styles.filterPillsRow}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.selection();
            setActiveTab('all');
          }}
          style={[
            styles.filterPill,
            {
              backgroundColor:
                activeTab === 'all' ? theme.colors.primary : theme.colors.surfaceMuted,
            },
          ]}
        >
          <AppText
            variant="label"
            color={activeTab === 'all' ? '#FFFFFF' : 'textSecondary'}
          >
            Tümü
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.selection();
            setActiveTab('requests');
          }}
          style={[
            styles.filterPill,
            {
              backgroundColor:
                activeTab === 'requests' ? theme.colors.primary : theme.colors.surfaceMuted,
            },
          ]}
        >
          <AppText
            variant="label"
            color={activeTab === 'requests' ? '#FFFFFF' : 'textSecondary'}
          >
            İstekler
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.selection();
            setActiveTab('interactions');
          }}
          style={[
            styles.filterPill,
            {
              backgroundColor:
                activeTab === 'interactions'
                  ? theme.colors.primary
                  : theme.colors.surfaceMuted,
            },
          ]}
        >
          <AppText
            variant="label"
            color={activeTab === 'interactions' ? '#FFFFFF' : 'textSecondary'}
          >
            Etkileşimler
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.selection();
            setActiveTab('system');
          }}
          style={[
            styles.filterPill,
            {
              backgroundColor:
                activeTab === 'system' ? theme.colors.primary : theme.colors.surfaceMuted,
            },
          ]}
        >
          <AppText
            variant="label"
            color={activeTab === 'system' ? '#FFFFFF' : 'textSecondary'}
          >
            Sistem
          </AppText>
        </Pressable>
      </View>

      {/* Push İzin Bildirimi */}
      {permission === 'undetermined' ? (
        <View
          style={[
            styles.pushBanner,
            {
              backgroundColor: theme.colors.surfaceMuted,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons name="notifications-outline" size={18} color={theme.colors.primary} />
          <AppText variant="caption" color="textSecondary" style={styles.flex}>
            Bildirimler kapalı. Beğeni ve mesajları anında yakalamak için aç.
          </AppText>
          <Pressable
            accessibilityRole="button"
            onPress={() => void enablePush()}
            style={[styles.pushBannerBtn, { backgroundColor: theme.colors.primary }]}
          >
            <AppText variant="caption" color="#FFFFFF" style={styles.btnText}>
              Aç
            </AppText>
          </Pressable>
        </View>
      ) : null}

      {/* Hata Bildirim Çubukları */}
      {openError ? (
        <View style={[styles.errorBar, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={styles.flex}>
            {openError}
          </AppText>
        </View>
      ) : null}

      {/* Ana Liste */}
      {notifications.isLoading ? (
        <View style={styles.skeletons}>
          {[0, 1, 2, 3, 4, 5].map((key) => (
            <View key={key} style={styles.skeletonRow}>
              <Skeleton width={48} height={48} radius={24} />
              <View style={styles.skeletonText}>
                <Skeleton height={14} radius={6} width="80%" />
                <Skeleton height={12} radius={6} width="40%" />
              </View>
            </View>
          ))}
        </View>
      ) : notifications.isError ? (
        <View style={styles.empty}>
          <Ionicons name="cloud-offline-outline" size={36} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Bildirimler yüklenemedi.
          </AppText>
          <Pressable
            onPress={() => void notifications.refetch()}
            style={[styles.retryBtn, { backgroundColor: theme.colors.surfaceMuted }]}
          >
            <AppText variant="label" color="primary">
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      ) : sections.length === 0 ? (
        <View style={styles.empty}>
          <View
            style={[
              styles.emptyIconCircle,
              { backgroundColor: theme.colors.surfaceMuted },
            ]}
          >
            <Ionicons name="heart-outline" size={32} color={theme.colors.textTertiary} />
          </View>
          <AppText variant="h3" align="center">
            Henüz bildirim yok
          </AppText>
          <AppText variant="caption" color="textSecondary" align="center" style={styles.emptyDesc}>
            Gönderilerine gelen beğeniler, yorumlar ve bağlantıların burada listelenecek.
          </AppText>
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item) => item.id}
          renderItem={renderNotificationItem}
          renderSectionHeader={({ section: { title } }) => (
            <View
              style={[
                styles.sectionHeader,
                { backgroundColor: theme.colors.background },
              ]}
            >
              <AppText variant="bodyStrong" color="text">
                {title}
              </AppText>
            </View>
          )}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <QuickRefreshControl
              refreshing={notifications.isRefetching}
              onRefresh={() => void notifications.refetch()}
              tintColor={theme.colors.primary}
              colors={[theme.colors.primary]}
            />
          }
        />
      )}

      {/* Menüler */}
      <ActionSheet
        visible={menuFor !== null}
        title={menuFor?.title}
        items={[
          ...(menuFor && !menuFor.read_at
            ? [{ key: 'read', label: 'Okundu işaretle', icon: 'checkmark-done-outline' as const }]
            : []),
          { key: 'delete', label: 'Bildirimi sil', destructive: true, icon: 'trash-outline' as const },
        ]}
        onClose={() => setMenuFor(null)}
        onSelect={(key) => {
          const item = menuFor;
          setMenuFor(null);
          if (!item) return;
          if (key === 'read') markRead.mutate([item.id]);
          if (key === 'delete') remove.mutate([item.id]);
        }}
      />

      <ActionSheet
        visible={bulkMenu}
        title="Bildirim seçenekleri"
        items={[
          ...(hasUnread
            ? [{ key: 'read_all', label: 'Tümünü okundu işaretle', icon: 'checkmark-done-outline' as const }]
            : []),
          { key: 'clear_all', label: 'Tüm bildirimleri temizle', destructive: true, icon: 'trash-outline' as const },
        ]}
        onClose={() => setBulkMenu(false)}
        onSelect={(key) => {
          setBulkMenu(false);
          if (key === 'read_all') markRead.mutate(undefined);
          if (key === 'clear_all') setConfirmClear(true);
        }}
      />

      <ActionSheet
        visible={confirmClear}
        title="Tüm bildirimler silinsin mi?"
        message="Bu işlem geri alınamaz."
        cancelLabel="Vazgeç"
        items={[
          {
            key: 'confirm',
            label: 'Tümünü sil',
            destructive: true,
            icon: 'trash-outline' as const,
          },
        ]}
        onClose={() => setConfirmClear(false)}
        onSelect={(key) => {
          setConfirmClear(false);
          if (key === 'confirm') {
            haptics.tap();
            remove.mutate(undefined);
          }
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
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  filterPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 20,
  },
  pushBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pushBannerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  },
  errorBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 6,
  },
  sectionHeader: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  listContent: {
    paddingBottom: 32,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  avatarWrap: {
    position: 'relative',
  },
  avatarFallback: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contentWrap: {
    flex: 1,
    gap: 2,
  },
  textLine: {
    lineHeight: 19,
    fontSize: 14,
  },
  bodySnippet: {
    marginTop: 1,
    lineHeight: 16,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  primaryActionButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  secondaryActionButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  btnText: {
    fontWeight: '600',
  },
  rightSide: {
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 20,
  },
  followButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  iconActionBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  skeletons: {
    padding: 16,
    gap: 14,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  skeletonText: {
    flex: 1,
    gap: 6,
  },
  empty: {
    paddingVertical: 80,
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 32,
  },
  emptyIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  emptyDesc: {
    lineHeight: 18,
  },
  retryBtn: {
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 16,
  },
});
