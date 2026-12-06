import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';

import { AppText, Avatar, Screen, ScreenHeader } from '@/components/ui';
import { FounderBadge } from '@/features/founder/FounderBadge';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';
import {
  useCancelFriendRequest,
  useFriendRequests,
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
  const params = useLocalSearchParams<{ userId?: string; username?: string; owner?: string }>();
  const userId = typeof params.userId === 'string' && params.userId ? params.userId : null;
  const username = typeof params.username === 'string' ? params.username : '';
  const isOwner = params.owner === '1';

  const [tab, setTab] = useState<TabKey>('friends');
  const friends = useFriends(userId);
  const requests = useFriendRequests();
  const removeFriend = useRemoveFriend();
  const respond = useRespondFriendRequest();
  const cancelRequest = useCancelFriendRequest();

  const incoming = (requests.data ?? []).filter((item) => item.direction === 'in');
  const outgoing = (requests.data ?? []).filter((item) => item.direction === 'out');
  const tabs: { key: TabKey; label: string }[] = [
    { key: 'friends', label: `Bağlantılar${friends.data ? ` · ${friends.data.count}` : ''}` },
    ...(isOwner
      ? [{ key: 'requests' as const, label: `İstekler${incoming.length ? ` · ${incoming.length}` : ''}` }]
      : []),
  ];
  const activeTab: TabKey = tabs.some((item) => item.key === tab) ? tab : 'friends';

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

  const renderFriend = ({ item }: { item: FriendItem }) => {
    const name = displayName(item);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={() => openProfile(item.username)}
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
            {item.is_founder ? (
              <FounderBadge size={14} username={item.username ?? ''} displayName={name} />
            ) : null}
            {item.is_supporter ? <SupporterBadge size={14} /> : null}
          </View>
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {item.username ? `@${item.username}` : ''}
            {item.city ? `${item.username ? ' · ' : ''}${item.city}` : ''}
          </AppText>
        </View>
        {isOwner && item.relation_to_me === 'friend' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name} bağlantıdan çıkar`}
            disabled={removeFriend.isPending}
            onPress={() => confirmRemove(item)}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                borderColor: theme.colors.danger,
                opacity: pressed || removeFriend.isPending ? 0.6 : 1,
              },
            ]}
          >
            <AppText variant="caption" color="danger">
              Kaldır
            </AppText>
          </Pressable>
        ) : item.relation_to_me === 'friend' ? (
          <View style={[styles.tag, { backgroundColor: theme.colors.successSoft }]}>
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
                  borderColor: theme.colors.primary,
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
                  borderColor: theme.colors.border,
                  opacity: pressed || respond.isPending ? 0.6 : 1,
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
                borderColor: theme.colors.border,
                opacity: pressed || cancelRequest.isPending ? 0.6 : 1,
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

  const listData = activeTab === 'friends' ? (friends.data?.items ?? []) : null;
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
      return (
        <FlatList
          data={listData ?? []}
          keyExtractor={(item) => item.user_id}
          renderItem={renderFriend}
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
      </View>
      {renderBody()}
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
  listContent: { paddingHorizontal: 16, paddingBottom: 24, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  flex: { flexShrink: 1 },
  actionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reqActions: { flexDirection: 'row', gap: 6 },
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
