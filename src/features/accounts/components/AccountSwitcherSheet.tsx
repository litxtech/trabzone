import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { SafetySheet } from '@/features/safety/components/SafetySheet';
import {
  removeLinkedAccount,
  switchToAccount,
  useAccountStore,
  type LinkedAccount,
} from '@/features/accounts/account-sessions';
import { refreshLinkedUnreadCounts } from '@/features/accounts/account-unread';
import { useUnreadNotifications } from '@/features/notifications/hooks/use-notifications';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { fetchNewsPublisher } from '@/features/news/services/news-reader-service';
import { fetchProfileById } from '@/features/profile/services/social-service';
import { useMyRoles } from '@/features/profile/hooks/use-my-profile';
import { useProfileView } from '@/features/profile/hooks/use-profile-view';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type Props = {
  visible: boolean;
  onClose: () => void;
};

function accountName(account: LinkedAccount): string {
  return account.name || account.username || account.email || 'Hesap';
}

function accountSubtitle(account: LinkedAccount): string {
  if (account.username) {
    return `@${account.username}`;
  }
  return account.email ?? '';
}

/**
 * Instagram tarzı hesap seçici. Alt sayfa olarak açılır; her satırda
 * avatar + ad + kullanıcı adı + aktif hesap mavi tiki gösterir. Tek
 * dokunuşla geçiş yapar; "Hesap ekle" giriş ekranına, "Tüm hesaplardan
 * çıkış" tüm oturumları kapatır.
 */
