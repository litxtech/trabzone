import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Trabzone Destekçisi rozeti — doğrulama tikinden ayrılması için kalp simgesi
 * ve opsiyonel "Destekçi" etiketi kullanır. Abonelik/deneme aktifken gösterilir.
 */
export function SupporterBadge({
  size = 13,
  showLabel = false,
}: {
  size?: number;
  showLabel?: boolean;
}) {
  const { theme } = useTheme();

  return (
    <View style={styles.wrap} accessibilityLabel="Trabzone Destekçisi">
      <Ionicons name="heart" size={size} color={theme.colors.primary} />
      {showLabel ? (
        <AppText
          variant="caption"
          color="primary"
          style={{ fontFamily: theme.typography.caption.fontFamily, fontWeight: '700' }}
        >
          Destekçi
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
});
