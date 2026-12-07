import Ionicons from '@expo/vector-icons/Ionicons';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText, Button } from '@/components/ui';
import { useAdminMe } from '@/features/admin/hooks/use-admin';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';

import type { PropsWithChildren } from 'react';

/**
 * Native yönetim kapısı — web'deki AdminShell'in `useAdminMe` kontrolünün
 * mobil karşılığı. Oturum açık ama admin olmayan kullanıcıya panel
 * yerine "yetkisiz" ekranı gösterir; admin RPC'leri zaten sunucuda da
 * reddedilir, bu yalnızca doğru ekranı erken göstermek içindir.
 */
export function AdminGate({ children }: PropsWithChildren) {
  const { theme } = useTheme();
  const router = useRouter();
  const me = useAdminMe();

  if (me.isLoading) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator color={theme.colors.primary} size="large" />
        <AppText variant="body" color="textSecondary">
          Yönetim oturumu doğrulanıyor…
        </AppText>
      </View>
    );
  }

  if (me.isError || !me.data?.is_admin) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.colors.background, gap: 16 }]}>
        <View style={[styles.deniedIcon, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="shield-outline" size={26} color={theme.colors.danger} />
        </View>
        <AppText variant="h2">Yetkisiz erişim</AppText>
        <AppText variant="body" color="textSecondary" style={styles.deniedText}>
          Bu alan yalnızca yetkili Trabzone personeline açıktır. Yetkiniz olduğunu düşünüyorsanız
          sistem yöneticisiyle iletişime geçin.
        </AppText>
        <Button label="Ana sayfaya dön" variant="secondary" onPress={() => router.replace('/')} />
      </View>
    );
  }

  return children;
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  deniedIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deniedText: { textAlign: 'center' },
});
