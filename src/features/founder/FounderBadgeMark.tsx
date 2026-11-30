import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

/**
 * Kurucu Üye rozetinin görsel çekirdeği — lacivert daire, altın çerçeve ve
 * altın onay işareti. Klasik mavi doğrulama tikinden ve destekçi kalp
 * rozetinden görsel olarak ayrılır.
 */
export const FOUNDER_GOLD = '#E9B949';
export const FOUNDER_NAVY = '#1B2A4A';

export function FounderBadgeMark({ size = 14 }: { size?: number }) {
  const iconSize = Math.max(7, Math.round(size * 0.68));
  return (
    <View
      style={[
        styles.badge,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: Math.max(1, size * 0.09),
        },
      ]}
      accessibilityLabel="Kurucu Üye rozeti"
    >
      <Ionicons name="checkmark" size={iconSize} color={FOUNDER_GOLD} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    backgroundColor: FOUNDER_NAVY,
    borderColor: FOUNDER_GOLD,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
