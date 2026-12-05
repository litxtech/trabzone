import { IsFocusedContext } from 'expo-router/build/react-navigation/core/useIsFocused';
import { use, useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * Barındıran ekran kullanıcı karşısındayken true döner: en yakın route
 * odakta (başka sekmeye geçilmemiş, üstüne ekran itilmemiş) VE uygulama
 * ön planda.
 *
 * JS tab navigator (expo-router js-tabs) ve yığın, odak dışı ekranları
 * sökmez — React tarafı çalışmaya devam eder: interval'lar, realtime
 * abonelikleri ve sonsuz animasyonlar görünmeyen ekranda da yük üretir.
 * Android'de bu boş iş hem cihazı ısıtır hem de sekme geçişinde JS iş
 * parçacığını meşgul ederek geçişi yavaşlatır. Pahalı işler bu bayrağa
 * bağlanır; ekran gerçekten görünürken davranış değişmez.
 *
 * Route ağacı dışında (sheet, root overlay, tab bar) focus bağlamı
 * bulunamaz; o durumda bileşen görünür sayılır ve yalnızca uygulamanın
 * ön planda olması denetlenir.
 */
export function useScreenActive(): boolean {
  // `useIsFocused()` bağlam yokken hata fırlatır; bağlamı doğrudan
  // okuyup yokluğunda "odakta" varsayarız (expo-router'ın
  // `useIsRouteFocused(undefined)` ile aynı davranış).
  const focused = use(IsFocusedContext) ?? true;
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  return focused && appActive;
}
