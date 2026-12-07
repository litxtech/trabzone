import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { supabase } from '@/services/supabase/client';

type NotificationsModule = typeof import('expo-notifications');
type PermissionStatus = import('expo-notifications').NotificationPermissionsStatus;

let cached: NotificationsModule | null | undefined;

/**
 * expo-notifications native modülü yalnızca development/production build'de
 * bulunur. Web'de ve modülsüz ortamlarda null döner; uygulama push olmadan
 * (uygulama içi bildirim geçmişiyle) çalışmaya devam eder.
 */
export function notificationsModule(): NotificationsModule | null {
  if (cached !== undefined) return cached;
  if (Platform.OS === 'web') {
    cached = null;
    return cached;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cached = require('expo-notifications') as NotificationsModule;
  } catch {
    cached = null;
  }
  return cached;
}

export type PushRegistrationResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'unsupported' | 'denied' | 'no_project' | 'token_failed' | 'register_failed' };

/**
 * Android kanalları.
 *
 * Kanallar kullanıcı tarafından cihaz ayarlarından değiştirilebilir; burada
 * yalnızca ilk oluşturma ve varsayılan önem düzeyleri tanımlanır. Kanal
 * kimlikleri sunucudaki `push-dispatch` ile birebir aynı olmalıdır:
 *   social   → beğeni, yorum, takip, davet (varsayılan)
 *   messages → sohbet ve pazaryeri mesajları
 *   alerts   → sipariş, destek, güvenlik, yolculuk
 *   pharmacy → nöbetçi eczane duyuruları
 *   earthquake / earthquake-important / sports → kendi hatları
 *   prayer    → yerel planlanan ezan vakti bildirimleri (scheduler aynı id'yi kullanır)
 *
 * HIGH önemli kanallar uygulama arka plandayken de başlık (heads-up) olarak
 * görünür; bu yüzden günlük ve zamana duyarlı türler HIGH'dır.
 */
type ChannelDef = {
  id: string;
  name: string;
  description: string;
  importance: 'HIGH' | 'DEFAULT';
  /** Android kanal sesi: `res/raw` altındaki özel ses dosyası. */
  sound?: string;
};

const CHANNELS: ChannelDef[] = [
  { id: 'social', name: 'Sosyal etkileşimler', description: 'Beğeni, yorum, bağlantı ve davetler', importance: 'DEFAULT' },
  { id: 'messages', name: 'Mesajlar', description: 'Sohbet ve pazaryeri mesajları', importance: 'HIGH' },
  { id: 'alerts', name: 'Sipariş, destek ve güvenlik', description: 'Sipariş, destek, güvenlik ve yolculuk bildirimleri', importance: 'HIGH' },
  { id: 'pharmacy', name: 'Nöbetçi eczane', description: 'Günlük nöbetçi eczane duyuruları', importance: 'HIGH' },
  { id: 'earthquake', name: 'Deprem bildirimleri', description: 'Trabzone Deprem Merkezi kayıt bildirimleri', importance: 'DEFAULT', sound: 'earthquake_alert.wav' },
  { id: 'earthquake-important', name: 'Önemli deprem kayıtları', description: 'Büyüklüğü 4,0 ve üzeri deprem kayıtları', importance: 'HIGH', sound: 'earthquake_alert.wav' },
  { id: 'prayer', name: 'Ezan vakitleri', description: 'Namaz vakti bildirimleri', importance: 'HIGH' },
];

/** Özel ses taşıyan kanallar — ses değişikliğinde yeniden yaratılmaları gerekir. */
const SOUND_CHANNEL_IDS = new Set(CHANNELS.filter((c) => c.sound).map((c) => c.id));
/** Android kanal sesi oluşturulduktan sonra değiştirilemez; tek seferlik geçiş. */
const SOUND_MIGRATION_KEY = 'trabzone.push.channelSoundV1';

let channelsReady = false;

