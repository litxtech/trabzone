# -*- coding: utf-8 -*-
import io

# 1) ProfileContentTabs: focusTab prop
p = 'src/features/profile/components/ProfileContentTabs.tsx'
s = io.open(p, encoding='utf-8').read()

s = s.replace("import { useState } from 'react';", "import { useEffect, useState } from 'react';")
s = s.replace(
  "type TabKey = 'posts' | 'media' | 'news' | 'reels' | 'friends' | 'saved' | 'listings' | 'trips';",
  "export type TabKey = 'posts' | 'media' | 'news' | 'reels' | 'friends' | 'saved' | 'listings' | 'trips';")
s = s.replace(
  """export type ProfileContentTabsProps = {
  username: string;
  userId: string;
  isOwner: boolean;
};""",
  """export type ProfileContentTabsProps = {
  username: string;
  userId: string;
  isOwner: boolean;
  /** Dışarıdan sekme atlama isteği — nonce her istekte artar. */
  focusTab?: { key: TabKey; nonce: number } | null;
};""")
s = s.replace(
  "export function ProfileContentTabs({ username, userId, isOwner }: ProfileContentTabsProps) {",
  "export function ProfileContentTabs({ username, userId, isOwner, focusTab }: ProfileContentTabsProps) {")
s = s.replace(
  "  const [tab, setTab] = useState<TabKey>(isNewsPublisher ? 'news' : 'posts');",
  """  const [tab, setTab] = useState<TabKey>(isNewsPublisher ? 'news' : 'posts');

  useEffect(() => {
    if (focusTab) {
      setTab(focusTab.key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTab?.nonce]);""")

io.open(p, 'w', encoding='utf-8').write(s)
print('tabs focusTab ok')

# 2) [username].tsx
p = 'src/app/(app)/profile/[username].tsx'
s = io.open(p, encoding='utf-8').read()

s = s.replace(
  "import { ProfileContentTabs } from '@/features/profile/components/ProfileContentTabs';",
  "import { ProfileContentTabs } from '@/features/profile/components/ProfileContentTabs';")
s = s.replace(
  "  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile && !profile.is_me));",
  "  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile && !profile.is_me));\n  const [friendsJump, setFriendsJump] = useState(0);")

s = s.replace(
  "            <Stat value={friendCount.data ?? 0} label=\"Bağlantı\" />",
  """            <Stat
              value={friendCount.data ?? 0}
              label="Bağlantı"
              onPress={() => {
                haptics.tap();
                setFriendsJump((n) => n + 1);
              }}
            />""")

s = s.replace(
  """            <ProfileContentTabs
              username={profile.username}
              userId={profile.id}
              isOwner={Boolean(profile.is_me)}
            />""",
  """            <ProfileContentTabs
              username={profile.username}
              userId={profile.id}
              isOwner={Boolean(profile.is_me)}
              focusTab={friendsJump > 0 ? { key: 'friends', nonce: friendsJump } : null}
            />""")

io.open(p, 'w', encoding='utf-8').write(s)
print('username jump ok')

# 3) (tabs)/profile.tsx
p = 'src/app/(app)/(tabs)/profile.tsx'
s = io.open(p, encoding='utf-8').read()

s = s.replace(
  "  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile));",
  "  const friendCount = useFriendCount(profile?.id ?? null, Boolean(profile));\n  const [friendsJump, setFriendsJump] = useState(0);")

s = s.replace(
  '            <Stat value={friendCount.data ?? 0} label="Bağlantı" />',
  """            <Stat
              value={friendCount.data ?? 0}
              label="Bağlantı"
              onPress={() => {
                haptics.tap();
                setFriendsJump((n) => n + 1);
              }}
            />""")

s = s.replace(
  "<ProfileContentTabs username={profile.username} userId={profile.id} isOwner />",
  """<ProfileContentTabs
            username={profile.username}
            userId={profile.id}
            isOwner
            focusTab={friendsJump > 0 ? { key: 'friends', nonce: friendsJump } : null}
          />""")

io.open(p, 'w', encoding='utf-8').write(s)
print('own profile jump ok')
