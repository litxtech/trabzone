import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader } from '@/components/ui';
import { useRouter } from '@/utils/router';
import { useTheme } from '@/theme/ThemeProvider';

import { useFeature } from '../hooks/use-feature-flags';

/**
 * Bayrağı kapalı bir özelliğin ekranını yerine koyar.
 * `feature` anahtarı kapalıysa `children` yerine kısa bir "kapalı" ekranı
 * çizilir; bayrak yönetici panelinden açılınca içerik anında geri gelir.
 */
export function FeatureGate({
  feature,
  title,
  children,
}: {
  feature: string;
  title: string;
  children: ReactNode;
}) {
  const enabled = useFeature(feature);
  if (!enabled) {
    return <FeatureDisabled title={title} />;
  }
  return <>{children}</>;
}

/**
 * Bir dizindeki tüm ekranları tek bayrakla kapar. `feature` kapalıysa alt
 * rotaların hiçbiri çizilmez — doğrudan bağlantıyla gelen kullanıcı bile
 * "kapalı" ekranını görür; bayrak açılınca içerik anında geri gelir.
 * Kullanım: <dizin>/_layout.tsx içinde `export default () => <FeatureGateLayout .../>`.
 */
export function FeatureGateLayout({ feature, title }: { feature: string; title: string }) {
  const { theme } = useTheme();
  const enabled = useFeature(feature);
  if (!enabled) {
    return <FeatureDisabled title={title} />;
  }
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: theme.colors.background },
      }}
    />
  );
}

export function FeatureDisabled({ title }: { title: string }) {
  const { theme } = useTheme();
  const router = useRouter();

  return (
    <Screen edges={['top', 'left', 'right']}>
      <ScreenHeader title={title} onBack={() => router.back()} />
      <View style={styles.body}>
        <View style={[styles.icon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name="power-outline" size={26} color={theme.colors.primaryDeep} />
        </View>
        <AppText variant="h3" align="center">
          Bu özellik şu an kapalı
        </AppText>
        <AppText variant="body" color="textSecondary" align="center">
          Yönetici tarafından geçici olarak devre dışı bırakıldı.
        </AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
});
