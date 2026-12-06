import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { BlurView } from 'expo-blur';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useUnreadMessageCount } from '@/features/messaging/hooks/use-chat';
import { AccountSwitcherSheet } from '@/features/accounts/components/AccountSwitcherSheet';
import {
  nextSwitchableAccountId,
  switchToAccount,
  useAccountStore,
} from '@/features/accounts/account-sessions';
import { AppText, Avatar } from '@/components/ui';
import { requestTabScrollTop } from '@/features/navigation/tab-scroll';
import { claimTabSwipeNav, TAB_SWIPE_VELOCITY } from '@/features/navigation/tab-swipe';
import { useFeatureFlags } from '@/features/flags/hooks/use-feature-flags';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useKeyboard } from '@/providers/keyboard';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';
import { tabBarCompact, tabBarHidden } from '@/features/navigation/tab-bar-anim';
import { TabIcon, type TabIconKind } from './tab-icons';

type TabConfig = {
  name: string;
  label: string;
  icon: TabIconKind;
};

/**
 * Alt menunun tek kaynagi. Orta slot mesajlar butonudur (header'dan
 * taşındı); içerik oluşturma + butonu artık başlıkta. İkonlar
 * `tab-icons`'daki Trabzone ailesinden gelir (pasif outline, aktif filled
 * — aynı geometri).
 */
export const TAB_CONFIG: TabConfig[] = [
  { name: 'feed', label: 'Akış', icon: 'home' },
  { name: 'discover', label: 'Keşfet', icon: 'compass' },
  { name: 'reels', label: 'Reels', icon: 'reels' },
  { name: 'profile', label: 'Profil', icon: 'user' },
];

