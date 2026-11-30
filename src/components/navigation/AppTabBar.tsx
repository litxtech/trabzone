import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { AccountSwitcherSheet } from '@/features/accounts/components/AccountSwitcherSheet';
import {
  nextSwitchableAccountId,
  switchToAccount,
  useAccountStore,
} from '@/features/accounts/account-sessions';
import { ShareSheet } from '@/components/navigation/ShareSheet';
import { AppText, Avatar } from '@/components/ui';
import { requestTabScrollTop } from '@/features/navigation/tab-scroll';
import { useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useKeyboard } from '@/providers/keyboard';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

type TabConfig = {
  name: string;
  label: string;
  icon: IconName;
  activeIcon: IconName;
};

/**
 * Alt menunun tek kaynagi. Mesajlar artik sekme degil; ust basliktaki mesaj
 * simgesi ve hamburger menuden acilir. Ortadaki + butonu yerinde kalir.
 */
export const TAB_CONFIG: TabConfig[] = [
  { name: 'feed', label: 'Akış', icon: 'home-outline', activeIcon: 'home' },
  { name: 'checkin', label: 'Buradayım', icon: 'location-outline', activeIcon: 'location' },
  { name: 'reels', label: 'Reels', icon: 'play-circle-outline', activeIcon: 'play-circle' },
  { name: 'profile', label: 'Profil', icon: 'person-outline', activeIcon: 'person' },
];

