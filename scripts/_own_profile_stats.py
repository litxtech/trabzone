# -*- coding: utf-8 -*-
import io
p = 'src/app/(app)/(tabs)/profile.tsx'
s = io.open(p, encoding='utf-8').read()

s = s.replace("import { ConnectionsSheet } from '@/features/profile/components/ConnectionsSheet';\n", "")
s = s.replace("import type { ConnectionKind } from '@/features/profile/services/social-service';\n", "")
s = s.replace(
  "import { useIncomingFriendRequestCount } from '@/features/profile/hooks/use-friend-requests';",
  "import { useIncomingFriendRequestCount } from '@/features/profile/hooks/use-friend-requests';\nimport { useFriendCount } from '@/features/profile/hooks/use-profile-view';")
s = s.replace(
  "  const pendingRequests = useIncomingFriendRequestCount();\n  const [connections, setConnections] = useState<ConnectionKind | null>(null);",
  "  const pendingRequests = useIncomingFriendRequestCount();\n  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile));")

old = """            <Stat
              value={profile.followers_count}
              label="Takipçi"
              onPress={() => setConnections('followers')}
            />
            <View style={[styles.statDivider, { backgroundColor: theme.colors.divider }]} />
            <Stat
              value={profile.following_count}
              label="Takip"
              onPress={() => setConnections('following')}
            />"""
new = """            <Stat value={friendCount.data ?? 0} label="Bağlantı" />"""
assert old in s
s = s.replace(old, new)

old2 = """      <ConnectionsSheet
        visible={connections !== null}
        userId={profile?.id ?? null}
        kind={connections ?? 'followers'}
        onClose={() => setConnections(null)}
      />

"""
assert old2 in s
s = s.replace(old2, "")

io.open(p, 'w', encoding='utf-8').write(s)
print('own profile ok')