export function AppTabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { theme } = useTheme();
  const router = useRouter();
  const { isVisible: keyboardVisible } = useKeyboard();
  const reduceMotion = useReduceMotion();
  const [accountsOpen, setAccountsOpen] = useState(false);
  // Bar sürüklemesinde parmağın üstünde durduğu sekme (routes index);
  // glow vurgusu için render'a taşınır.
  const [dragIndex, setDragIndex] = useState(-1);
  const queryClient = useQueryClient();
  const session = useAuthStore((state) => state.session);
  const hydrateAccounts = useAccountStore((state) => state.hydrate);
  const lastProfileTap = useRef(0);
  const switching = useRef(false);

  // Yönetici panelindeki `tab.*` / `module.*` bayrakları çubuğu canlı
  // yeniden şekillendirir; bayrak yoksa özellik açık sayılır.
  const flags = useFeatureFlags().data;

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

  const barStyle = useAnimatedStyle(() => {
    const off = Math.max(hidden.get(), tabBarHidden.get());
    return {
      transform: [{ translateY: off * 140 }],
      opacity: 1 - off,
    };
  });

  /**
   * Reels scroll'a duyarlı kompakt mod: kapsül, ikonlar ve orta buton
   * tek transform ile orantılı küçülür; ölçek merkezi alt kenar olduğundan
   * kapsül zeminden kopmaz, aynı merkez hizasında kalır.
   */
  const capsuleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(tabBarCompact.get(), [0, 1], [1, 0.8]) }],
  }));

  // Rota sirasindan bagimsiz olarak her zaman istenen sirada cizilir.
  const ordered = useMemo(
    () =>
      TAB_CONFIG.filter((config) => flags?.[`tab.${config.name}`] !== false)
        .map((config) => {
          const index = state.routes.findIndex((route) => route.name === config.name);
          return index >= 0 ? { config, route: state.routes[index]!, index } : null;
        })
        .filter(
          (
            item,
          ): item is { config: TabConfig; route: (typeof state.routes)[number]; index: number } =>
            Boolean(item),
        ),
    [state, flags],
  );

  // Orta slot artık mesajlar: "+" içerik oluşturma butonu başlığa taşındı.
  const centerOn = flags?.['module.messages'] !== false;
  const unreadMessages = useUnreadMessageCount();

  const activeColor = reelsActive ? '#FFFFFF' : theme.colors.primary;
  const inactiveColor = reelsActive ? 'rgba(255,255,255,0.58)' : theme.colors.textTertiary;
  // Dolgulu ikonların iç boşluğu: kapsül zemini yarı saydam olduğundan
  // düz kontrast renk kullanılır.
  const iconHoleColor = reelsActive ? '#0B1020' : '#FFFFFF';

  /**
   * Instagram tab-bar sürüklemesi: parmak çubuk üzerinde basılı tutulup
   * kaydırıldığında odak sekme parmağı canlı takip eder — sekme,
   * parmağın üstünde durduğu slot olur (orta + düğmesi sekme değildir,
   * üstünden geçişte sekme değişmez). Parmağın x'i satır koordinatına
   * çevrilir; sekme genişlikleri satır ölçüsünden hesaplanır. Hızlı
   * fiske kısa sürüklemelerde de bir sekme atlar. Ekran gövdesindeki
   * jestle (tabs `_layout`) aynı dokunuşun çakışmaması için her geçiş
   * `claimTabSwipeNav` sayacını damgalar. Dokunma/long-press etkilenmez:
   * pan yalnızca net yatay harekette devreye girer.
   */
  const swipePos = useRef(-1);
  const rowWidth = useRef(0);
  const barSwipePan = usePanGesture(
    useMemo(
      () => ({
        enabled: !keyboardVisible,
        activeOffsetX: [-24, 24] as [number, number],
        failOffsetY: [-24, 24] as [number, number],
        minPointers: 1,
        maxPointers: 1,
        runOnJS: true,
        onBegin: () => {
          swipePos.current = ordered.findIndex((item) => item.index === state.index);
        },
        onUpdate: (event: { x: number }) => {
          const total = ordered.length;
          const width = rowWidth.current;
          if (total < 2 || width <= 0 || swipePos.current < 0) {
            return;
          }
          // Orta mesajlar slotu sekme genişliğindedir; sürüklemede
          // uğranmaz — parmak üstünden geçerken hedef değişmez.
          const tabW = width / (total + (centerOn ? 1 : 0));
          const leftCount = Math.min(2, total);
          let pos: number | null;
          if (!centerOn) {
            pos = Math.min(Math.floor(event.x / tabW), total - 1);
          } else if (event.x < leftCount * tabW) {
            pos = Math.min(Math.floor(event.x / tabW), leftCount - 1);
          } else if (event.x < (leftCount + 1) * tabW) {
            pos = null;
          } else {
            pos = Math.min(
              leftCount + Math.floor((event.x - (leftCount + 1) * tabW) / tabW),
              total - 1,
            );
          }
          if (pos === null || pos < 0 || pos === swipePos.current) {
            return;
          }
          // claim her zaman geçer (0ms) ama sayacı damgalar: aynı
          // dokunuşun sonunda gövde jesti ikinci bir navigasyon üretmez.
          claimTabSwipeNav(0);
          swipePos.current = pos;
          setDragIndex(ordered[pos]!.index);
          haptics.selection();
          navigateToTab(ordered[pos]!.route.key);
        },
        onDeactivate: (event: { canceled: boolean; translationX: number; velocityX: number }) => {
          const total = ordered.length;
          const width = rowWidth.current;
          const tabW = total > 0 && width > 0 ? width / (total + (centerOn ? 1 : 0)) : 0;
          // Kısa ama hızlı fiske: parmak sekme genişliğinin yarısını
          // geçmeden bırakılırsa hız yönünde bir sekme daha atlar.
          if (
            !event.canceled &&
            swipePos.current >= 0 &&
            tabW > 0 &&
            Math.abs(event.translationX) < tabW * 0.6
          ) {
            const dir =
              event.velocityX <= -TAB_SWIPE_VELOCITY
                ? 1
                : event.velocityX >= TAB_SWIPE_VELOCITY
                  ? -1
                  : 0;
            const pos = swipePos.current + dir;
            if (dir && pos >= 0 && pos < total) {
              claimTabSwipeNav(0);
              haptics.selection();
              navigateToTab(ordered[pos]!.route.key);
            }
          }
          swipePos.current = -1;
          setDragIndex(-1);
        },
      }),
      [keyboardVisible, ordered, state.index, navigateToTab, centerOn],
    ),
  );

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
    // Sürükleme sırasında parmağın altındaki sekme: Instagram'daki gibi
    // geçiş hedefi yumuşak bir pill ile parlar, ikon hafif büyür.
    const glowing = index === dragIndex;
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
        {glowing ? (
          <View
            pointerEvents="none"
            style={[styles.tabGlow, { backgroundColor: theme.colors.primarySoft }]}
          />
        ) : null}
        <View style={glowing ? styles.tabIconGlow : undefined}>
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
                <TabIcon
                  kind="user"
                  filled={focused}
                  size={23}
                  color={focused ? activeColor : inactiveColor}
                  holeColor={iconHoleColor}
                />
              )}
            </View>
          ) : (
            <TabIcon
              kind={config.icon}
              filled={focused}
              size={23}
              color={focused ? activeColor : inactiveColor}
              holeColor={iconHoleColor}
            />
          )}
        </View>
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

  const capsuleBg = reelsActive
    ? 'rgba(10,14,26,0.74)'
    : Platform.OS === 'ios'
      ? // iOS'ta BlurView gerçek bulanıklık verir; zemin hafif kalır.
        'rgba(0,0,0,0)'
      : // Blur desteği olmayan/performansı düşük platformlarda yarı opak
        // cam rengi fallback'i kullanılır.
        theme.colors.glass;
  const capsuleBorder = reelsActive ? 'rgba(255,255,255,0.14)' : theme.colors.glassBorder;
  const blurTint = reelsActive || theme.scheme === 'dark' ? 'dark' : 'light';

  return (
    <>
      <Animated.View
        style={[styles.bar, { paddingBottom: Math.max(insets.bottom + 6, 14) }, barStyle]}
      >
        <GestureDetector gesture={barSwipePan}>
          <Animated.View style={[styles.capsule, capsuleStyle]}>
            {/* Zemin kendi katmanında kırpılır; satır içeriği kapsül sınırı
                içinde kalır. */}
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, styles.capsuleBg, { borderColor: capsuleBorder }]}
            >
              {Platform.OS === 'ios' ? (
                <BlurView
                  intensity={reelsActive ? 55 : 42}
                  tint={blurTint}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
              <View style={[StyleSheet.absoluteFill, { backgroundColor: capsuleBg }]} />
            </View>
            <View
              style={styles.row}
              onLayout={(e) => {
                rowWidth.current = e.nativeEvent.layout.width;
              }}
            >
              {left.map(({ route, index, config }) => renderTab(route, index, config))}

              {centerOn ? (
                <Pressable
                  accessibilityRole="tab"
                  accessibilityLabel={
                    unreadMessages > 0 ? `Mesajlar, ${unreadMessages} okunmamış` : 'Mesajlar'
                  }
                  onPress={() => {
                    haptics.selection();
                    router.push('/messages' as never);
                  }}
                  style={({ pressed }) => [styles.tab, pressed ? styles.sharePressed : null]}
                >
                  {/* Header'dan taşınan mesajlar: sekme ikonlarıyla aynı
                      boyda ince çizgili paper-plane; rozet ikonun üstünde. */}
                  <View>
                    <Ionicons
                      name="paper-plane-outline"
                      size={23}
                      color={reelsActive ? 'rgba(255,255,255,0.9)' : inactiveColor}
                    />
                    {unreadMessages > 0 ? (
                      <View
                        style={[
                          styles.tabBadge,
                          { backgroundColor: theme.colors.danger, borderColor: capsuleBorder },
                        ]}
                      >
                        <AppText variant="caption" color="#FFFFFF" allowFontScaling={false} style={styles.tabBadgeText}>
                          {unreadMessages > 99 ? '99+' : unreadMessages}
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                  <AppText
                    variant="caption"
                    style={[styles.tabLabel, { color: inactiveColor }]}
                    numberOfLines={1}
                  >
                    Mesajlar
                  </AppText>
                </Pressable>
              ) : null}

              {right.map(({ route, index, config }) => renderTab(route, index, config))}
            </View>
          </Animated.View>
        </GestureDetector>
      </Animated.View>

      <AccountSwitcherSheet visible={accountsOpen} onClose={() => setAccountsOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  // Yüzen kapsülün dış sarmalı: absolute konumlandırma sayesinde ekran
  // içeriği kapsülün arkasından akar (gerçek "floating" görünüm); zemin
  // tamamen saydam, kapsül yatay boşluklarla kenarlardan koparılır.
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 4,
    paddingHorizontal: 14,
    overflow: 'visible',
  },
  capsule: {
    // Ölçek animasyonunun merkezi alt kenar: kompakt modda kapsül zemine
    // doğru küçülür, yerinden zıplamaz.
    transformOrigin: 'bottom',
    // Kırpma iç katmandadır; burada görünür kalması iOS gölgesine izin verir.
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 18,
    elevation: 10,
  },
  capsuleBg: {
    borderRadius: 30,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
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
  // Sürükleme hedefi sekmeyi parlatır: zemine yumuşak bir pill döşenir,
  // ikon hafifçe büyür (Instagram tab-drag vurgusu).
  tabGlow: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 1,
    right: 1,
    borderRadius: 14,
  },
  tabIconGlow: { transform: [{ scale: 1.14 }] },
  avatarSlot: {
    width: 27,
    height: 27,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sharePressed: { opacity: 0.55, transform: [{ scale: 0.94 }] },
  // Mesaj rozet: ikonun sağ üstüne oturur, kapsül sınırını aşmaz.
  tabBadge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabBadgeText: { fontSize: 8.5, lineHeight: 11 },
});