/** Tüm Android kanallarını oluşturur (idempotent, tek seferlik). */
export async function ensureNotificationChannels(): Promise<void> {
  const Notifications = notificationsModule();
  if (!Notifications || Platform.OS !== 'android' || channelsReady) return;
  try {
    // Cihazda zaten tanımlı kanallar için tekrar `setNotificationChannelAsync`
    // çağrılmaz: Android mevcut kanalın sesini/önemini sonradan değiştirmez,
    // üstelik bu çağrı her açılışta native tarafta hata logu üretiyordu.
    const existing = await Notifications.getNotificationChannelsAsync().catch(() => []);
    const known = new Set((existing ?? []).map((channel) => channel.id));
    let missing = CHANNELS.filter((channel) => !known.has(channel.id));

    // Android'de kanal sesi sonradan değiştirilemez: özel sesli kanallar
    // bir kez silinip yeniden oluşturulur. Bu, o kanallardaki kullanıcı
    // özelleştirmelerini sıfırlar (önem/ses bizde tanımlı zaten).
    let soundMigrated = true;
    try {
      soundMigrated = (await AsyncStorage.getItem(SOUND_MIGRATION_KEY)) === '1';
    } catch {
      soundMigrated = true;
    }
    if (!soundMigrated) {
      for (const id of SOUND_CHANNEL_IDS) {
        await Notifications.deleteNotificationChannelAsync(id).catch(() => undefined);
      }
      const already = new Set(missing.map((channel) => channel.id));
      missing = [
        ...missing,
        ...CHANNELS.filter((channel) => SOUND_CHANNEL_IDS.has(channel.id) && !already.has(channel.id)),
      ];
    }

    await Promise.all(
      missing.map((channel) =>
        Notifications.setNotificationChannelAsync(channel.id, {
          name: channel.name,
          description: channel.description,
          importance:
            channel.importance === 'HIGH'
              ? Notifications.AndroidImportance.HIGH
              : Notifications.AndroidImportance.DEFAULT,
          // Özel ses dosyası `res/raw` altında; SoundResolver uzantıyı atıp
          // kaynak adını çözer. 'default' yazmak native tarafta "dosya yok"
          // hatası ürettiği için yalnızca gerçek dosya adı verilir.
          ...(channel.sound ? { sound: channel.sound } : {}),
          enableVibrate: true,
          // Simge rozeti: destekleyen başlatıcılarda okunmamış sayısını gösterir.
          showBadge: true,
          enableLights: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        }),
      ),
    );
    if (!soundMigrated) {
      try {
        await AsyncStorage.setItem(SOUND_MIGRATION_KEY, '1');
      } catch {
        // Depolama yoksa geçiş bir sonraki açılışta tekrar dener; zararsız.
      }
    }
    channelsReady = true;
  } catch {
    // Kanal oluşturma başarısız olsa da push gönderimi "social" varsayılanına düşer.
  }
}

/** Geriye dönük ad: deprem ekranları bu adı çağırıyordu. */
export const ensureEarthquakeChannels = ensureNotificationChannels;

/**
 * Sistem bildirimi kategori kimlikleri — `push-dispatch`'teki
 * CATEGORY_BY_KIND ile birebir aynı olmalı. Kategori tanınmazsa bildirim
 * düğmesiz görünür; bu yüzden yeni eylem eklerken önce istemci yayına
 * alınır, sonra sunucu tarafı açılır.
 */
export const PUSH_CATEGORY_MESSAGE_REPLY = 'message_reply';
export const PUSH_CATEGORY_COMMENT_REPLY = 'comment_reply';
export const PUSH_CATEGORY_EARTHQUAKE = 'earthquake';
/** Ezan bildirimleri: uzun çalan ses için "Durdur" eylemi. */
export const PUSH_CATEGORY_PRAYER = 'prayer';
export const PUSH_ACTION_PRAYER_STOP = 'prayer_stop';
/** Yanıt eyleminin actionIdentifier değeri; PushBridge bunu dinler. */
export const PUSH_REPLY_ACTION_ID = 'reply';
/** Deprem bildirimindeki "kapat" eylemi; PushBridge tercih ekranına götürür. */
export const PUSH_ACTION_EARTHQUAKE_MUTE = 'earthquake_mute';

let categoriesReady = false;

