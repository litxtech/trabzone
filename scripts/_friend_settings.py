p = 'src/app/settings/friends.tsx'
s = open(p, encoding='utf-8').read()

# imports
s = s.replace(
  "import {\n  useCancelFriendRequest,\n  useFriendRequests,\n  useRespondFriendRequest,\n} from '@/features/profile/hooks/use-friend-requests';",
  "import {\n  useCancelFriendRequest,\n  useFriendRequests,\n  useRemoveFriend,\n  useRespondFriendRequest,\n} from '@/features/profile/hooks/use-friend-requests';\nimport { useFriends } from '@/features/profile/hooks/use-profile-view';")
s = s.replace(
  "import type { FriendRequestItem } from '@/features/profile/services/social-service';",
  "import type { FriendItem, FriendRequestItem } from '@/features/profile/services/social-service';")

# hooks
s = s.replace(
  "  const cancel = useCancelFriendRequest();",
  "  const cancel = useCancelFriendRequest();\n  const remove = useRemoveFriend();\n  const friends = useFriends(null);")

# onRemove handler — insert before return
s = s.replace(
  """  return (
    <Screen""",
  """  const onRemoveFriend = (item: FriendItem) => {
    setError(null);
    remove.mutate(item.user_id, {
      onSuccess: () => haptics.selection(),
      onError: (mutationError) => {
        haptics.error();
        setError(mutationError.message);
      },
    });
  };

  const friendItems = friends.data?.items ?? [];

  return (
    <Screen""")

# Arkadaşlarım section — outgoing section'ından sonra, error box'tan önce
anchor = """          {error ? (
            <View
              style={[
                styles.errorBox,"""
section = """          <View style={styles.section}>
            <View style={styles.sectionHead}>
              <AppText variant="h3">Arkadaşlarım</AppText>
              {remove.isPending ? (
                <ActivityIndicator size="small" color={theme.colors.textTertiary} />
              ) : null}
            </View>

            {friends.isLoading ? (
              <Card padding={0} style={styles.listCard}>
                <View style={styles.row}>
                  <ActivityIndicator size="small" color={theme.colors.textTertiary} />
                </View>
              </Card>
            ) : friendItems.length === 0 ? (
              <Card tone="muted" elevated={false} style={styles.emptyCard}>
                <Ionicons name="people-outline" size={24} color={theme.colors.textTertiary} />
                <AppText variant="body" color="textSecondary" align="center">
                  Henüz arkadaşın yok. İstek gönderdiğinde burada listelenir.
                </AppText>
              </Card>
            ) : (
              <Card padding={0} style={styles.listCard}>
                {friendItems.map((item, index) => (
                  <FriendRow
                    key={item.user_id}
                    item={item}
                    last={index === friendItems.length - 1}
                    busy={remove.isPending}
                    onOpen={() =>
                      item.username
                        ? router.push(`/profile/${item.username}` as never)
                        : undefined
                    }
                    onRemove={() => onRemoveFriend(item)}
                  />
                ))}
              </Card>
            )}
          </View>

""" + anchor
assert anchor in s
s = s.replace(anchor, section, 1)

# FriendRow component — RequestRow'dan sonra, formatWhen'den önce
anchor2 = """function formatWhen(iso: string): string {"""
frow = """function FriendRow({
  item,
  last,
  busy,
  onOpen,
  onRemove,
}: {
  item: FriendItem;
  last: boolean;
  busy: boolean;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const { theme } = useTheme();
  const name = `${item.first_name ?? ''} ${item.last_name ?? ''}`.trim() || `@${item.username ?? ''}`;

  return (
    <View
      style={[
        styles.row,
        {
          borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth,
          borderBottomColor: theme.colors.divider,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profilini aç`}
        onPress={onOpen}
        style={styles.person}
      >
        <Avatar uri={mediaPublicUrl('avatar', item.avatar_path)} name={name} size={44} />
        <View style={styles.personText}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
              {name}
            </AppText>
            {item.is_verified ? (
              <Ionicons name="checkmark-circle" size={14} color={theme.colors.primary} />
            ) : null}
          </View>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            @{item.username}
            {item.city ? ` · ${item.city}` : ''}
          </AppText>
        </View>
      </Pressable>

      <View style={styles.rowActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${name} arkadaşlıktan çıkar`}
          disabled={busy}
          onPress={onRemove}
          style={({ pressed }) => [
            styles.pillSecondary,
            {
              borderColor: theme.colors.borderStrong,
              opacity: pressed || busy ? 0.6 : 1,
            },
          ]}
        >
          <AppText variant="caption" color="textSecondary">
            Kaldır
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

""" + anchor2
assert anchor2 in s
s = s.replace(anchor2, frow, 1)

open(p, 'w', encoding='utf-8').write(s)
print('friends settings ok')
