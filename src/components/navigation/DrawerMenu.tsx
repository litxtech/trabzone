import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from '@/utils/router';
import { useCallback, useRef } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DrawerIdentity } from '@/components/navigation/DrawerIdentity';
import { DrawerDivider, DrawerRow, DrawerSection } from '@/components/navigation/DrawerRow';
import {
  DEFAULT_SHARE_URL,
  DrawerStoreSection,
  SHARE_MESSAGE,
} from '@/components/navigation/DrawerStoreSection';
import { DrawerVersionCard } from '@/components/navigation/DrawerVersionCard';
import { AppText } from '@/components/ui';
import { useCommunityName } from '@/features/community/hooks/use-community-name';
import { usePublicSettings } from '@/features/flags/hooks/use-feature-flags';
import { useKonseyName } from '@/features/konsey/hooks/use-konsey-name';
import { useKonseyPrefs } from '@/features/konsey/konsey-store';
import { setKonseyHidden } from '@/features/konsey/session/konsey-session';
import { drawerIcon, useDrawerMenuItems, type DrawerItem } from '@/features/navigation/drawer-menu';
import { useSafetyState } from '@/features/safety/hooks/use-safety';
import { shareContent } from '@/features/share/share-action';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

export function DrawerMenu({ onClose }: { onClose: (href?: string) => void }) {
  const router = useRouter();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  const { data: safety } = useSafetyState();
  // Menü öğeleri `drawer.menu` genel ayarından gelir: yönetici paneli
  // sıralamayı/görünürlüğü/bağlantıları düzenler; ayar yoksa varsayılan
  // liste kullanılır. `module.*` bayrakları ayrıca öğe bazında gizler.
  const groups = useDrawerMenuItems();
  // Akışta gizlenen KONSEY alanı buradan geri açılır.
  const konseyHidden = useKonseyPrefs((state) => state.hidden);
  const konseyName = useKonseyName();
  const communityName = useCommunityName();
  // `support.whatsapp` genel ayarı: yönetici panelinden canlı değişir.
  const settings = usePublicSettings();
  const whatsappDisplay =
    typeof settings.data?.['support.whatsapp'] === 'string' &&
    (settings.data['support.whatsapp'] as string).trim()
      ? (settings.data['support.whatsapp'] as string)
      : '+90 532 449 43 74';
  const whatsappLink = `https://wa.me/${whatsappDisplay.replace(/\D/g, '')}`;

  const go = useCallback(
    (href: string) => {
      router.navigate(href as never);
      onClose(href);
    },
    [onClose, router],
  );

  // Native paylaşım sayfası açıkken ikinci bir tanesinin açılmasını engeller.
  const shareOpen = useRef(false);
  const shareApp = useCallback(() => {
    if (shareOpen.current) {
      return;
    }
    shareOpen.current = true;
    haptics.tap();
    void shareContent({
      title: "Trabzone'u paylaş",
      message: SHARE_MESSAGE,
      url: DEFAULT_SHARE_URL,
    }).finally(() => {
      shareOpen.current = false;
    });
  }, []);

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

      {groups
        // Destek ve güvenlik bölümü profil hamburger menüye taşındı; akış
        // menüsü artık yalnızca gezinme öğelerini gösterir (WhatsApp
        // iletişim kutusu alttaki alanda korunur).
        .filter((group) => group.section.key !== 'destek')
        .map((group) =>
        group.section.key === 'vitrin' ? (
          <DrawerStoreSection
            key={group.section.key}
            title={group.section.title}
            subtitle={group.section.subtitle}
            items={group.items}
            onClose={onClose}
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
        <View style={styles.supportBox}>
          <AppText variant="bodyStrong" align="center">
            Her zaman ulaşabilirsiniz
          </AppText>
          <AppText variant="caption" color="textTertiary" align="center">
            En küçük işlem için bile bize yazın.
          </AppText>
          <View style={styles.pillRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`WhatsApp destek hattı: ${whatsappDisplay}`}
              onPress={() => {
                haptics.tap();
                void Linking.openURL(whatsappLink).catch(() => undefined);
              }}
              style={({ pressed }) => [
                styles.actionPill,
                {
                  backgroundColor: pressed ? '#128C4B14' : '#25D36614',
                  borderColor: '#25D36655',
                },
              ]}
            >
              <Ionicons name="logo-whatsapp" size={15} color="#25D366" />
              <AppText variant="caption" style={styles.whatsappText}>
                Destek
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Trabzone'u arkadaşlarınla paylaş"
              onPress={shareApp}
              style={({ pressed }) => [
                styles.actionPill,
                {
                  backgroundColor: pressed ? theme.colors.primarySoft : theme.colors.surfaceMuted,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Ionicons name="share-social-outline" size={14} color={theme.colors.primaryDeep} />
              <AppText variant="caption" color="primaryDeep" style={styles.sharePillText}>
                Arkadaşlarınla paylaş
              </AppText>
            </Pressable>
          </View>
        </View>
        <DrawerVersionCard />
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
  supportBox: { alignItems: 'center', gap: 5 },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  whatsappText: { color: '#128C4B', fontWeight: '700', letterSpacing: 0.3 },
  sharePillText: { fontWeight: '600' },
  legal: { opacity: 0.8 },
});
