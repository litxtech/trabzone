import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useCallback } from 'react';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DrawerIdentity } from '@/components/navigation/DrawerIdentity';
import { DrawerDivider, DrawerRow, DrawerSection } from '@/components/navigation/DrawerRow';
import { DrawerStoreSection } from '@/components/navigation/DrawerStoreSection';
import { DrawerVersionCard } from '@/components/navigation/DrawerVersionCard';
import { AppText } from '@/components/ui';
import { useCommunityName } from '@/features/community/hooks/use-community-name';
import { useKonseyName } from '@/features/konsey/hooks/use-konsey-name';
import { useKonseyPrefs } from '@/features/konsey/konsey-store';
import { setKonseyHidden } from '@/features/konsey/session/konsey-session';
import { drawerIcon, useDrawerMenuItems, type DrawerItem } from '@/features/navigation/drawer-menu';
import { useSafetyState } from '@/features/safety/hooks/use-safety';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';

export function DrawerMenu({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const signOut = useAuthStore((state) => state.signOut);
  const { data: safety } = useSafetyState();
  // Menü öğeleri `drawer.menu` genel ayarından gelir: yönetici paneli
  // sıralamayı/görünürlüğü/bağlantıları düzenler; ayar yoksa varsayılan
  // liste kullanılır. `module.*` bayrakları ayrıca öğe bazında gizler.
  const groups = useDrawerMenuItems();
  // Akışta gizlenen KONSEY alanı buradan geri açılır.
  const konseyHidden = useKonseyPrefs((state) => state.hidden);
  const konseyName = useKonseyName();
  const communityName = useCommunityName();

  const go = useCallback(
    (href: string) => {
      // Önce hedefe git, sonra paneli kapat: kapanış animasyonu altındaki
      // ekranı gösterir; aksi halde panel aralanınca anasayfa görünüp
      // hemen ardından hedef sayfa itilir (çift geçiş hissi).
      router.navigate(href as never);
      onClose();
    },
    [onClose, router],
  );

  const confirmSignOut = useCallback(() => {
    onClose();
    // Alert on web has no confirm flow, sign out directly there.
    if (Platform.OS === 'web') {
      void signOut();
      return;
    }
    Alert.alert('Çıkış yap', 'Hesabından çıkmak istediğine emin misin?', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Çıkış Yap', style: 'destructive', onPress: () => void signOut() },
    ]);
  }, [onClose, signOut]);

  const renderRow = (item: DrawerItem) => (
    <DrawerRow
      icon={drawerIcon(item.icon)}
      // Konsey ve Topluluk Masası adları ayar dinamiğidir (`konsey.name`,
      // `community.name`); menü yapılandırmasında etiket girildiyse o baskın olur.
      label={
        item.id === 'konsey'
          ? item.label || konseyName
          : item.id === 'community'
            ? item.label || communityName
            : item.label ?? ''
      }
      hint={item.hint ?? undefined}
      tone={item.tone === 'default' ? undefined : item.tone}
      badge={item.badge === 'safety' ? (safety?.notifications_unread ?? 0) : 0}
      onPress={() => {
        if (item.href) go(item.href);
      }}
    />
  );

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={styles.flex}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 20 }]}
      showsVerticalScrollIndicator={false}
    >
      {/* Ana sayfa artik metin satiri degil, en ustte tek bir simge. */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ana sayfaya git"
          onPress={() => go('/feed')}
          hitSlop={8}
          style={({ pressed }) => [
            styles.homeButton,
            {
              backgroundColor: pressed ? theme.colors.primarySoft : theme.colors.surfaceMuted,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Ionicons name="home" size={20} color={theme.colors.primaryDeep} />
        </Pressable>
      </View>

      <DrawerIdentity onPress={() => go('/profile')} caption="Profilini görüntüle" />

      {groups.map((group) =>
        group.section.key === 'vitrin' ? (
          <DrawerStoreSection
            key={group.section.key}
            title={group.section.title}
            subtitle={group.section.subtitle}
            items={group.items}
          />
        ) : (
          <DrawerSection key={group.section.key} title={group.section.title}>
            {group.items.map((item, index) => (
              <View key={item.id}>
                {renderRow(item)}
                {/* Konsey satırının altında: akışta gizlenmişse geri
                    açma satırı — duruma bağlı yardımcı, menü
                    yapılandırmasının parçası değildir. */}
                {item.id === 'konsey' && konseyHidden ? (
                  <>
                    <DrawerDivider />
                    <DrawerRow
                      icon="eye-outline"
                      label={`${konseyName}'i akışta göster`}
                      onPress={() => {
                        onClose();
                        setKonseyHidden(false);
                      }}
                    />
                  </>
                ) : null}
                {index < group.items.length - 1 ? <DrawerDivider /> : null}
              </View>
            ))}
          </DrawerSection>
        ),
      )}

      {/*
        Yönetim paneli uygulamadan kaldırıldı; yalnızca web yönetim
        panelinden (admin.trabzoneapp.com/admin) erişilir. Uygulama
        derlemelerine panel kodu dahil edilmez.
      */}

      <View style={styles.bottom}>
        <DrawerVersionCard />
        <DrawerRow
          icon="log-out-outline"
          label="Çıkış Yap"
          tone="danger"
          onPress={confirmSignOut}
        />
        <AppText variant="caption" color="textTertiary" align="center" style={styles.legal}>
          Topluluk güvenliği önceliğimizdir.
        </AppText>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 12, paddingTop: 10, gap: 18 },
  topBar: { flexDirection: 'row', alignItems: 'center' },
  homeButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottom: { gap: 10, paddingTop: 4 },
  legal: { opacity: 0.8 },
});
