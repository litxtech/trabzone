import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionSheet, AppText, Avatar } from '@/components/ui';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import type { SavedAccount } from '../saved-accounts';

type Props = {
  accounts: SavedAccount[];
  /** Oturumu açık olan hesap; tek dokunuşta doğrudan devam edilir. */
  activeId?: string | null;
  onPick: (account: SavedAccount) => void;
  onForget: (account: SavedAccount) => void;
};

const WEB_POINTER = Platform.OS === 'web' ? ({ cursor: 'pointer' } as unknown as object) : null;

const AVATAR_SIZE = 56;

/** Avatar altındaki kısa ad: uzun e-postalar satırı taşırmasın. */
function labelFor(account: SavedAccount): string {
  const name = account.name.trim();
  if (name) {
    return name.split(/\s+/)[0]!;
  }
  return account.email.split('@')[0] ?? account.email;
}

/**
 * Giriş formunun üstündeki "bu cihazda" hesap seçici.
 *
 * Hesaplar kart/liste olarak değil, yatayda kaydırılabilen avatarlar halinde
 * gösterilir. Bir avatara dokunmak e-posta alanını doldurur; oturumu hâlâ açık
 * olan hesapta doğrudan uygulamaya geçilir. Avatara basılı tutmak hesabı bu
 * cihazdan kaldırır (yanlışlıkla silinmesin diye onay istenir).
 */
export function SavedAccountsPicker({ accounts, activeId, onPick, onForget }: Props) {
  const { theme } = useTheme();
  const [pendingForget, setPendingForget] = useState<SavedAccount | null>(null);

  if (accounts.length === 0) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Ionicons name="shield-checkmark-outline" size={13} color={theme.colors.textSecondary} />
        <AppText variant="label" color="textSecondary" style={styles.headLabel}>
          Bu cihazda kayıtlı hesaplar
        </AppText>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        style={styles.scroll}
        contentContainerStyle={styles.rail}
      >
        {accounts.map((account) => {
          const active = Boolean(activeId && account.id === activeId);
          const name = account.name || account.email;
          return (
            <Pressable
              key={account.id}
              accessibilityRole="button"
              accessibilityLabel={
                active
                  ? `${name} hesabıyla devam et`
                  : `${account.email} e-postasını doldur`
              }
              accessibilityHint="Basılı tutarak bu hesabı cihazdan kaldırabilirsin"
              onPress={() => {
                haptics.selection();
                onPick(account);
              }}
              onLongPress={() => {
                haptics.tap();
                setPendingForget(account);
              }}
              delayLongPress={450}
              style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.75 : 1 }]}
            >
              <View style={styles.avatarWrap}>
                <Avatar
                  uri={mediaPublicUrl('avatar', account.avatarPath)}
                  name={name}
                  size={AVATAR_SIZE}
                  ring={active}
                  borderColor={theme.colors.success}
                  recycleKey={account.id}
                />
                {active ? (
                  <View
                    style={[
                      styles.activeDot,
                      { backgroundColor: theme.colors.success, borderColor: theme.colors.background },
                    ]}
                  >
                    <Ionicons name="checkmark" size={10} color={theme.colors.onPrimary} />
                  </View>
                ) : null}
              </View>
              <AppText
                variant="caption"
                color={active ? 'text' : 'textSecondary'}
                numberOfLines={1}
                style={styles.tileName}
              >
                {labelFor(account)}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      <AppText variant="caption" color="textTertiary">
        Bir hesaba dokunduğunda e-posta adresi doldurulur; şifren her zaman sende kalır.
        Kaldırmak için basılı tut.
      </AppText>

      <ActionSheet
        visible={pendingForget !== null}
        title="Hesabı cihazdan kaldır"
        message={
          pendingForget
            ? `${pendingForget.email}\n\nŞifren cihazda saklanmaz; yalnızca bu kısayol silinir.`
            : undefined
        }
        items={[
          {
            key: 'remove',
            label: 'Kaldır',
            icon: 'trash-outline',
            destructive: true,
          },
        ]}
        cancelLabel="Vazgeç"
        onClose={() => setPendingForget(null)}
        onSelect={(key) => {
          const account = pendingForget;
          setPendingForget(null);
          if (key === 'remove' && account) {
            haptics.tap();
            onForget(account);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headLabel: { letterSpacing: 0.2 },
  scroll: { marginHorizontal: -2 },
  rail: { gap: 16, paddingHorizontal: 2, paddingVertical: 2 },
  tile: { width: 64, alignItems: 'center', gap: 6, ...(WEB_POINTER ?? {}) },
  avatarWrap: { width: AVATAR_SIZE + 6, height: AVATAR_SIZE + 6, alignItems: 'center' },
  tileName: { fontSize: 11, lineHeight: 14, textAlign: 'center', maxWidth: 64 },
  activeDot: {
    position: 'absolute',
    right: 1,
    bottom: 1,
    width: 17,
    height: 17,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
