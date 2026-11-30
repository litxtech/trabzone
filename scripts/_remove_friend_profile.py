# -*- coding: utf-8 -*-
import io
p = 'src/app/(app)/profile/[username].tsx'
s = io.open(p, encoding='utf-8').read()

s = s.replace(
  "import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';",
  "import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';")

s = s.replace(
  """import {
  useCancelFriendRequest,
  useRespondFriendRequest,
  useSendFriendRequest,
} from '@/features/profile/hooks/use-friend-requests';""",
  """import {
  useCancelFriendRequest,
  useRemoveFriend,
  useRespondFriendRequest,
  useSendFriendRequest,
} from '@/features/profile/hooks/use-friend-requests';""")

s = s.replace(
  "  const cancelRequest = useCancelFriendRequest();",
  "  const cancelRequest = useCancelFriendRequest();\n  const removeFriend = useRemoveFriend();")

s = s.replace(
  """    cancelRequest.isPending ||
    blockUser.isPending ||""",
  """    cancelRequest.isPending ||
    removeFriend.isPending ||
    blockUser.isPending ||""")

# confirmRemoveFriend — confirmBlock'un yanına
s = s.replace(
  """  const confirmBlock = () => {
    setMenuOpen(false);""",
  """  const confirmRemoveFriend = () => {
    if (!profile) {
      return;
    }
    const name =
      `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() ||
      `@${profile.username}`;
    Alert.alert(
      'Bağlantıyı kaldır',
      `${name} ile olan bağlantı kaldırılsın mı? Birbirinizin bağlantı listelerinden silinirsiniz.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Kaldır',
          style: 'destructive',
          onPress: () =>
            removeFriend.mutate(profile.id, {
              onSuccess: () => haptics.success(),
              onError: (error) => setActionError(error.message),
            }),
        },
      ],
    );
  };

  const confirmBlock = () => {
    setMenuOpen(false);""")

# Badge içine Kaldır butonu
old_badge = """                      <Ionicons name="people" size={16} color={theme.colors.success} />
                      <AppText variant="label" color="success">
                        Bağlantısınız
                      </AppText>
                    </View>"""
new_badge = """                      <Ionicons name="people" size={16} color={theme.colors.success} />
                      <AppText variant="label" color="success">
                        Bağlantısınız
                      </AppText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Bağlantıyı kaldır"
                        disabled={busy}
                        onPress={confirmRemoveFriend}
                        style={({ pressed }) => [
                          styles.removeFriend,
                          {
                            borderColor: theme.colors.danger,
                            opacity: pressed || busy ? 0.6 : 1,
                          },
                        ]}
                      >
                        <AppText variant="caption" color="danger">
                          Kaldır
                        </AppText>
                      </Pressable>
                    </View>"""
assert old_badge in s
s = s.replace(old_badge, new_badge)

# stil
s = s.replace(
  """  friendBadge: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,""",
  """  friendBadge: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,""")
s = s.replace(
  """    borderRadius: 16,
    minHeight: 50,
  },""",
  """    borderRadius: 16,
    minHeight: 50,
  },
  removeFriend: {
    marginLeft: 'auto',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },""", 1)

io.open(p, 'w', encoding='utf-8').write(s)
print('profile remove ok')
