import Ionicons from '@expo/vector-icons/Ionicons';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useKonseyName } from '../hooks/use-konsey-name';

const USE_CASES: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
  {
    icon: 'alert-circle-outline',
    text: 'Doğal afet ve acil durumlarda toplu haberleşme',
  },
  {
    icon: 'musical-notes-outline',
    text: 'Eğlence, sohbet ve topluluk etkinlikleri',
  },
  {
    icon: 'megaphone-outline',
    text: 'Duyuru ve canlı tartışma — söz alıp herkese aynı anda ulaşma',
  },
];

const RULES = [
  'Söz almak için mikrofon düğmesine basılı tut, bırakınca söz iade edilir.',
  'Lütfen küfürlü, argo ve yanıltıcı konuşmalardan kaçın.',
  'Kuralları ihlal eden konuşmalar bildirilebilir; moderasyon söz hakkını kesebilir.',
];

/**
 * KONSEY bilgilendirme kartı: rail/ekran başlığındaki (i) düğmesinden
 * açılır. Alanın ne işe yaradığını ve konuşma kurallarını kısa,
 * okunabilir bir kartta anlatır.
 */
export function KonseyInfoSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const konseyName = useKonseyName();

  const close = () => {
    haptics.tap();
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              paddingBottom: insets.bottom + 16,
            },
          ]}
        >
          <View style={[styles.iconBadge, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="people" size={22} color={theme.colors.primary} />
          </View>
          <AppText variant="h3" align="center">
            {konseyName} nedir?
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            {konseyName}, Trabzone’da aynı anda herkesin kullanabildiği canlı
            sesli haberleşme alanıdır.
          </AppText>

          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            <View style={styles.section}>
              {USE_CASES.map((item) => (
                <View key={item.icon} style={styles.useRow}>
                  <View style={[styles.useIcon, { backgroundColor: theme.colors.inputBackground }]}>
                    <Ionicons name={item.icon} size={16} color={theme.colors.primary} />
                  </View>
                  <AppText variant="body" color="text" style={styles.useText}>
                    {item.text}
                  </AppText>
                </View>
              ))}
            </View>

            <View
              style={[
                styles.rulesCard,
                {
                  backgroundColor: theme.colors.warningSoft,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View style={styles.rulesTitleRow}>
                <Ionicons name="shield-checkmark-outline" size={15} color={theme.colors.warning} />
                <AppText variant="label" color="text">
                  Konuşma kuralları
                </AppText>
              </View>
              {RULES.map((rule) => (
                <View key={rule} style={styles.ruleRow}>
                  <View style={[styles.ruleDot, { backgroundColor: theme.colors.warning }]} />
                  <AppText variant="caption" color="textSecondary" style={styles.ruleText}>
                    {rule}
                  </AppText>
                </View>
              ))}
            </View>
          </ScrollView>

          <Button label="Anladım" onPress={close} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 18,
    gap: 10,
    maxHeight: '80%',
  },
  iconBadge: {
    alignSelf: 'center',
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flexGrow: 0 },
  section: { gap: 8, marginTop: 4 },
  useRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  useIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  useText: { flex: 1 },
  rulesCard: {
    marginTop: 12,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  rulesTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  ruleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  ruleDot: { width: 5, height: 5, borderRadius: 2.5, marginTop: 6 },
  ruleText: { flex: 1 },
});
