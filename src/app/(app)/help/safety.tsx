import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import type { ComponentProps } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Card } from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type IconName = ComponentProps<typeof Ionicons>['name'];

const RULES: { icon: IconName; title: string; body: string }[] = [
  {
    icon: 'call-outline',
    title: 'Dost Zorda acil servis değildir',
    body: 'Hayati tehlike, şiddet, ciddi yaralanma veya yangın durumunda çağrı açma — doğrudan 112 Acil\'i ara. Topluluk desteği profesyonel müdahalenin yerine geçmez.',
  },
  {
    icon: 'location-outline',
    title: 'Konumun kontrolünde',
    body: 'Tam adresin hiçbir zaman herkese açık gösterilmez. Çağrı kartlarında yalnızca ilçe veya ~1 km yaklaşık alan görünür; kesin konum ancak sen onayladığında yardımcınla paylaşılır.',
  },
  {
    icon: 'chatbubbles-outline',
    title: 'Güvenli iletişim',
    body: 'Teklif kabul edildiğinde iletişim uygulama içi mesajlaşmayla kurulur. Telefon numaran otomatik paylaşılmaz. Buluşacaksanız kalabalık ve aydınlık bir nokta seçin.',
  },
  {
    icon: 'shield-checkmark-outline',
    title: 'Engelleme ve bildirme',
    body: 'Seni rahatsız eden kullanıcıyı çağrı veya mesaj ekranından engelleyebilir ve bildirebilirsin. Bildirimler moderasyon ekibi tarafından incelenir.',
  },
  {
    icon: 'people-outline',
    title: 'Kimlik ve güven',
    body: 'Teklifleri değerlendirirken üyenin hesap geçmişini, doğrulama rozetini ve bağlantılarını incele. Yardım edenler profesyonel hizmet sağlayıcı değildir.',
  },
  {
    icon: 'medkit-outline',
    title: 'Sağlık sınırı',
    body: 'Sağlık kategorisi yalnızca erişim desteği içindir (eczaneye/hastaneye ulaşım gibi). Tıbbi tavsiye veya teşhis paylaşılmaz; acil tıbbi durumda 112.',
  },
];

export default function HelpSafetyScreen() {
  const { theme } = useTheme();
  const router = useRouter();

  return (
    <Screen edges={['top', 'left', 'right']}>
      <ScreenHeader title="Güvenlik ve Destek" onBack={() => router.back()} />
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="112 Acil'i ara"
          onPress={() => {
            haptics.warning();
            void Linking.openURL(Platform.OS === 'ios' ? 'telprompt:112' : 'tel:112').catch(() => undefined);
          }}
          style={({ pressed }) => [
            styles.emergency,
            { backgroundColor: theme.colors.dangerSoft, borderColor: theme.colors.danger, opacity: pressed ? 0.85 : 1 },
          ]}
        >
          <Ionicons name="call" size={22} color={theme.colors.danger} />
          <View style={styles.flex}>
            <AppText variant="bodyStrong" color="danger">
              112 Acil
            </AppText>
            <AppText variant="caption" color="textSecondary">
              Hayati tehlike durumunda beklemeden ara
            </AppText>
          </View>
        </Pressable>

        {RULES.map((rule) => (
          <Card key={rule.title} padding={14} style={styles.rule}>
            <View style={styles.ruleHead}>
              <View style={[styles.ruleIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name={rule.icon} size={17} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="bodyStrong" style={styles.flex}>
                {rule.title}
              </AppText>
            </View>
            <AppText variant="body" color="textSecondary">
              {rule.body}
            </AppText>
          </Card>
        ))}

        <AppText variant="caption" color="textTertiary" align="center">
          Dost Zorda topluluk dayanışmasıdır; yönetim moderasyon ve denetim
          kayıtlarıyla kötüye kullanımı izler.
        </AppText>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 14, gap: 12, paddingBottom: 40 },
  emergency: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  rule: { gap: 8 },
  ruleHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ruleIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
