import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';

import { AppText } from './AppText';

/**
 * Platform yetkilisi rozeti: moderatör/yönetici/süper yönetici rolü
 * sunucuda doğrulanır (`author_is_staff`); istemci yalnızca işareti boyar.
 * Gönderi ve yorum başlıklarında kullanıcı adının yanında görünür.
 */
export function StaffBadge({ size = 13 }: { size?: number }) {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.pill,
        { backgroundColor: theme.colors.primarySoft, borderColor: theme.colors.glassBorder },
      ]}
    >
      <Ionicons name="shield-checkmark" size={size - 3} color={theme.colors.primaryDeep} />
      <AppText variant="caption" color="primaryDeep" style={styles.label}>
        Yetkili
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: {
    fontSize: 10,
  },
});
