import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import type { AudioRoomPerson } from '@/features/audio-rooms/types';
import { haptics } from '@/utils/haptics';

function displayName(person: { first_name?: string | null; last_name?: string | null; username?: string }) {
  const full = `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim();
  return full || person.username || 'Kullanıcı';
}

/**
 * Sahne altındaki dinleyici şeridi: ilk katılımcılar avatarla, gerisi
 * sayfalı listeden gelir. El kaldıranlar küçük işaret taşır.
 */
export function AudioRoomListenersStrip({
  items,
  total,
  onPressPerson,
  onPressAll,
}: {
  items: AudioRoomPerson[];
  total: number;
  onPressPerson?: (person: AudioRoomPerson) => void;
  onPressAll?: () => void;
}) {
  if (total === 0 && items.length === 0) {
    return null;
  }
  return (
    <View style={styles.wrap}>
      <View style={styles.header}>
        <AppText variant="caption" color="rgba(255,255,255,0.6)">
          Dinleyiciler
        </AppText>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            haptics.tap();
            onPressAll?.();
          }}
          hitSlop={8}
        >
          <AppText variant="caption" color="#8FB8FF">
            {total > 0 ? `${total.toLocaleString('tr-TR')} kişi` : ''}
          </AppText>
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        {items.map((person) => {
          const name = displayName(person);
          return (
            <Pressable
              key={person.user_id}
              accessibilityRole="button"
              accessibilityLabel={name}
              onPress={() => {
                haptics.tap();
                onPressPerson?.(person);
              }}
              style={({ pressed }) => [styles.item, { opacity: pressed ? 0.75 : 1 }]}
            >
              <View>
                <Avatar
                  uri={mediaPublicUrl('avatar', person.avatar_path)}
                  name={name}
                  size={36}
                  recycleKey={person.user_id}
                />
                {person.hand_raised ? (
                  <View style={styles.handBadge}>
                    <AppText style={styles.handEmoji}>✋</AppText>
                  </View>
                ) : null}
              </View>
              <AppText variant="caption" color="rgba(255,255,255,0.65)" numberOfLines={1}>
                {name.split(' ')[0]}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, paddingVertical: 4 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
  },
  row: { paddingHorizontal: 16, gap: 12 },
  item: { alignItems: 'center', width: 52, gap: 3 },
  handBadge: {
    position: 'absolute',
    right: -3,
    top: -3,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(20,26,46,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  handEmoji: { fontSize: 10 },
});
