import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, Button, IconButton } from '@/components/ui';
import { fetchFriends, type FriendItem } from '@/features/profile/services/social-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';

import { inviteLiveGuest } from '../services/live-stream-service';
import type { LivePendingEntry } from '../services/live-stream-service';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

function friendName(friend: FriendItem): string {
  const full = `${friend.first_name ?? ''} ${friend.last_name ?? ''}`.trim();
  return full || friend.username || 'Kullanıcı';
}

/**
 * Konuk davet sheet'i: arkadaş listesinden seçim yapıp `live_stream_invite`
 * RPC'siyle davet gönderir. Zaten davet edilmiş kullanıcılar işaretlenir.
 */
export function LiveInviteSheet({
  visible,
  streamId,
  invited,
  onClose,
}: {
  visible: boolean;
  streamId: string;
  invited: LivePendingEntry[];
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const uid = useAuthStore((state) => state.session?.user?.id);

  const [friends, setFriends] = useState<FriendItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    if (!visible || !uid || friends !== null) {
      return;
    }
    let cancelled = false;
    void unwrap(fetchFriends(uid))
      .then((result) => {
        if (!cancelled) {
          setFriends(result.items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFriends([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [visible, uid, friends]);

  const loading = visible && friends === null;
  const friendList = friends ?? [];

  const invitedIds = new Set(invited.map((entry) => entry.user_id));
  const needle = query.trim().toLowerCase();
  const filtered = friendList.filter((friend) => {
    if (!needle) {
      return true;
    }
    return (
      friendName(friend).toLowerCase().includes(needle) ||
      (friend.username ?? '').toLowerCase().includes(needle)
    );
  });

  const invite = useCallback(
    async (friend: FriendItem) => {
      if (busyId) {
        return;
      }
      setBusyId(friend.user_id);
      try {
        const result = await inviteLiveGuest(streamId, friend.user_id);
        if (result.ok) {
          haptics.success();
          setSentIds((current) => new Set(current).add(friend.user_id));
        } else {
          Alert.alert('Davet gönderilemedi', result.error.message);
        }
      } finally {
        setBusyId(null);
      }
    },
    [busyId, streamId],
  );

  const renderRow = ({ item }: { item: FriendItem }) => {
    const name = friendName(item);
    const already = invitedIds.has(item.user_id) || sentIds.has(item.user_id);
    const avatarUrl = mediaPublicUrl('avatar', item.avatar_path);
    return (
      <View style={styles.row}>
        <Avatar uri={avatarUrl} name={name} size={40} />
        <View style={styles.rowBody}>
          <View style={styles.nameLine}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.nameText}>
              {name}
            </AppText>
            {item.is_verified ? (
              <VerifiedBadge name="checkmark-circle" size={14} color={theme.colors.primary} />
            ) : null}
          </View>
          {item.username ? (
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              @{item.username}
            </AppText>
          ) : null}
        </View>
        {already ? (
          <View style={styles.sentPill}>
            <Ionicons name="checkmark" size={14} color={theme.colors.primary} />
            <AppText variant="caption" color="primary">
              Davet edildi
            </AppText>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name} kullanıcısını davet et`}
            disabled={busyId === item.user_id}
            onPress={() => void invite(item)}
            style={({ pressed }) => [
              styles.inviteButton,
              {
                backgroundColor: theme.colors.primary,
                opacity: pressed || busyId === item.user_id ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="person-add-outline" size={16} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              Davet Et
            </AppText>
          </Pressable>
        )}
      </View>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.colors.surface,
              paddingBottom: insets.bottom + 16,
            },
          ]}
        >
          <View style={styles.header}>
            <AppText variant="h3">Konuk Davet Et</AppText>
            <IconButton
              name="close"
              accessibilityLabel="Kapat"
              onPress={onClose}
            />
          </View>
          <AppText variant="caption" color="textTertiary" style={styles.hint}>
            En fazla 3 konuk katılabilir. Davet bildirim olarak gönderilir.
          </AppText>
          <View
            style={[
              styles.searchBox,
              { backgroundColor: theme.colors.background, borderColor: theme.colors.border },
            ]}
          >
            <Ionicons name="search" size={16} color={theme.colors.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Arkadaşlarında ara"
              placeholderTextColor={theme.colors.textTertiary}
              style={[styles.searchInput, { color: theme.colors.text }]}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
          {loading ? (
            <AppText variant="body" color="textSecondary" align="center" style={styles.state}>
              Yükleniyor…
            </AppText>
          ) : filtered.length === 0 ? (
            <AppText variant="body" color="textSecondary" align="center" style={styles.state}>
              {friendList.length === 0
                ? 'Davet edebileceğin arkadaşın yok.'
                : 'Sonuç bulunamadı.'}
            </AppText>
          ) : (
            <FlatList
              data={filtered}
              keyExtractor={(item) => item.user_id}
              renderItem={renderRow}
              style={styles.list}
              keyboardShouldPersistTaps="handled"
            />
          )}
          <Button label="Kapat" variant="secondary" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 16,
    maxHeight: '75%',
    gap: 10,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  hint: { marginTop: -6 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    height: 42,
  },
  searchInput: { flex: 1, fontSize: 15, padding: 0 },
  list: { flexGrow: 0 },
  state: { paddingVertical: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  rowBody: { flex: 1, gap: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  nameText: { flexShrink: 1 },
  sentPill: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  inviteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
});
