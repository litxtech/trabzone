import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { ActionSheet, AppText, Avatar, Screen, ScreenHeader } from '@/components/ui';
import { FounderBadge } from '@/features/founder/FounderBadge';
import {
  useBlockUser,
  useRestrictUser,
  useUnrestrictUser,
} from '@/features/profile/hooks/use-profile-mutations';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';
import {
  useCancelFriendRequest,
  useFriendRequests,
  useMarkFriendRequestsSeen,
  useRemoveFriend,
  useRespondFriendRequest,
} from '@/features/profile/hooks/use-friend-requests';
import { useFriends } from '@/features/profile/hooks/use-profile-view';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import type { FriendItem, FriendRequestItem } from '@/features/profile/services/social-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

type TabKey = 'friends' | 'requests';

function displayName(item: {
  first_name: string | null;
  last_name: string | null;
  username: string | null;
}) {
  return (
    [item.first_name, item.last_name].filter(Boolean).join(' ').trim() ||
    (item.username ? `@${item.username}` : 'Kullanıcı')
  );
}

/**
 * Profil "Bağlantı" sayacı için tam ekran liste. Alt sheet yerine kendi
 * başlıklı ekranı vardır; sahip için "İstekler" sekmesi de gösterilir.
 */
export default function ConnectionsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{
    userId?: string;
    username?: string;
    owner?: string;
    tab?: string;
  }>();
  const userId = typeof params.userId === 'string' && params.userId ? params.userId : null;
  const username = typeof params.username === 'string' ? params.username : '';
  const isOwner = params.owner === '1';

  const [tab, setTab] = useState<TabKey>(params.tab === 'requests' ? 'requests' : 'friends');
  const [query, setQuery] = useState('');
  const [menuFriend, setMenuFriend] = useState<FriendItem | null>(null);
  const [restrictTarget, setRestrictTarget] = useState<FriendItem | null>(null);
  const friends = useFriends(userId);
  const requests = useFriendRequests();
  const removeFriend = useRemoveFriend();
  const respond = useRespondFriendRequest();
  const cancelRequest = useCancelFriendRequest();
  const blockUser = useBlockUser();
  const restrictUser = useRestrictUser();
  const unrestrictUser = useUnrestrictUser();

  const incoming = (requests.data ?? []).filter((item) => item.direction === 'in');
  const outgoing = (requests.data ?? []).filter((item) => item.direction === 'out');
  const tabs: { key: TabKey; label: string }[] = [
    { key: 'friends', label: `Bağlantılar${friends.data ? ` · ${friends.data.count}` : ''}` },
    ...(isOwner
      ? [{ key: 'requests' as const, label: `İstekler${incoming.length ? ` · ${incoming.length}` : ''}` }]
      : []),
  ];
  const activeTab: TabKey = tabs.some((item) => item.key === tab) ? tab : 'friends';

  // Istekler sekmesi goruntulendiginde istekler "goruldu" sayilir; menu
  // rozetindeki gorulmemis istek sayisi sondurulur.
  const markSeen = useMarkFriendRequestsSeen();
  useEffect(() => {
    if (isOwner && activeTab === 'requests') {
      markSeen();
    }
  }, [isOwner, activeTab, markSeen]);

  const openProfile = (name: string | null) => {
    haptics.tap();
    if (name) {
      router.push(`/profile/${name}` as never);
    }
  };

  const confirmRemove = (friend: FriendItem) => {
    const name = displayName(friend);
    Alert.alert('Bağlantıyı kaldır', `${name} ile olan bağlantı kaldırılsın mı?`, [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Kaldır',
        style: 'destructive',
        onPress: () => {
          haptics.tap();
          removeFriend.mutate(friend.user_id, { onError: () => haptics.error() });
        },
      },
    ]);
  };

  const confirmBlock = (friend: FriendItem) => {
    const name = displayName(friend);
    Alert.alert(
      'Kullanıcıyı engelle',
      `${name} seni ve içeriklerini göremez; sen de onları göremezsin. Bağlantınız kaldırılır.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Engelle',
          style: 'destructive',
          onPress: () => {
            haptics.tap();
            blockUser.mutate(friend.user_id, { onError: () => haptics.error() });
          },
        },
      ],
    );
  };

  const confirmUnrestrict = (friend: FriendItem) => {
    const name = displayName(friend);
    Alert.alert(
      'Kısıtlamayı kaldır',
      `${name} üzerindeki kısıtlama kaldırılsın mı? Yorumları tekrar herkese görünür.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Kaldır',
          onPress: () => {
            haptics.tap();
            unrestrictUser.mutate(friend.user_id, { onError: () => haptics.error() });
          },
        },
      ],
    );
  };

  const handleMenuSelect = (key: string) => {
    const friend = menuFriend;
    setMenuFriend(null);
    if (!friend) {
      return;
    }
    if (key === 'remove') {
      confirmRemove(friend);
    } else if (key === 'block') {
      confirmBlock(friend);
    } else if (key === 'restrict') {
      setRestrictTarget(friend);
    } else if (key === 'unrestrict') {
      confirmUnrestrict(friend);
    }
  };

  const confirmRestrict = () => {
    const friend = restrictTarget;
    setRestrictTarget(null);
    if (!friend) {
      return;
    }
    haptics.tap();
    restrictUser.mutate(friend.user_id, { onError: () => haptics.error() });
  };

  const q = query.trim().toLocaleLowerCase('tr');
  const allFriends = friends.data?.items ?? [];
  const filteredFriends = q
    ? allFriends.filter((item) => {
        const haystack = [displayName(item), item.username ?? '', item.city ?? '']
          .join(' ')
          .toLocaleLowerCase('tr');
        return haystack.includes(q);
      })
    : allFriends;

  const renderSeparator = () => (
    <View style={[styles.separator, { backgroundColor: theme.colors.divider }]} />
  );

  const renderFriend = ({ item }: { item: FriendItem }) => {
    const name = displayName(item);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={() => openProfile(item.username)}
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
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
            {item.is_founder ? (
              <FounderBadge size={14} username={item.username ?? ''} displayName={name} />
            ) : null}
            {item.is_supporter ? <SupporterBadge size={14} /> : null}
            {isOwner && item.is_restricted ? (
              <View style={[styles.tag, { backgroundColor: theme.colors.surfaceMuted }]}>
                <Ionicons name="lock-closed" size={10} color={theme.colors.textSecondary} />
                <AppText variant="caption" color="textSecondary">
                  Kısıtlı
                </AppText>
              </View>
            ) : null}
          </View>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {item.username ? `@${item.username}` : ''}
            {item.city ? `${item.username ? ' · ' : ''}${item.city}` : ''}
          </AppText>
        </View>
        {isOwner && item.relation_to_me === 'friend' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name} için seçenekler`}
            onPress={() => {
              haptics.selection();
              setMenuFriend(item);
            }}
            hitSlop={8}
            style={({ pressed }) => [
              styles.iconBtn,
              { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
            ]}
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={20}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        ) : item.relation_to_me === 'friend' ? (
          <View style={[styles.tag, { backgroundColor: theme.colors.surfaceMuted }]}>
            <AppText variant="caption" color="success">
              Bağlantı
            </AppText>
          </View>
        ) : item.relation_to_me === 'out' ? (
          <AppText variant="caption" color="textTertiary">
            İstek gönderildi
          </AppText>
        ) : item.relation_to_me === 'in' ? (
          <AppText variant="caption" color="primary">
            İstek var
          </AppText>
        ) : null}
      </Pressable>
    );
  };

  const renderRequest = ({ item }: { item: FriendRequestItem }) => {
    const name = displayName(item);
    const incomingReq = item.direction === 'in';
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={() => openProfile(item.username)}
        style={({ pressed }) => [
          styles.row,
          { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
        ]}
      >
        <Avatar
          uri={mediaPublicUrl('avatar', item.avatar_path)}
          name={name}
          size={44}
          recycleKey={item.id}
        />
        <View style={styles.rowText}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
              {name}
            </AppText>
            {item.is_verified ? (
              <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
            ) : null}
            {item.is_supporter ? <SupporterBadge size={14} /> : null}
          </View>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            @{item.username}
            {incomingReq ? ' · istek gönderdi' : ' · istek bekliyor'}
          </AppText>
        </View>
        {incomingReq ? (
          <View style={styles.reqActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${name} isteğini kabul et`}
              disabled={respond.isPending}
              onPress={() =>
                respond.mutate(
                  { requestId: item.id, action: 'accepted' },
                  { onError: () => haptics.error() },
                )
              }
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  backgroundColor: theme.colors.primary,
                  opacity: pressed || respond.isPending ? 0.7 : 1,
                },
              ]}
            >
              <AppText variant="caption" color="onPrimary">
                Kabul
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${name} isteğini reddet`}
              disabled={respond.isPending}
              onPress={() =>
                respond.mutate(
                  { requestId: item.id, action: 'rejected' },
                  { onError: () => haptics.error() },
                )
              }
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  opacity: pressed || respond.isPending ? 0.7 : 1,
                },
              ]}
            >
              <AppText variant="caption" color="textSecondary">
                Reddet
              </AppText>
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name} isteğini iptal et`}
            disabled={cancelRequest.isPending}
            onPress={() =>
              cancelRequest.mutate(item.id, { onError: () => haptics.error() })
            }
            style={({ pressed }) => [
              styles.actionBtn,
              {
                backgroundColor: theme.colors.surfaceMuted,
                opacity: pressed || cancelRequest.isPending ? 0.7 : 1,
              },
            ]}
          >
            <AppText variant="caption" color="textSecondary">
              İptal
            </AppText>
          </Pressable>
        )}
      </Pressable>
    );
  };

  const listData = activeTab === 'friends' ? filteredFriends : null;
  const requestData =
    activeTab === 'requests' ? [...incoming, ...outgoing] : null;

  const renderBody = () => {
    if (activeTab === 'friends') {
      if (!userId) {
        return (
          <View style={styles.state}>
            <AppText variant="body" color="textSecondary" align="center">
              Bağlantı listesi açılamadı.
            </AppText>
          </View>
        );
      }
      if (friends.isLoading) {
        return (
          <View style={styles.state}>
            <ActivityIndicator color={theme.colors.primary} />
          </View>
        );
      }
      if (friends.isError) {
        return (
          <View style={styles.state}>
            <AppText variant="body" color="textSecondary" align="center">
              Bağlantı listesi yüklenemedi.
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tekrar dene"
              onPress={() => void friends.refetch()}
            >
              <AppText variant="label" color="primary">
                Tekrar dene
              </AppText>
            </Pressable>
          </View>
        );
      }
      if ((friends.data?.items.length ?? 0) === 0) {
        return (
          <View style={styles.state}>
            <Ionicons name="people-outline" size={26} color={theme.colors.textTertiary} />
            <AppText variant="bodyStrong" align="center">
              {isOwner ? 'Henüz bağlantın yok' : 'Henüz bağlantı yok'}
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center">
              {isOwner
                ? 'Profillerden bağlantı isteği gönder; kabul edenler burada listelenir.'
                : 'Bu hesabın henüz kabul edilmiş arkadaşlığı yok.'}
            </AppText>
          </View>
        );
      }
      if (filteredFriends.length === 0) {
        return (
          <View style={styles.state}>
            <Ionicons name="search-outline" size={26} color={theme.colors.textTertiary} />
            <AppText variant="bodyStrong" align="center">
              Sonuç bulunamadı
            </AppText>
            <AppText variant="caption" color="textSecondary" align="center">
              “{query.trim()}” için bağlantı yok.
            </AppText>
          </View>
        );
      }
      return (
        <FlatList
          data={listData ?? []}
          keyExtractor={(item) => item.user_id}
          renderItem={renderFriend}
          ItemSeparatorComponent={renderSeparator}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />
      );
    }

    if (requests.isLoading) {
      return (
        <View style={styles.state}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      );
    }
    if (requests.isError) {
      return (
        <View style={styles.state}>
          <AppText variant="body" color="textSecondary" align="center">
            İstekler yüklenemedi.
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={() => void requests.refetch()}
          >
            <AppText variant="label" color="primary">
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      );
    }
    if ((requestData?.length ?? 0) === 0) {
      return (
        <View style={styles.state}>
          <Ionicons name="paper-plane-outline" size={26} color={theme.colors.textTertiary} />
          <AppText variant="bodyStrong" align="center">
            Bekleyen istek yok
          </AppText>
          <AppText variant="caption" color="textSecondary" align="center">
            Gelen ve giden bağlantı istekleri burada görünür.
          </AppText>
        </View>
      );
    }
    return (
      <FlatList
        data={requestData ?? []}
        keyExtractor={(item) => item.id}
        renderItem={renderRequest}
        ItemSeparatorComponent={renderSeparator}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      />
    );
  };

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} padded={false}>
      <View style={styles.headerPad}>
        <ScreenHeader
          title="Bağlantılar"
          subtitle={username ? `@${username}` : undefined}
          onBack={() => router.back()}
        />
        <View style={styles.segRow}>
          {tabs.map((item) => {
            const active = activeTab === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="tab"
                accessibilityLabel={item.label}
                accessibilityState={{ selected: active }}
                onPress={() => {
                  haptics.selection();
                  setTab(item.key);
                }}
                style={[
                  styles.segBtn,
                  {
                    backgroundColor: active
                      ? theme.colors.primary
                      : theme.colors.surfaceMuted,
                  },
                ]}
              >
                <AppText
                  variant="label"
                  style={{
                    color: active ? theme.colors.onPrimary : theme.colors.textSecondary,
                  }}
                  numberOfLines={1}
                >
                  {item.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        {activeTab === 'friends' ? (
          <View
            style={[
              styles.searchPill,
              { backgroundColor: theme.colors.inputBackground },
            ]}
          >
            <Ionicons name="search" size={15} color={theme.colors.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Bağlantılarda ara"
              placeholderTextColor={theme.colors.textTertiary}
              selectionColor={theme.colors.primary}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Bağlantılarda ara"
              style={[
                styles.searchInput,
                theme.typography.body,
                { color: theme.colors.text },
              ]}
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Aramayı temizle"
                hitSlop={10}
                onPress={() => setQuery('')}
              >
                <Ionicons name="close-circle" size={15} color={theme.colors.textTertiary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
      {renderBody()}
      <ActionSheet
        visible={menuFriend !== null}
        title={menuFriend ? displayName(menuFriend) : undefined}
        items={
          menuFriend
            ? [
                {
                  key: 'remove',
                  label: 'Bağlantıdan kaldır',
                  icon: 'person-remove-outline' as const,
                  destructive: true,
                },
                {
                  key: 'block',
                  label: 'Engelle',
                  icon: 'ban-outline' as const,
                  destructive: true,
                  description: 'Karşılıklı görünürlük tamamen kapanır',
                },
                menuFriend.is_restricted
                  ? {
                      key: 'unrestrict',
                      label: 'Kısıtlamayı kaldır',
                      icon: 'lock-open-outline' as const,
                      description: 'Yorumları tekrar herkese görünür',
                    }
                  : {
                      key: 'restrict',
                      label: 'Kısıtla',
                      icon: 'lock-closed-outline' as const,
                      description: 'Yorumlarını yalnızca kendisi görür',
                    },
              ]
            : []
        }
        onSelect={handleMenuSelect}
        onClose={() => setMenuFriend(null)}
      />
      <ActionSheet
        visible={restrictTarget !== null}
        title={restrictTarget ? `${displayName(restrictTarget)} kısıtlansın mı?` : undefined}
        message="Kısıtlanan kişinin gönderilerine ve reels'lerine yaptığı yorumlar ile yanıtları yalnızca kendisi tarafından görülür; sana bildirim gönderemez. Bağlantınız ve takipleriniz etkilenmez."
        items={[{ key: 'confirm', label: 'Kısıtla', icon: 'lock-closed' as const }]}
        onSelect={(key) => {
          if (key === 'confirm') {
            confirmRestrict();
          }
        }}
        onClose={() => setRestrictTarget(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerPad: { paddingHorizontal: 16, paddingTop: 6 },
  segRow: {
    flexDirection: 'row',
    gap: 6,
    paddingBottom: 10,
  },
  segBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 12,
  },
  listContent: { paddingHorizontal: 16, paddingBottom: 24 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 56 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  rowText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  flex: { flexShrink: 1 },
  actionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reqActions: { flexDirection: 'row', gap: 6 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 11,
    marginBottom: 10,
  },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 0 },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  state: { alignItems: 'center', gap: 10, paddingVertical: 50, paddingHorizontal: 28 },
});
