import { Platform } from 'react-native';

/**
 * Android hızlandırma ayarları.
 *
 * Tüm uygulama bu dosyadaki değerleri kullanır; böylece "Android'de daha hızlı
 * hissettir" kararı tek yerden verilir ve ekranlar arasında tutarlı kalır.
 * Android'de süreler kısalır, gereksiz görsel geçişler azalır; iOS tasarım dili
 * aynen korunur.
 */
export const isAndroid = Platform.OS === 'android';

export const perf = {
  /** Yığın geçişi: Android'de daha kısa; geri tuşu/geri kaydırma anında yanıt verir. */
  screenTransitionMs: isAndroid ? 150 : 180,

  /**
   * Açılış marka introsu. Android'de daha kısa tutulur: kullanıcı uygulamayı
   * daha erken kullanmaya başlar, aynı marka hissi korunur.
   */
  splashIntroMs: isAndroid ? 280 : 360,
  splashExitMs: isAndroid ? 140 : 180,

  /**
   * Medya geçişi. `skipOnCacheHit: 'all'` sayesinde cache'ten gelen görseller
   * cross-fade beklemeden çizilir; hızlı kaydırmada kare atlaması azalır.
   */
  imageTransition: {
    duration: isAndroid ? 90 : 140,
    skipOnCacheHit: 'all' as const,
  },

  /**
   * Sanallaştırılmış listelerde ekran dışında hazır tutulan alan (px).
   *
   * Android'de düşürülür: aynı anda ölçülen/çizilen hücre sayısı azalır. Akış
   * kartları (görsel + video + haber bloğu) ağır olduğu için düşük RAM'li
   * cihazlarda geniş `drawDistance` kaydırma sırasında kare düşmesine ve
   * görüntünün "titremesine" yol açıyordu. iOS tasarımı aynı kalır.
   */
  listDrawDistance: isAndroid ? 300 : 450,

  /**
   * Reels oynatıcı tamponu (tüm platformlar). Instagram hızına yaklaşmak için
   * ilk kareyi bekleten tampon küçük tutulur: ExoPlayer varsayılanı 20sn/2sn
   * ayrıştırır, AVPlayer `waitsToMinimizeStalling` ile temkinli davranır.
   * Kısa Reels videolarında 4sn ileri tampon + 1sn asgari yeterlidir; kalan
   * içerik oynatma sırasında arka planda dolar.
   */
  reelBuffer: {
    preferredForwardBufferDuration: 4,
    minBufferForPlayback: 1,
    maxBufferBytes: 16 * 1024 * 1024,
    prioritizeTimeOverSizeThreshold: true,
    waitsToMinimizeStalling: false,
  } as const,
} as const;
