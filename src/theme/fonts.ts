import Ionicons from '@expo/vector-icons/Ionicons';
import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
import { Sora_600SemiBold, Sora_700Bold } from '@expo-google-fonts/sora';
import { FontDisplay, useFonts, type FontSource } from 'expo-font';
import { Platform } from 'react-native';

const BRAND_FONTS: Record<string, FontSource> = {
  ...Ionicons.font,
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  Sora_600SemiBold,
  Sora_700Bold,
};

/**
 * Web'de fontlar `public/fonts/` altındaki WOFF2 dosyalarından yüklenir.
 * TTF paket varlıkları (~470 KB) yerine latin alt kümesi + WOFF2 sıkıştırması
 * toplam ~200 KB indirir; `font-display: swap` FOIT'i de önler.
 */
const WEB_FONT_URLS: Record<string, string> = {
  // `Ionicons.font` aile adını 'ionicons' (küçük harf) olarak kaydeder.
  ionicons: '/fonts/Ionicons.woff2',
  Manrope_400Regular: '/fonts/Manrope_400Regular.woff2',
  Manrope_500Medium: '/fonts/Manrope_500Medium.woff2',
  Manrope_600SemiBold: '/fonts/Manrope_600SemiBold.woff2',
  Manrope_700Bold: '/fonts/Manrope_700Bold.woff2',
  Manrope_800ExtraBold: '/fonts/Manrope_800ExtraBold.woff2',
  Sora_600SemiBold: '/fonts/Sora_600SemiBold.woff2',
  Sora_700Bold: '/fonts/Sora_700Bold.woff2',
};

/**
 * Web'de `@font-face` kuralları `font-display: swap` ile üretilir; aksi halde
 * tarayıcı font inene kadar metni görünmez tutar (FOIT).
 */
const FONT_MAP: Record<string, FontSource> =
  Platform.OS === 'web'
    ? Object.fromEntries(
        Object.entries(BRAND_FONTS).map(([name, source]) => [
          name,
          WEB_FONT_URLS[name]
            ? { uri: WEB_FONT_URLS[name], display: FontDisplay.SWAP }
            : typeof source === 'number' || typeof source === 'string'
              ? { uri: source, display: FontDisplay.SWAP }
              : source,
        ]),
      )
    : BRAND_FONTS;

/**
 * Registers every brand font. The splash screen stays up until `loaded` is
 * true so the first frame never renders with a fallback typeface.
 *
 * İkon fontu da burada yüklenir: `@expo/vector-icons` fontu ilk ikonda tembel
 * yüklediği için ilk ekranda ikonlar bir kare boş görünüyordu. Splash
 * arkasında hazır olunca tüm ikonlar ilk karede çizilir.
 */
export const useBrandFonts = () => useFonts(FONT_MAP);
