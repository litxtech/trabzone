# -*- coding: utf-8 -*-
import io
p = 'src/features/profile/components/ProfileContentTabs.tsx'
s = io.open(p, encoding='utf-8').read()

s = s.replace(
  "import {\n  ActivityIndicator,\n  Pressable,",
  "import {\n  ActivityIndicator,\n  Alert,\n  Pressable,")

s = s.replace(
  "import { useFriends } from '../hooks/use-profile-view';",
  "import { useRemoveFriend } from '../hooks/use-friend-requests';\nimport { useFriends } from '../hooks/use-profile-view';")

s = s.replace(
  "  const friends = useFriends(userId, activeTab === 'friends' && !isNewsPublisher);",
  "  const friends = useFriends(userId, activeTab === 'friends' && !isNewsPublisher);\n  const removeFriend = useRemoveFriend();")

# friend row sonundaki rozet zincirinin ardına sahip için Kaldır butonu
old = """                  {friend.relation_to_me === 'friend' && !isOwner ? ("""
new = """                  {isOwner && friend.relation_to_me === 'friend' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${displayName} bağlantıdan çıkar`}
                      disabled={removeFriend.isPending}
                      onPress={() =>
                        Alert.alert(
                          'Bağlantıyı kaldır',
                          `${displayName} ile olan bağlantı kaldırılsın mı?`,
                          [
                            { text: 'Vazgeç', style: 'cancel' },
                            {
                              text: 'Kaldır',
                              style: 'destructive',
                              onPress: () => {
                                haptics.tap();
                                removeFriend.mutate(friend.user_id, {
                                  onError: () => haptics.error(),
                                });
                              },
                            },
                          ],
                        )
                      }
                      style={({ pressed }) => [
                        styles.friendRemove,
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
                  ) : friend.relation_to_me === 'friend' && !isOwner ? ("""
assert old in s
s = s.replace(old, new, 1)

# stil ekle — friendTag stilinin yanına
anchor = "  friendTag: {"
assert anchor in s
s = s.replace(
  anchor,
  """  friendRemove: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  friendTag: {""", 1)

io.open(p, 'w', encoding='utf-8').write(s)
print('tabs remove ok')
