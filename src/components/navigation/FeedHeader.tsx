import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, BrandWordmark } from '@/components/ui';
import { useUnreadMessageCount } from '@/features/messaging/hooks/use-chat';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useDrawer } from '@/features/navigation/drawer-context';
import { useUnreadNotifications } from '@/features/notifications/hooks/use-notifications';
import { ShareStatusButton } from '@/features/share-center/components/ShareStatusButton';
import { useTheme } from '@/theme/ThemeProvider';
import { TrabzoneMessageIcon } from './tab-icons';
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
          <AppText variant="caption" color="#FFFFFF" allowFontScaling={false} style={styles.badgeText}>
            {badge > 99 ? '99+' : badge}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
});

/**
 * Mesajlar butonu: Trabzone'un özel çift balon ikonu. Okunmamış sayı
 * arttığında (yeni mesaj) ikona tek seferlik, kısa bir "nabız" ölçeği
 * uygulanır — sürekli titreşim yok.
 */
const MessagesHeaderAction = memo(function MessagesHeaderAction({
  badge,
  onPress,
}: {
  badge: number;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  const scale = useSharedValue(1);
  const prevBadge = useRef(badge);

  useEffect(() => {
    if (badge > prevBadge.current) {
      scale.value = withSequence(
        withTiming(1.18, { duration: 140 }),
        withTiming(1, { duration: 190 }),
      );
    }
    prevBadge.current = badge;
  }, [badge, scale]);

  const pulseStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  return (
    <HeaderAction
      label="Mesajlar"
      badge={badge}
      onPress={onPress}
      iconElement={
        <Animated.View style={pulseStyle}>
          <TrabzoneMessageIcon
            size={ICON_SIZE + 1}
            color={theme.colors.text}
            bg={theme.colors.background}
          />
        </Animated.View>
      }
    />
  );
});

/**
 * Ana sosyal akisin kompakt premium basligi.
 *
 * Sol: hamburger + "trabzone." markasi. Sag: arama, mesajlar, bildirimler.
 * Yolculuk ve harita buradan kaldirildi; ikisi de sol menude (DrawerMenu) ve
 * arama ekranindaki kesif kisayollarinda yer aliyor.
 *
 * Okunmamis sayilari yalnizca bu bilesen abone olur. Akis ekrani her 30 sn'de
 * bir yeniden cizilmez; FlashList kaydirma konumu korunur.
 */
export const FeedHeader = memo(function FeedHeader() {
  const { theme } = useTheme();
  const router = useRouter();
  const { open } = useDrawer();
  const insets = useSafeAreaInsets();
  const unreadMessages = useUnreadMessageCount();
  const { data: unreadNotifications } = useUnreadNotifications();
  const { data: profile } = useMyProfile();
  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const displayName = profile
    ? `${profile.first_name} ${profile.last_name}`.trim() || profile.username
    : 'Profil';

  const openSearch = useCallback(() => {
    router.push('/search' as never);
  }, [router]);

  const openMessages = useCallback(() => {
    router.push('/messages' as never);
  }, [router]);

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
      router.prefetch('/search' as never);
      router.prefetch('/messages' as never);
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
          {/* Marka yazisi + canli nokta: dokununca hava durumu onizlemesi. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hava durumunu göster"
            onPress={() => {
              haptics.tap();
              setWeatherOpen(true);
            }}
            style={({ pressed }) => [
              styles.brandPress,
              pressed ? styles.actionPressed : null,
            ]}
          >
            <BrandWordmark size={BRAND_SIZE} live />
          </Pressable>
        </View>

        <View style={styles.actions}>
          <HeaderAction icon="search-outline" label="Ara" onPress={openSearch} />
          <ShareStatusButton />
          <MessagesHeaderAction badge={unreadMessages} onPress={openMessages} />
          <HeaderAction
            icon="notifications-outline"
            label="Bildirimler"
            badge={unreadNotifications ?? 0}
            badgeColor={theme.colors.danger}
            onPress={openNotifications}
          />
        </View>
      </View>
      <WeatherPeek visible={weatherOpen} onClose={() => setWeatherOpen(false)} />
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
    top: 6,
    right: 5,
    minWidth: 16,
    height: 16,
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
});
