import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { haptics } from '@/utils/haptics';

import { FounderBadgeMark } from './FounderBadgeMark';
import { FounderInfoSheet, type FounderMemberHint } from './FounderInfoSheet';

type Props = {
  size?: number;
  /** Bilgi kartında profil çekmek ve doğru üye bilgisini göstermek için. */
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  member?: FounderMemberHint | null;
  /** false verilirse rozet tıklanamaz (örn. bağlam bilgisi yoksa). */
  pressable?: boolean;
};

/**
 * Tek ortak Kurucu Üye rozeti: kullanıcı adı yanında, avatar üzerinde,
 * gönderi/yorum üst bilgilerinde ve profil başlığında aynı bileşen kullanılır.
 * Dokunulduğunda FounderInfoSheet bilgi kartını açar.
 */
export function FounderBadge({
  size = 14,
  username,
  displayName,
  avatarUrl,
  member,
  pressable = true,
}: Props) {
  const [open, setOpen] = useState(false);
  const canOpen = pressable && Boolean(username || member?.number != null);

  const badge = <FounderBadgeMark size={size} />;

  return (
    <View style={styles.wrap}>
      {canOpen ? (
        <Pressable
          onPress={() => {
            haptics.selection();
            setOpen(true);
          }}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Kurucu Üye rozeti — bilgi kartını aç"
        >
          {badge}
        </Pressable>
      ) : (
        badge
      )}
      <FounderInfoSheet
        visible={open}
        onClose={() => setOpen(false)}
        username={username}
        displayName={displayName}
        avatarUrl={avatarUrl}
        member={member}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