/**
 * Sistem bildirimi eylem kategorilerini kaydeder (idempotent).
 *
 * iOS `aps.category`, Android `data.categoryId` ile eşleşir; metin girişli
 * "Yanıtla" düğmesi `userText` alanında yanıtı teslim eder. Kategoriler
 * uygulama açılışında bir kez kaydedilir; sistem onları sonraki
 * bildirimlerde kullanır.
 */
export async function ensureNotificationCategories(): Promise<void> {
  const Notifications = notificationsModule();
  if (!Notifications || categoriesReady) return;
  try {
    const replyAction = {
      identifier: PUSH_REPLY_ACTION_ID,
      buttonTitle: 'Yanıtla',
      textInput: {
        submitButtonTitle: 'Gönder',
        placeholder: 'Yanıtını yaz…',
      },
    };
    await Promise.all([
      Notifications.setNotificationCategoryAsync(PUSH_CATEGORY_MESSAGE_REPLY, [
        replyAction,
      ]),
      Notifications.setNotificationCategoryAsync(PUSH_CATEGORY_COMMENT_REPLY, [
        replyAction,
      ]),
      Notifications.setNotificationCategoryAsync(PUSH_CATEGORY_EARTHQUAKE, [
        {
          identifier: PUSH_ACTION_EARTHQUAKE_MUTE,
          buttonTitle: 'Bildirimleri kapat',
          options: { opensAppToForeground: true },
        },
      ]),
      // Ezan: uzun ses dosyası çalarken kullanıcı "Durdur"a basınca
      // PushBridge gösterilen ezan bildirimlerini kapatır; Android'de
      // bildirim kapanınca sesi de kesilir.
      Notifications.setNotificationCategoryAsync(PUSH_CATEGORY_PRAYER, [
        {
          identifier: PUSH_ACTION_PRAYER_STOP,
          buttonTitle: 'Durdur',
          options: { opensAppToForeground: true },
        },
      ]),
    ]);
    categoriesReady = true;
  } catch {
    // Kategori kaydı başarısızsa bildirimler düğmesiz görünmeye devam eder.
  }
}

/**
 * iOS'ta "geçici onay" (provisional) da bildirim teslim eder; `granted`
 * alanı bu durumda false dönebildiği için ayrıca kontrol edilir.
 */
function isGranted(Notifications: NotificationsModule, settings: PermissionStatus): boolean {
  if (settings.granted) return true;
  if (Platform.OS !== 'ios') return false;
  return (
    settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
    settings.ios?.status === Notifications.IosAuthorizationStatus.EPHEMERAL
  );
}

export async function currentPermission(): Promise<'granted' | 'denied' | 'undetermined' | 'unsupported'> {
  const Notifications = notificationsModule();
  if (!Notifications) return 'unsupported';
  try {
    const settings = await Notifications.getPermissionsAsync();
    if (isGranted(Notifications, settings)) return 'granted';
    return settings.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'unsupported';
  }
}

function projectId(): string | null {
  return (
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
    Constants.easConfig?.projectId ??
    null
  );
}

/** Cihazda en son kaydedilen token; uygulama yeniden açıldığında gereksiz RPC olmasın. */
const TOKEN_KEY = 'trabzone.push.token';
const TOKEN_SYNCED_AT_KEY = 'trabzone.push.syncedAt';
/**
 * Sunucu bir token'ı `DeviceNotRegistered` ile geçersiz işaretlerse istemci
 * bunu bilemez; kayıt tazelenene kadar push kesilir. 12 saatlik pencere bu
 * durumda bir gün boyunca sessiz kalmaya yol açıyordu. Saatte bir yapılan tek
 * RPC maliyetsizdir ve ölü token en geç bir saat içinde yeniden kaydolur.
 */
const RESYNC_AFTER_MS = 60 * 60_000;

/** FCM/APNs token üretimi soğuk açılışta ilk denemede hazır olmayabilir. */
function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(run: () => Promise<T>, delays: number[]): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (attempt < delays.length) await sleep(delays[attempt]!);
    }
  }
  throw lastError;
}

