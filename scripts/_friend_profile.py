p = 'src/app/(app)/profile/[username].tsx'
s = open(p, encoding='utf-8').read()

# hook: friend count
s = s.replace(
  "  const toggleFollow = useToggleFollow();",
  "  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile && !profile.is_me));\n  const toggleFollow = useToggleFollow();")

# connections state kaldır
s = s.replace(
  "  const [connections, setConnections] = useState<ConnectionKind | null>(null);\n", "")

# import useFriendCount
s = s.replace(
  "import { useProfileView } from '@/features/profile/hooks/use-profile-view';",
  "import { useFriendCount, useProfileView } from '@/features/profile/hooks/use-profile-view';")

old_actions = """                <View style={styles.actions}>
                  <Button
                    label={profile.i_follow ? 'Takibi bırak' : 'Takip et'}
                    variant={profile.i_follow ? 'outline' : 'primary'}
                    onPress={toggleFollowAction}
                    loading={toggleFollow.isPending}
                    disabled={busy && !toggleFollow.isPending}
                    leftIcon={
                      profile.i_follow ? undefined : (
                        <Ionicons name="person-add" size={16} color="#FFFFFF" />
                      )
                    }
                    style={styles.actionButton}
                  />

                  {profile.is_friend ? ("""
new_actions = """                <View style={styles.actions}>
                  {profile.is_friend ? ("""
assert old_actions in s
s = s.replace(old_actions, new_actions)

# friend_request_in butonu primary + icon
s = s.replace(
  """                    <Button
                      label="İsteği kabul et"
                      variant="secondary"
                      loading={respondRequest.isPending}
                      onPress={() =>""",
  """                    <Button
                      label="İsteği kabul et"
                      variant="primary"
                      loading={respondRequest.isPending}
                      leftIcon={
                        <Ionicons name="person-add" size={16} color="#FFFFFF" />
                      }
                      onPress={() =>""")

# Arkadaş ekle primary + icon
s = s.replace(
  """                    <Button
                      label="Arkadaş ekle"
                      variant="secondary"
                      loading={sendRequest.isPending}
                      disabled={!profile.accepts_friend_requests}
                      onPress={() =>""",
  """                    <Button
                      label="Arkadaş ekle"
                      variant="primary"
                      loading={sendRequest.isPending}
                      disabled={!profile.accepts_friend_requests}
                      leftIcon={
                        <Ionicons name="person-add" size={16} color="#FFFFFF" />
                      }
                      onPress={() =>""")

# stats: takipçi+takip -> arkadaş
old_stats = """            <Stat
              value={profile.followers_count}
              label="Takipçi"
              onPress={() => setConnections('followers')}
            />
            <View style={[styles.statDivider, { backgroundColor: theme.colors.divider }]} />
            <Stat
              value={profile.following_count}
              label="Takip"
              onPress={() => setConnections('following')}
            />
            <View style={[styles.statDivider, { backgroundColor: theme.colors.divider }]} />"""
new_stats = """            <Stat value={friendCount.data ?? 0} label="Arkadaş" />
            <View style={[styles.statDivider, { backgroundColor: theme.colors.divider }]} />"""
assert old_stats in s
s = s.replace(old_stats, new_stats)

# ConnectionsSheet kullanımı kaldır
s = s.replace("""      <ConnectionsSheet
        visible={connections !== null}
        userId={profile?.id ?? null}
        kind={connections ?? 'followers'}
        onClose={() => setConnections(null)}
      />

""", "")

# ConnectionsSheet + ConnectionKind import temizliği (kullanılmıyor artık)
s = s.replace("import { ConnectionsSheet } from '@/features/profile/components/ConnectionsSheet';\n", "")
s = s.replace("import type { ConnectionKind } from '@/features/profile/services/social-service';\n", "")

open(p, 'w', encoding='utf-8').write(s)
print('done')
