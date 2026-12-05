import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Avatar } from '@/components/ui';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

type Props = {
  onPress: () => void;
  caption?: string;
};

/**
 * Drawer'in ust kimlik alani. Kartsiz, modern yerlesim: gradyan halkali
 * avatar + isim/kullanici adi; dokununca profil acilir.
 */
export function DrawerIdentity({ onPress, caption }: Props) {
  const { theme } = useTheme();
  const { data: profile } = useMyProfile();

  const fullName = profile ? `${profile.first_name} ${profile.last_name}`.trim() : 'Trabzone üyesi';
  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Profilime git"
      onPress={onPress}
      style={({ pressed }) => [
        styles.root,
        {
          backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent',
          borderRadius: theme.radius.lg,
        },
      ]}
    >
      <View style={styles.avatarRing}>
        <LinearGradient
          colors={[theme.colors.primary, theme.colors.accent]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        <Avatar uri={avatarUrl} name={fullName} size={52} />
      </View>

      <View style={styles.text}>
        <View style={styles.nameRow}>
          <AppText variant="title" numberOfLines={1} style={styles.name}>
            {fullName}
          </AppText>
          {profile?.is_verified ? (
            <VerifiedBadge name="checkmark-circle" size={16} color={theme.colors.primary} />
          ) : null}
        </View>
        <AppText variant="caption" color="textSecondary" numberOfLines={1}>
          {profile ? `@${profile.username}` : 'Profil yükleniyor'}
        </AppText>
        {caption ? (
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {caption}
          </AppText>
        ) : null}
      </View>

      <Ionicons name="chevron-forward" size={18} color={theme.colors.textTertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  avatarRing: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  text: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { flexShrink: 1 },
});
