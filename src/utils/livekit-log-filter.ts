type LiveKitClient = typeof import('livekit-client');

let installed = false;

/**
 * livekit-client, beklenen geçici bağlantı olaylarını error seviyesinde
 * basar ve her biri yeniden bağlanma döngüsünde tekrarlanır — kırmızı
 * LogBox spam'i üretmemek için yalnız bu mesajlar debug'a indirilir:
 * - "leave request while trying to (re)connect": resume sırasında
 *   sunucunun "ayrıl" yanıtı (kick, oturum zaman aşımı, aynı kimlikle
 *   başka cihazdan katılım).
 * - "error reading from signal stream": sinyal WebSocket'i aniden
 *   kapandı (arka plana geçiş, ağ değişimi, sunucu yeniden başlaması,
 *   aynı hesapla ikinci cihazın odaya girip eskisini düşürmesi).
 *   Motor zaten backoff ile yeniden bağlanmayı dener; kopmanın kendisi
 *   her denemede değil bir kez anlamlıdır.
 * - "Websocket connection could not be established": bir resume
 *   denemesi soketi kuramadı; sunucu/ağ kısa süreli yoksa her denemede
 *   tekrar basar. Gerçek bağlantı yokluğunda RoomEvent.Disconnected
 *   düşer ve oturum katmanı taze tokenla yeniden katılır — görünürlük
 *   kaybolmaz, yalnızca spam azalır.
 * - "Local fingerprint does not match identity" / "unable to set offer":
 *   reconnect sırasında publisher PC yeniden kurulurken havada kalan
 *   negotiate'in eski PC'nin offer'ını yeni PC'ye basması — tek seferlik
 *   yarış; motor tam reconnect ile toparlanır.
 * - "PC manager is closed": yayın bitirilip oda kapatıldıktan sonra
 *   havada kalan `onLocalTrackPublished` onayı kapalı PC yöneticisine
 *   düşer — kapanış yarışı, yayıncı tarafında tek seferlik; oturum
 *   zaten sonlanmış olduğu için işlevsel etkisi yoktur.
 * Diğer LiveKit loglarına dokunulmaz.
 */
export function installLiveKitLogFilter(lk?: LiveKitClient): void {
  if (installed) {
    return;
  }
  installed = true;
  const TRANSIENT = [
    'leave request while trying to (re)connect',
    'error reading from signal stream',
    'Websocket connection could not be established',
    'Local fingerprint does not match identity',
    'unable to set offer',
    'PC manager is closed',
  ];
  type LoglevelLike = {
    methodFactory: (
      methodName: string,
      level: number,
      loggerName: string | symbol,
    ) => (msg: unknown, context?: unknown) => void;
    rebuild?: () => void;
  };
  try {
    const client =
      lk ??
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo Go'da statik import bundle'i cokertebilir; tembel yukleme
      (require('livekit-client') as LiveKitClient);
    for (const name of Object.values(client.LoggerNames) as string[]) {
      const logger = client.getLogger(name) as unknown as LoglevelLike;
      const baseFactory = logger.methodFactory;
      logger.methodFactory = (methodName, level, loggerName) => {
        const raw = baseFactory(methodName, level, loggerName);
        if (methodName !== 'error') {
          return raw;
        }
        return (msg: unknown, context?: unknown) => {
          const text =
            (typeof msg === 'string' ? msg : ((msg as { message?: string })?.message ?? '')) +
            ((context as { message?: string })?.message ?? '') +
            ((context as { error?: { message?: string } })?.error?.message ?? '');
          if (TRANSIENT.some((fragment) => text.includes(fragment))) {
            console.debug(`[${String(loggerName)}]`, msg, context ?? '');
            return;
          }
          raw(msg, context);
        };
      };
      logger.rebuild?.();
    }
  } catch {
    // Filtre kurulamazsa hata görünür kalır; bağlantı işlevi etkilenmez.
  }
}