export function AccountSwitcherSheet({ visible, onClose }: Props) {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const session = useAuthStore((state) => state.session);
  const accounts = useAccountStore((state) => state.accounts);
  const hydrate = useAccountStore((state) => state.hydrate);
  const upsert = useAccountStore((state) => state.upsert);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);

  // Yalnızca adminler: AI haber merkezinin yayıncı hesabı ("Trabzone Haber")
  // listenin tepesine sabitlenir; oturumu açıksa tek dokunuşla geçilir,
  // değilse giriş ekranına düşülür.
  const roles = useMyRoles().data;
  const isAdmin = roles?.some((role) => role === 'admin' || role === 'super_admin') ?? false;
  const publisherInfo = useQuery({
    queryKey: ['news', 'publisher'],
    queryFn: async () => {
      const result = await fetchNewsPublisher();
      return result.ok ? result.data : null;
    },
    enabled: isAdmin,
    staleTime: 60_000,
  });
  const publisherUsername = publisherInfo.data?.username?.trim() ?? '';
  const publisherUserId = publisherInfo.data?.user_id ?? null;
  const publisherView = useProfileView(isAdmin ? publisherUsername : '');

  const pinnedNewsAccount = useMemo<LinkedAccount | null>(() => {
    if (!isAdmin || !publisherUsername) {
      return null;
    }
    const userId = publisherUserId ?? publisherView.data?.id ?? null;
    if (!userId) {
      return null;
    }
    const linked = accounts.find((account) => account.userId === userId);
    const displayName =
      linked?.name ||
      [publisherView.data?.first_name, publisherView.data?.last_name]
        .filter(Boolean)
        .join(' ') ||
      publisherUsername;
    return {
      userId,
      email: linked?.email ?? null,
      name: displayName,
      username: publisherUsername,
      avatarPath: linked?.avatarPath ?? publisherView.data?.avatar_path ?? null,
      kind: 'personal',
      hasSession: linked?.hasSession ?? false,
      lastUsedAt: linked?.lastUsedAt ?? 0,
      unreadNotifications: linked?.unreadNotifications ?? null,
      unreadCountAt: linked?.unreadCountAt ?? null,
    };
  }, [accounts, isAdmin, publisherUserId, publisherUsername, publisherView.data]);

  useEffect(() => {
    if (visible) {
      void hydrate();
      // Diğer hesapların okunmamış bildirim rozetlerini tazele (90 sn throttle).
      void refreshLinkedUnreadCounts(session?.user?.id ?? null);
    }
  }, [hydrate, session?.user?.id, visible]);

  // Aktif hesabın sayacı canlı sorgudan; diğerleri kayıt defterindeki
  // son bilinen değerden beslenir.
  const activeUnread = useUnreadNotifications().data ?? 0;

  // Avatar profil tablosunda tutulur; oturum meta'sında yoksa hesap
  // satırları baş harf gösterirdi. Eksik avatarlar tembel yüklenip
  // kayıt defterine yazılır — sonraki açılışlarda istek tekrarlanmaz.
  useEffect(() => {
    if (!visible) {
      return;
    }
    let cancelled = false;
    for (const account of accounts) {
      if (account.avatarPath) {
        continue;
      }
      void fetchProfileById(account.userId).then((result) => {
        if (cancelled || !result.ok || !result.data) {
          return;
        }
        const profile = result.data;
        upsert({
          userId: account.userId,
          avatarPath: profile.avatar_path,
          username: profile.username ?? account.username,
          name:
            [profile.first_name, profile.last_name].filter(Boolean).join(' ').trim() ||
            account.name,
          lastUsedAt: account.lastUsedAt,
        });
      });
    }
    return () => {
      cancelled = true;
    };
  }, [accounts, upsert, visible]);

  const activeId = session?.user?.id ?? null;

  const handleSwitch = async (account: LinkedAccount) => {
    if (account.userId === activeId || switchingTo) {
      onClose();
      return;
    }
    haptics.selection();
    setSwitchingTo(account.userId);
    const result = await switchToAccount(account.userId, queryClient);
    setSwitchingTo(null);
    if (result.ok) {
      haptics.success();
      onClose();
    } else {
      // Oturumu düşmüş hesap: giriş ekranında kayıtlı hesaplar zaten listelenir.
      haptics.error();
      onClose();
      router.push('/login?next=/feed');
    }
  };

  const handleRemove = async (account: LinkedAccount) => {
    if (account.userId === activeId) {
      return;
    }
    await removeLinkedAccount(account.userId);
    haptics.selection();
  };

  const renderAccountRow = (account: LinkedAccount, badge?: string) => {
    const isActive = account.userId === activeId;
    const isSwitching = switchingTo === account.userId;
    // Sabitlenmiş yayıncı hesabı hiç bağlanmadıysa kaldırma düğmesi anlamsız.
    const isLinked = accounts.some((entry) => entry.userId === account.userId);
    const avatarUrl = mediaPublicUrl('avatar', account.avatarPath);
    const unread = isActive ? activeUnread : (account.unreadNotifications ?? 0);
    return (
      <View
        key={account.userId}
        style={[
          styles.row,
          { borderBottomColor: theme.colors.border },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${accountName(account)} hesabına geç${
            unread > 0 ? `, ${unread} okunmamış bildirim` : ''
          }`}
          style={styles.rowMain}
          onPress={() => void handleSwitch(account)}
          disabled={isSwitching}
        >
          {isSwitching ? (
            <View style={styles.avatarWrap}>
              <ActivityIndicator size="small" color={theme.colors.primary} />
            </View>
          ) : (
            <Avatar uri={avatarUrl} name={accountName(account)} size={44} />
          )}
          <View style={styles.rowText}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {accountName(account)}
            </AppText>
            {!!accountSubtitle(account) && (
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {accountSubtitle(account)}
              </AppText>
            )}
          </View>
          {badge ? (
            <View style={[styles.badge, { backgroundColor: theme.colors.primarySoft }]}>
              <AppText variant="caption" color="primary">
                {badge}
              </AppText>
            </View>
          ) : null}
          {unread > 0 ? (
            <View style={[styles.unreadBadge, { backgroundColor: theme.colors.danger }]}>
              <AppText
                variant="caption"
                color="#FFFFFF"
                style={{ fontWeight: '700', fontSize: 11, lineHeight: 14 }}
              >
                {unread > 99 ? '99+' : unread}
              </AppText>
            </View>
          ) : null}
          {isActive ? (
            <Ionicons
              name="checkmark-circle"
              size={22}
              color={theme.colors.primary}
            />
          ) : null}
        </Pressable>
        {!isActive && isLinked ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${accountName(account)} hesabını kaldır`}
            style={styles.removeButton}
            onPress={() => void handleRemove(account)}
            hitSlop={8}
          >
            <Ionicons name="close" size={18} color={theme.colors.textTertiary} />
          </Pressable>
        ) : null}
      </View>
    );
  };

  const handleSignOutAll = async () => {
    if (!confirmSignOutAll) {
      setConfirmSignOutAll(true);
      return;
    }
    setConfirmSignOutAll(false);
    onClose();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const store = require('@/stores/auth-store') as typeof import('@/stores/auth-store');
    await store.useAuthStore.getState().signOut();
    const { clearAllLinkedAccounts } = await import('../account-sessions');
    await clearAllLinkedAccounts();
  };

  return (
    <SafetySheet visible={visible} onClose={onClose} title="Hesaplar" maxHeightRatio={0.75}>
      <View style={styles.list}>
        {pinnedNewsAccount ? renderAccountRow(pinnedNewsAccount, 'Haber') : null}
        {accounts
          .filter((account) => account.userId !== pinnedNewsAccount?.userId)
          .map((account) => renderAccountRow(account))}

        <Pressable
          accessibilityRole="button"
          style={styles.addRow}
          onPress={() => {
            onClose();
            router.push('/login?next=/feed');
          }}
        >
          <View style={[styles.addIcon, { borderColor: theme.colors.borderStrong }]}>
            <Ionicons name="add" size={20} color={theme.colors.text} />
          </View>
          <AppText variant="bodyStrong">Hesap ekle</AppText>
        </Pressable>

        {accounts.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            style={styles.signOutRow}
            onPress={() => void handleSignOutAll()}
          >
            <AppText
              variant="bodyStrong"
              style={{ color: confirmSignOutAll ? theme.colors.danger : theme.colors.textSecondary }}
            >
              {confirmSignOutAll ? 'Tüm hesaplardan çıkıldığından emin misin?' : 'Tüm hesaplardan çıkış yap'}
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </SafetySheet>
  );
}

const styles = StyleSheet.create({
  list: {
    paddingHorizontal: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  avatarWrap: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
    minWidth: 0,
  },
  removeButton: {
    padding: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  unreadBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  addIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutRow: {
    paddingVertical: 14,
    alignItems: 'center',
  },
});
