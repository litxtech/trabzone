import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Button } from '@/components/ui';
import {
  communityNameDative,
  useCommunityName,
} from '@/features/community/hooks/use-community-name';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

/**
 * Topluluk Masası ilk giriş bilgilendirme kartı.
 *
 * Hesaba bağlı `community_intro_seen_at` damgasıyla yalnızca bir kez
 * gösterilir; "Anladım, Katıl!" onayı sunucuya yazılır, başka cihazda
 * tekrar çıkmaz.
 */
export function CommunityIntroCard({
  visible,
  onJoin,
}: {
  visible: boolean;
  onJoin: () => void;
}) {
  const { theme } = useTheme();
  const communityName = useCommunityName();

  const join = useCallback(() => {
    haptics.tap();
    onJoin();
  }, [onJoin]);

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent>
      <View style={styles.backdrop}>
        <Pressable accessibilityLabel="Kapat" style={StyleSheet.absoluteFill} />
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.glassBorder },
          ]}
        >
          <View style={[styles.iconWrap, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="chatbubbles" size={26} color={theme.colors.primaryDeep} />
          </View>

          <AppText variant="h2" align="center">
            {communityNameDative(communityName)} Hoş Geldin!
          </AppText>

          <AppText variant="body" color="textSecondary" align="center" style={styles.body}>
            Burada söz sende!{'\n\n'}
            Trabzone hakkında isteklerinizi, önerilerinizi, şikâyetlerinizi ve
            fikirlerinizi rahatça paylaşabilirsiniz.{'\n\n'}
            İstediğiniz konuyu konuşabilir, diğer kullanıcılarla fikir
            alışverişinde bulunabilir ve düşüncelerinizi özgürce dile
            getirebilirsiniz.{'\n\n'}
            Burası hepimizin ortak alanı. Trabzone’yi birlikte geliştirelim!
          </AppText>

          <Button label="Anladım, Katıl!" onPress={join} fullWidth size="lg" />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 8, 20, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 24,
    gap: 14,
    alignItems: 'center',
  },
  iconWrap: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    lineHeight: 21,
  },
});