let lastSynced: { token: string; at: number } | null = null;
let inFlight: Promise<PushRegistrationResult> | null = null;

async function readStoredToken(): Promise<{ token: string | null; syncedAt: number }> {
  try {
    const [token, syncedAt] = await Promise.all([
      AsyncStorage.getItem(TOKEN_KEY),
      AsyncStorage.getItem(TOKEN_SYNCED_AT_KEY),
    ]);
    return { token, syncedAt: Number(syncedAt ?? 0) || 0 };
  } catch {
    return { token: null, syncedAt: 0 };
  }
}

async function storeToken(token: string): Promise<void> {
  try {
    await AsyncStorage.multiSet([
      [TOKEN_KEY, token],
      [TOKEN_SYNCED_AT_KEY, String(Date.now())],
    ]);
  } catch {
    // Depolama yoksa her açılışta yeniden kayıt denenir; zararsız.
  }
}

/**
 * İzin ister (gerekirse), Expo push token alır ve sunucuya kaydeder.
 * `prompt: false` iken izin penceresi açılmaz; yalnızca mevcut izinle kayıt
 * tazelenir (oturum açılışında sessiz yenileme için).
 *
 * Token üretimi ve kayıt hatası kısa bir geri çekilmeyle yeniden denenir:
 * Android'de Firebase ilk açılışta hazır olmayabilir, iOS'ta ağ geçişi
 * sırasında istek düşebilir. 12 saat içinde aynı token için RPC tekrarlanmaz;
 * eşzamanlı çağrılar tek istekte birleşir.
 */
