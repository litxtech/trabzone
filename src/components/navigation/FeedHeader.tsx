import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ShareSheet } from '@/components/navigation/ShareSheet';
import { AppText, Avatar, BrandWordmark } from '@/components/ui';
import { useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useDrawer } from '@/features/navigation/drawer-context';
import { useUnreadNotifications } from '@/features/notifications/hooks/use-notifications';
import { ShareStatusButton } from '@/features/share-center/components/ShareStatusButton';
import { useTheme } from '@/theme/ThemeProvider';
import { WeatherPeek } from '@/features/weather/components/WeatherPeek';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

/**
 * Basligin sabit olculeri.
 *
 * 54 dp icerik yuksekligi + ust guvenli alan. Ikonlar 22 dp, dokunma alanlari
 * 44 dp: gorsel olarak kompakt, erisilebilirlikte tam hedef.
 */
const HEADER_HEIGHT = 54;
const ICON_SIZE = 22;
const ACTION_SIZE = 44;
const ACTION_GAP = 2;
const BRAND_SIZE = 21;

type HeaderActionProps = {
  icon?: IconName;
  /** Verilirse Ionicons yerine bu öğe çizilir (örn. Trabzone mesaj ikonu). */
  iconElement?: React.ReactNode;
  label: string;
  onPress: () => void;
  badge?: number;
  badgeColor?: string;
};

/**
 * Baslik ikonu: dairesel zemin, golge veya olcek animasyonu yok. Yalnizca
 * dokunma aninda hafif opaklik degisir; boylece ekran "titremis" gorunmez.
 */
const HeaderAction = memo(function HeaderAction({
  icon,
  iconElement,
  label,
  onPress,
  badge = 0,
  badgeColor,
}: HeaderActionProps) {
  const { theme } = useTheme();
  const showBadge = badge > 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={showBadge ? `${label}, ${badge} okunmamış` : label}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={({ pressed }) => [styles.action, pressed ? styles.actionPressed : null]}
    >
      {iconElement ?? (
        <Ionicons name={icon as IconName} size={ICON_SIZE} color={theme.colors.text} />
      )}
      {showBadge ? (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: badgeColor ?? theme.colors.primary,
              borderColor: theme.colors.background,
            },
          ]}
        >
          <AppText
            variant="caption"
            color="#FFFFFF"
            allowFontScaling={false}
            style={styles.badgeText}
          >
            {badge > 99 ? '99+' : badge}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
});

/**
 * İçerik oluşturma butonu: Instagram "oluştur" çizgisinde ince çizgili
 * köşeli kare içinde artı. Tab bar'dan başlığa taşındı; ShareSheet'i açar.
 */
const CreateHeaderAction = memo(function CreateHeaderAction({
  onPress,
}: {
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <HeaderAction
      label="İçerik oluştur"
      onPress={onPress}
      iconElement={
        <View style={[styles.createBox, { borderColor: theme.colors.text }]}>
          <Ionicons name="add" size={13} color={theme.colors.text} />
        </View>
      }
    />
  );
});

/**
 * Ana sosyal akisin kompakt premium basligi.
 *
 * Sol: hamburger + "trabzone." markasi. Sag: içerik oluştur (+), bildirimler.
 * Mesajlar tab bar'ın orta slotuna taşındı. Yolculuk ve harita sol menude
 * (DrawerMenu) ve arama ekranindaki kesif kisayollarinda yer aliyor.
 *
 * Okunmamis sayilari yalnizca bu bilesen abone olur. Akis ekrani her 30 sn'de
 * bir yeniden cizilmez; FlashList kaydirma konumu korunur.
 */
export const FeedHeader = memo(function FeedHeader() {
  const { theme } = useTheme();
  const router = useRouter();
  const { open } = useDrawer();
  const insets = useSafeAreaInsets();
  // Yönetici paneli `module.*` / `share.*` bayrakları başlık simgelerini
  // canlı gizler; hiçbir paylaşım aksiyonu açık değilse + butonu da gizlenir.
  const flags = useFeatureFlags().data;
  const notificationsOn = flags?.['module.notifications'] !== false;
  const shareOn = ['post', 'activity', 'photo', 'video', 'reel', 'longvideo', 'story', 'live', 'listing', 'poll'].some(
    (key) => flags?.[`share.${key}`] !== false,
  );
  const { data: unreadNotifications } = useUnreadNotifications();
  const { data: profile } = useMyProfile();
  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const displayName = profile
    ? `${profile.first_name} ${profile.last_name}`.trim() || profile.username
    : 'Profil';

  const openNotifications = useCallback(() => {
    router.push('/notifications' as never);
  }, [router]);

  // Hedef ekranlari onceden yukle: ilk dokunusta bekleme olusmaz. Prefetch
  // desteklenmeyen platformlarda sessizce atlanir.
  useEffect(() => {
    if (typeof router.prefetch !== 'function') {
      return;
    }
    const timer = setTimeout(() => {
      router.prefetch('/notifications' as never);
    }, 600);
    return () => clearTimeout(timer);
  }, [router]);

  return (
    <View
      style={[
        styles.container,
        {
          paddingTop: insets.top,
          backgroundColor: theme.colors.background,
        },
      ]}
    >
      <View style={styles.row}>
        <View style={styles.left}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Menüyü aç"
            onPress={() => open('main')}
            style={({ pressed }) => [styles.menu, pressed ? styles.actionPressed : null]}
          >
            <Avatar uri={avatarUrl} name={displayName} size={30} />
          </Pressable>
          {/* Marka yazisi: dokununca hava durumu onizlemesi. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hava durumunu göster"
            onPress={() => {
              haptics.tap();
              setWeatherOpen(true);
            }}
            style={({ pressed }) => [styles.brandPress, pressed ? styles.actionPressed : null]}
          >
            <BrandWordmark size={BRAND_SIZE} live dot={false} />
          </Pressable>
        </View>

        <View style={styles.actions}>
          <ShareStatusButton />
          {shareOn ? (
            <CreateHeaderAction onPress={() => setShareOpen(true)} />
          ) : null}
          {notificationsOn ? (
            <HeaderAction
              icon="notifications-outline"
              label="Bildirimler"
              badge={unreadNotifications ?? 0}
              badgeColor={theme.colors.danger}
              onPress={openNotifications}
            />
          ) : null}
        </View>
      </View>
      <WeatherPeek visible={weatherOpen} onClose={() => setWeatherOpen(false)} />
      <ShareSheet visible={shareOpen} onClose={() => setShareOpen(false)} />
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    // Ayirici cizgi, golge veya blur yok: baslik zeminle ayni yuzeyde kalir.
    width: '100%',
  },
  row: {
    height: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
    minWidth: 0,
  },
  menu: {
    width: ACTION_SIZE,
    height: ACTION_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandPress: {
    flexShrink: 1,
    minWidth: 0,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: ACTION_GAP,
  },
  action: {
    width: ACTION_SIZE,
    height: ACTION_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionPressed: {
    opacity: 0.55,
  },
  badge: {
    position: 'absolute',
    top: 7,
    right: 6,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 9,
    lineHeight: 12,
  },
  // Instagram "oluştur" simgesi: ince çizgili köşeli kare + artı.
  createBox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.6,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
