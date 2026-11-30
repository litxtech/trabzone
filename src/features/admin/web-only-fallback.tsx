import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, Screen, ScreenHeader } from '@/components/ui';
import { useRouter } from '@/utils/router';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Yönetim paneli artık yalnızca web derlemesinde bulunur.
 *
 * Gerçek ekranlar `src/app/admin/*.web.tsx` dosyalarındadır; Metro bu
 * dosyaları native (iOS/Android) paketine hiç almaz. Expo Router her
 * platform rotasının uzantısız bir yedeğini zorunlu tuttuğu için native
 * tarafta bu hafif bileşen kullanılır.
 *
 * Önceden burada `<Redirect href="/" />` vardı; `/admin/*` hedefli bir
 * bildirime dokunulduğunda ekran önce boş görünüyor, ardından kullanıcı ana
 * sayfaya atılıyordu. Artık neden açılmadığını açıklayan sade bir ekran
 * gösterilir; panel kodu cihazda çalışmaz.
 */
export default function AdminWebOnlyFallback() {
  const router = useRouter();
  const { theme } = useTheme();

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader
        title="Yönetim paneli"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/feed'))}
      />
      <View style={styles.body}>
        <View style={[styles.icon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="desktop-outline" size={26} color={theme.colors.primaryDeep} />
        </View>
        <AppText variant="h3" align="center">
          Bu sayfa yalnızca web panelinde açılır
        </AppText>
        <AppText variant="body" color="textSecondary" align="center">
          Yönetim ekranları uygulama derlemesinde yer almaz. Bilgisayardan
          admin.trabzoneapp.com adresinden panele giriş yapabilirsin.
        </AppText>
        <Button label="Ana sayfaya dön" onPress={() => router.replace('/feed')} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingBottom: 48,
  },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