export async function registerForPush(options: {
  prompt: boolean;
  /** Tazelik penceresini atla: öne gelme gibi kurtarma anlarında token'ı hemen yeniden kaydet. */
  force?: boolean;
}): Promise<PushRegistrationResult> {
  if (inFlight) return inFlight;

  inFlight = (async (): Promise<PushRegistrationResult> => {
    const Notifications = notificationsModule();
    if (!Notifications) return { ok: false, reason: 'unsupported' };

    let settings = await Notifications.getPermissionsAsync();
    if (!isGranted(Notifications, settings) && options.prompt && settings.canAskAgain) {
      // Android 13+: izin penceresi kanal oluşturulduktan sonra gösterilir.
      await ensureNotificationChannels();
      settings = await Notifications.requestPermissionsAsync();
    }
    if (!isGranted(Notifications, settings)) return { ok: false, reason: 'denied' };

    await ensureNotificationChannels();

    const project = projectId();
    if (!project) return { ok: false, reason: 'no_project' };

    let token: string;
    try {
      token = await withRetry(
        async () => (await Notifications.getExpoPushTokenAsync({ projectId: project })).data,
        [600, 1_500, 3_000],
      );
    } catch {
      return { ok: false, reason: 'token_failed' };
    }

    const stored = await readStoredToken();
    const freshInMemory =
      !options.force && lastSynced?.token === token && Date.now() - lastSynced.at < RESYNC_AFTER_MS;
    const freshOnDisk =
      !options.force && stored.token === token && Date.now() - stored.syncedAt < RESYNC_AFTER_MS;
    if (freshInMemory || freshOnDisk) {
      lastSynced = { token, at: Date.now() };
      return { ok: true, token };
    }

    try {
      await withRetry(
        async () => {
          const { error } = await supabase.rpc('push_device_register', {
            p_token: token,
            p_platform: Platform.OS,
            p_device_id: await installationId(),
            p_app_version: Constants.expoConfig?.version ?? null,
            p_os_version: String(Platform.Version ?? ''),
          });
          if (error) throw error;
        },
        [1_000, 3_000],
      );
    } catch {
      lastSynced = null;
      return { ok: false, reason: 'register_failed' };
    }

    await storeToken(token);
    lastSynced = { token, at: Date.now() };
    return { ok: true, token };
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}

/**
 * Oturum açıkken sessiz tazeleme; hata yutulur (akış bloklanmaz).
 * `force: true` tazelik penceresini atlar — uygulama öne geldiğinde sunucuda
 * `DeviceNotRegistered` ile düşmüş token'ların bir saat beklemeden hemen
 * yeniden kaydolmasını sağlar.
 */
export async function refreshPushRegistration(options?: { force?: boolean }): Promise<void> {
  try {
    await registerForPush({ prompt: false, force: options?.force });
  } catch {
    // Sessiz tazeleme başarısızsa bir sonraki tetikte tekrar denenir.
  }
}

const PERMISSION_PROMPTED_KEY = 'trabzone.push.permissionPrompted';

/**
 * İlk oturum açılışında bildirim izni ister — en fazla bir kez.
 *
 * Kullanıcı daha önce izin penceresini gördüyse (kabul veya ret) tekrar
 * sorulmaz; `canAskAgain=false` olan "reddedildi" durumunda da sistem
 * penceresi açılamayacağı için doğrudan kayıt tazelemesine düşülür.
 * Web'de ve modülsüz ortamlarda sessizce çıkılır.
 */
export async function maybePromptPushPermission(): Promise<void> {
  const Notifications = notificationsModule();
  if (!Notifications || Platform.OS === 'web') return;
  try {
    const settings = await Notifications.getPermissionsAsync();
    if (isGranted(Notifications, settings)) {
      await refreshPushRegistration();
      return;
    }
    if (!settings.canAskAgain) {
      // Kalıcı ret: sistem penceresi gösterilemez, sessiz tazeleme yeterli.
      await refreshPushRegistration();
      return;
    }
    const prompted = await AsyncStorage.getItem(PERMISSION_PROMPTED_KEY);
    if (prompted) {
      await refreshPushRegistration();
      return;
    }
    await AsyncStorage.setItem(PERMISSION_PROMPTED_KEY, '1');
    await registerForPush({ prompt: true });
  } catch {
    // İzin akışı hiçbir zaman oturum başlatmayı bloklamaz.
  }
}

export async function unregisterPush(): Promise<void> {
  const Notifications = notificationsModule();
  if (!Notifications) return;
  try {
    const project = projectId();
    const token = project
      ? (await Notifications.getExpoPushTokenAsync({ projectId: project })).data
      : (await readStoredToken()).token;
    if (token) await supabase.rpc('push_device_unregister', { p_token: token });
  } catch {
    // Çıkış akışı push kaydı yüzünden bloklanmaz.
  } finally {
    lastSynced = null;
    try {
      await AsyncStorage.multiRemove([TOKEN_KEY, TOKEN_SYNCED_AT_KEY]);
    } catch {
      // yok sayılır
    }
    // Çıkış yapan kullanıcının rozeti cihazda kalmasın.
    void syncBadgeCount(0);
  }
}

/**
 * Uygulama simgesindeki rozeti okunmamış bildirim sayısıyla eşitler.
 *
 * Tek doğruluk kaynağı sunucudur (`notifications_unread_count`); push
 * yükündeki `badge` yalnızca uygulama kapalıyken gösterilen değerdir. Bu
 * fonksiyon uygulama öne geldiğinde, push alındığında ve bildirim okunduğunda
 * çağrılır. Android'de yalnızca rozet destekleyen başlatıcılarda görünür.
 */
export async function syncBadgeCount(count: number): Promise<void> {
  const Notifications = notificationsModule();
  if (!Notifications) return;
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.min(999, Math.floor(count))));
  } catch {
    // Rozet desteklenmiyorsa yok sayılır.
  }
}

/** Uygulama simgesindeki rozet sayacını sıfırlar. */
export async function clearBadge(): Promise<void> {
  await syncBadgeCount(0);
}

/** Cihaz başına sabit kimlik: aynı cihazda token yenilenince eski satır birleşir. */
const INSTALLATION_KEY = 'trabzone.push.installationId';

async function installationId(): Promise<string | null> {
  try {
    const existing = await AsyncStorage.getItem(INSTALLATION_KEY);
    if (existing) return existing;
    const created = Crypto.randomUUID();
    await AsyncStorage.setItem(INSTALLATION_KEY, created);
    return created;
  } catch {
    return null;
  }
}
