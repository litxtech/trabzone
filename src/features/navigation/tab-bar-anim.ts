import { makeMutable, withTiming, Easing } from 'react-native-reanimated';

/**
 * Yüzen tab kapsülünün kompakt/normal durumu.
 *
 * 0 = normal mod (tam boy kapsül), 1 = kompakt mod (orantılı küçülmüş).
 * Değer `makeMutable` ile UI thread'de yaşar: scroll worklet'i doğrudan
 * yazar, AppTabBar `useAnimatedStyle` ile okur — React render'a düşmez,
 * video oynatma etkilenmez.
 *
 * Şimdilik yalnızca Reels dikey pager'ı yazar (yukarı kaydır → kompakt,
 * aşağı kaydır → normal); yapı generic olduğu için başka dikey listeler de
 * aynı değere bağlanabilir.
 */
export const tabBarCompact = makeMutable(0);

const COMPACT_MS = 230;

/**
 * Worklet/JS ortak setter: hedef değere yumuşak geçiş. Aynı hedefe tekrar
 * tekrar yazmak timing'i yeniden başlatmaz (Reanimated aynı animasyonu
 * kısa devre yapar), yine de çağıran taraf yön değişimini kendisi süzer.
 */
export function animateTabBarCompact(target: 0 | 1) {
  'worklet';
  tabBarCompact.value = withTiming(target, {
    duration: COMPACT_MS,
    easing: Easing.out(Easing.cubic),
  });
}

/** Ekran odağı kaybedince kapsül anında normale döner (animasyonsuz). */
export function resetTabBarCompact() {
  tabBarCompact.value = 0;
}