export function AppTabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { theme } = useTheme();
  const { isVisible: keyboardVisible } = useKeyboard();
  const reduceMotion = useReduceMotion();
  const [shareOpen, setShareOpen] = useState(false);
  const [accountsOpen, setAccountsOpen] = useState(false);
  const queryClient = useQueryClient();
  const session = useAuthStore((state) => state.session);
  const hydrateAccounts = useAccountStore((state) => state.hydrate);
  const lastProfileTap = useRef(0);
  const switching = useRef(false);

  // Yönetici panelindeki `tab.*` / `share.*` bayrakları çubuğu canlı
  // yeniden şekillendirir; bayrak yoksa özellik açık sayılır.
  const flags = useFeatureFlags().data;
  const flagOn = (key: string) => flags?.[key] !== false;

  // Profil sekmesi simge yerine kullanıcının kendi avatarnı gösterir.
  const { data: profile } = useMyProfile();
  const profileAvatar = mediaPublicUrl('avatar', profile?.avatar_path);
  const profileName = profile ? `${profile.first_name} ${profile.last_name}`.trim() : '';

  const hidden = useSharedValue(0);
  const focusedName = state.routes[state.index]?.name;
  const reelsActive = focusedName === 'reels';

  useEffect(() => {
    // Klavye acilip kapanirken cubuk hemen yerine otursun; 180ms'lik kayma
    // "takilma" gibi algilaniyordu. Animasyon kapatilmissa aninda atanir.
    hidden.set(
      reduceMotion
        ? keyboardVisible
          ? 1
          : 0
        : withTiming(keyboardVisible ? 1 : 0, { duration: 110 }),
    );
  }, [hidden, keyboardVisible, reduceMotion]);

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: hidden.get() * 110 }],
    opacity: 1 - hidden.get(),
  }));

  // Rota sirasindan bagimsiz olarak her zaman istenen sirada cizilir.
  const ordered = useMemo(
    () =>
      TAB_CONFIG.filter((config) => flags?.[`tab.${config.name}`] !== false)
        .map((config) => {
          const index = state.routes.findIndex((route) => route.name === config.name);
          return index >= 0 ? { config, route: state.routes[index]!, index } : null;
        })
        .filter((item): item is { config: TabConfig; route: (typeof state.routes)[number]; index: number } =>
          Boolean(item),
        ),
    [state, flags],
  );

  // Hiçbir paylaşım aksiyonu açık değilse orta + düğmesi de gizlenir.
  const shareActions = [
    'post',
    'activity',
    'photo',
    'video',
    'reel',
    'longvideo',
    'story',
    'live',
    'listing',
  ];
  const shareEnabled = shareActions.some((key) => flagOn(`share.${key}`));

  const activeColor = reelsActive ? '#FFFFFF' : theme.colors.primary;
  const inactiveColor = reelsActive ? 'rgba(255,255,255,0.58)' : theme.colors.textTertiary;

  // Profil sekmesine art arda iki kez dokunmak sıradaki hesaba geçer
  // (Instagram'daki hızlı hesap değiştirme). Geçilecek oturumu açık tek
  // hesap yoksa hesap seçici açılır.
  const quickSwitchAccount = async () => {
    if (switching.current) {
      return;
    }
    switching.current = true;
    try {
      await hydrateAccounts();
      const nextId = nextSwitchableAccountId(session?.user?.id ?? null);
      if (!nextId) {
        setAccountsOpen(true);
        return;
      }
      haptics.press();
      const result = await switchToAccount(nextId, queryClient);
      if (result.ok) {
        haptics.success();
      } else {
        setAccountsOpen(true);
      }
    } finally {
      switching.current = false;
    }
  };

  const renderTab = (route: (typeof state.routes)[number], index: number, config: TabConfig) => {
    const focused = state.index === index;
    return (
      <Pressable
        key={route.key}
        accessibilityRole="tab"
        accessibilityLabel={config.label}
        accessibilityState={{ selected: focused }}
        onPress={() => {
          if (config.name === 'profile') {
            const now = Date.now();
            if (now - lastProfileTap.current < 350) {
              lastProfileTap.current = 0;
              void quickSwitchAccount();
              return;
            }
            lastProfileTap.current = now;
          }
          const event = emitter.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            haptics.selection();
            navigateToTab(route.key);
            return;
          }
          // Zaten açık olan sekmeye yeniden basmak, ekranı en başa sarar
          // (akıştaki "en aşağıdayken ana sayfa butonu" davranışı). Ekran bir
          // dinleyici kaydetmemişse hiçbir şey olmaz; boşuna geri bildirim yok.
          if (focused && !event.defaultPrevented && requestTabScrollTop(config.name)) {
            haptics.selection();
          }
        }}
        onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
        style={styles.tab}
      >
        {config.name === 'profile' ? (
          <View
            style={[
              styles.avatarSlot,
              {
                borderColor: focused
                  ? reelsActive
                    ? '#FFFFFF'
                    : theme.colors.primary
                  : 'transparent',
              },
            ]}
          >
            {profileAvatar || profileName ? (
              <Avatar
                uri={profileAvatar}
                name={profileName}
                size={21}
                recycleKey={profile?.id ?? 'me'}
              />
            ) : (
              <Ionicons
                name={focused ? 'person' : 'person-outline'}
                size={22}
                color={focused ? activeColor : inactiveColor}
              />
            )}
          </View>
        ) : (
          <Ionicons
            name={focused ? config.activeIcon : config.icon}
            size={23}
            color={focused ? activeColor : inactiveColor}
          />
        )}
        <AppText
          variant="caption"
          style={[styles.tabLabel, { color: focused ? activeColor : inactiveColor }]}
          numberOfLines={1}
        >
          {config.label}
        </AppText>
      </Pressable>
    );
  };

  const left = ordered.slice(0, 2);
  const right = ordered.slice(2);

  return (
    <>
      <Animated.View
        style={[
          styles.bar,
          {
            backgroundColor: reelsActive ? 'rgba(6,9,18,0.94)' : theme.colors.tabBar,
            borderTopColor: reelsActive ? 'rgba(255,255,255,0.08)' : theme.colors.tabBarBorder,
            paddingBottom: Math.max(insets.bottom, 10),
          },
          barStyle,
        ]}
      >
        <View style={styles.row}>
          {left.map(({ route, index, config }) => renderTab(route, index, config))}

          {shareEnabled ? (
            <View style={styles.shareSlot}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="İçerik oluştur"
                hitSlop={8}
                onPress={() => {
                  haptics.press();
                  setShareOpen(true);
                }}
                style={({ pressed }) => [
                  styles.shareButton,
                  { transform: [{ scale: pressed ? 0.93 : 1 }] },
                ]}
              >
                <LinearGradient
                  colors={theme.gradients.primary}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.shareHighlight} pointerEvents="none" />
                <Ionicons name="add" size={29} color={theme.colors.onPrimary} />
              </Pressable>
            </View>
          ) : null}

          {right.map(({ route, index, config }) => renderTab(route, index, config))}
        </View>
      </Animated.View>

      <ShareSheet visible={shareOpen} onClose={() => setShareOpen(false)} />
      <AccountSwitcherSheet visible={accountsOpen} onClose={() => setAccountsOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    overflow: 'visible',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
    minHeight: 46,
  },
  tabLabel: { fontSize: 10.5, lineHeight: 13 },
  avatarSlot: {
    width: 27,
    height: 27,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareSlot: { width: 70, alignItems: 'center', justifyContent: 'center' },
  shareButton: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginTop: -8,
  },
  shareHighlight: {
    position: 'absolute',
    top: 1,
    left: 10,
    right: 10,
    height: 20,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
});
