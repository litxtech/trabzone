import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { Keyboard, Platform } from 'react-native';
import {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useReduceMotion } from '@/perf/use-reduce-motion';

type KeyboardContextValue = {
  /** Animated height (px) that must be reserved at the bottom of a screen. */
  height: SharedValue<number>;
  /** Convenience flag for JS-side layout decisions (tab bar, sticky footers). */
  isVisible: boolean;
};

const KeyboardContext = createContext<KeyboardContextValue | null>(null);

const SHOW_EVENT = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
const HIDE_EVENT = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

/**
 * Android'de klavye olayı (`keyboardDidShow`) klavye **tamamlandıktan sonra**
 * gelir. Bu yüzden ayrılan boşluğu animasyonla büyütmek, klavye çoktan yerine
 * oturduktan sonra içeriği 200 ms boyunca yukarı kaydırmak demekti: her
 * form/sohbet ekranında görünen "titreme"nin kaynağı buydu. Ayrıca animasyonlu
 * `paddingBottom` her karede tüm ekranın yeniden ölçülmesine (Yoga relayout)
 * yol açar; uzun listelerde bu doğrudan kare düşmesidir.
 *
 * iOS'ta olay animasyonun başında geldiği için orada animasyon korunur.
 */
const ANIMATE_KEYBOARD_INSET = Platform.OS === 'ios';

/**
 * Tek bir klavye aboneligi tum uygulamayi besler.
 *
 * Android'de edge-to-edge zorunlu oldugu icin pencere artik klavye acilinca
 * kuculmuyor; bu yuzden yuksekligi biz yonetiyoruz. Klavye olaylari gercek
 * olcuyu verdigi icin hem iOS hem Android'de ayni sekilde calisir.
 *
 * DIKKAT: Android'de RN'in bildirdigi yukseklik klavyenin sistem cubugu
 * payini disarida birakir (`imeInsets.bottom - systemBars.bottom`). Bu degeri
 * dogrudan `paddingBottom` olarak kullanan ekranlar, alt guvenli alani da
 * kaldirdigi icin o kadar (gesture cubugunda ~24dp, 3 tuslu navigasyonda
 * ~48dp) eksik kalir ve giris alani klavyenin altina kayar. Bu yuzden
 * `Screen`, `useKeyboardBottomInset` ve modal tabanlari Android'de
 * `insets.bottom` payini ekler. Ham `height` degerini kullanacaksaniz ayni
 * duzeltmeyi siz de uygulayin.
 *
 * Animasyonlari kaldiran kullanicilarda yukseklik dogrudan atanir: klavye
 * acilirken araya giren animasyon kareleri olusmaz.
 */
export function KeyboardProvider({ children }: PropsWithChildren) {
  const height = useSharedValue(0);
  const [isVisible, setIsVisible] = useState(false);
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    const show = Keyboard.addListener(SHOW_EVENT, (event) => {
      const next = event.endCoordinates.height;
      height.set(
        reduceMotion || !ANIMATE_KEYBOARD_INSET
          ? next
          : withTiming(next, { duration: event.duration || 220 }),
      );
      setIsVisible(true);
    });

    const hide = Keyboard.addListener(HIDE_EVENT, (event) => {
      height.set(
        reduceMotion || !ANIMATE_KEYBOARD_INSET
          ? 0
          : withTiming(0, { duration: event.duration || 180 }),
      );
      setIsVisible(false);
    });

    // iOS'ta tahmin / otomatik doldurma cubugu yazmaya baslayinca klavyeyi
    // buyutuyor. Cerceve degisimini izlemezsek ayrilan bosluk eski (kucuk)
    // yukseklikte kalir ve yazarken yorum/mesaj alani klavyenin altina iner.
    const frame =
      Platform.OS === 'ios'
        ? Keyboard.addListener('keyboardWillChangeFrame', (event) => {
            const next = Math.max(event.endCoordinates.height, 0);
            height.set(
              reduceMotion ? next : withTiming(next, { duration: event.duration || 200 }),
            );
            setIsVisible(next > 0);
          })
        : null;

    return () => {
      show.remove();
      hide.remove();
      frame?.remove();
    };
  }, [height, reduceMotion]);

  // Web'de sanal klavye Keyboard event'i üretmez; mobil tarayıcılar
  // visualViewport'u küçültür. innerHeight - vv.height farkı klavye
  // payıdır — altındaki giriş alanları (sohbet yazma kutusu vb.) üstte kalır.
  // Tarayıcı araç çubuğu dalgalanması ~100px'in altında kaldığı için eşik
  // ona göre seçildi.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      return;
    }
    const vv = window.visualViewport;
    if (!vv) {
      return;
    }
    const update = () => {
      const covered = Math.max(window.innerHeight - vv.height - vv.offsetTop, 0);
      const next = covered > 140 ? covered : 0;
      height.set(next);
      setIsVisible(next > 0);
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    update();
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [height]);

  const value = useMemo<KeyboardContextValue>(() => ({ height, isVisible }), [height, isVisible]);

  return <KeyboardContext.Provider value={value}>{children}</KeyboardContext.Provider>;
}

export function useKeyboard(): KeyboardContextValue {
  const context = useContext(KeyboardContext);
  if (!context) {
    throw new Error('useKeyboard must be used inside <KeyboardProvider>');
  }
  return context;
}

/**
 * Alt panel (Modal) köküne uygulanan animasyonlu alt boşluk.
 *
 * Modal ayrı bir pencerede açıldığı için Android'de pencere klavye açılınca
 * küçülmüyor; iOS'ta da klavye pencereyi itmiyor. Paneli klavyenin üstünde
 * tutmak için klavye yüksekliğini kök kapsayıcıda ayırıyoruz.
 *
 * Android'de RN'in `keyboardDidShow` yüksekliği sistem çubuğu payını düşer
 * (`imeInsets.bottom - systemBars.bottom`); panel kökünde alttan güvenli alan
 * ayrıca verilmediği için o pay kadar eksik kalıp içerik klavyenin altına
 * kayıyordu. Eksik payı burada ekliyoruz.
 */
export function useKeyboardBottomInset() {
  const { height } = useKeyboard();
  const insets = useSafeAreaInsets();
  const barInset = Platform.OS === 'android' ? insets.bottom : 0;
  return useAnimatedStyle(() => {
    const heightValue = height.value;
    return { paddingBottom: heightValue > 0 ? heightValue + barInset : 0 };
  });
}
