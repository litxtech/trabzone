import Ionicons from '@expo/vector-icons/Ionicons';
import type { StyleProp, TextStyle } from 'react-native';

import { useSettingsStore } from '@/stores/settings-store';

type VerifiedBadgeProps = {
  size?: number;
  color?: string;
  name?: 'checkmark-circle' | 'checkmark-circle-outline' | 'shield-checkmark';
  style?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
};

/**
 * Doğrulanmış hesap rozeti. Ayarlar → Görünüm → "Doğrulama rozetleri"
 * kapalıysa hiçbir yerde çizilmez; açıkken Ionicons tikini basar.
 */
export function VerifiedBadge({
  name = 'checkmark-circle',
  size = 14,
  color,
  style,
  accessibilityLabel = 'Doğrulanmış hesap',
}: VerifiedBadgeProps) {
  const show = useSettingsStore((state) => state.showVerifiedBadges);
  if (!show) {
    return null;
  }
  return (
    <Ionicons name={name} size={size} color={color} style={style} accessibilityLabel={accessibilityLabel} />
  );
}
