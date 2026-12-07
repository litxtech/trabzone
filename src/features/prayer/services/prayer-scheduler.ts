import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import {
  notificationsModule,
  PUSH_CATEGORY_PRAYER,
} from '@/features/notifications/push/push-registration';

import {
  PRAYER_KEYS,
  PRAYER_LABELS,
  type PrayerDay,
  type PrayerKey,
  type PrayerPrefs,
  type PrayerSound,
} from '../types';

/**
 * Ezan bildirimleri cihazda `expo-notifications` DATE tetikleyicileriyle
 * planlanır; sunucu push'u kullanılmaz. Her planlama turunda önceki ezan
 * bildirimleri iptal edilip bugünkü + yarınınkiler yeniden yazılır.
 *
 * Platform notları:
 * - Android 12+ tam alarm izni (SCHEDULE_EXACT_ALARM) gerekir; izin yoksa
 *   sistem bildirimleri makul ölçüde gecikebilir — tam saat garantisi
 *   yalnızca izin varken verilir.
 * - Özel bildirim sesi OS tarafından yalnızca uygulama paketiyle gelen
 *   dosyalardan çalınabilir: Android `res/raw`, iOS bundle. Bu yüzden
 *   `prayer_audio.bundled_file` dolu sesler bildirim sesi olabilir;
 *   boş olanlar yalnızca uygulama içinden dinlenir ve bildirimde sistem
 *   sesi çalar. `notify_sound='system'` her zaman telefonun varsayılanını
 *   kullanır.
 * - Android 8+'da ses kanal düzeyindedir ve kanal sesi sonradan
 *   değiştirilemez: her paket sesi kendi `prayer-snd-*` kanalına bağlanır,
 *   sistem sesi eski `prayer` kanalında kalır.
 */

const PRAYER_CHANNEL_ID = 'prayer';
// v2: bildirimlere "Durdur" kategorisi (prayer_stop) eklendi; eski kayıtlı
// planlar kategori taşımadığı için bir kez sıfırlanıp yeniden yazılır.
const STORAGE_KEY = 'trabzone.prayer.scheduledV2';
/** Bugün + yarın: 6 vakit × 2 gün = en fazla 12 bekleyen bildirim. */
const DAYS_AHEAD = 2;

type ScheduledRecord = {
  ids: string[];
  /** Planlamanın yapıldığı yerel gün "YYYY-MM-DD". */
  day: string;
  /** Planlamayı tetikleyen tercih parmak izi — gereksiz yeniden yazımı önler. */
  fingerprint: string;
};

function localDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function readRecord(): Promise<ScheduledRecord | null> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ScheduledRecord) : null;
  } catch {
    return null;
  }
}

async function writeRecord(record: ScheduledRecord): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Depolama yoksa bir sonraki açılışta yeniden planlanır.
  }
}

function prayerEnabled(prefs: PrayerPrefs, key: PrayerKey): boolean {
  if (!prefs.notify_enabled) return false;
  return prefs.prayer_notify[key]?.enabled !== false;
}

function soundById(prefs: PrayerPrefs, id: string | null): PrayerSound | null {
  if (!id) return null;
  return (
    prefs.sounds.find((s) => s.id === id) ??
    (prefs.effective_sound?.id === id ? prefs.effective_sound : null) ??
    (prefs.default_sound?.id === id ? prefs.default_sound : null) ??
    (prefs.custom_sound?.id === id ? prefs.custom_sound : null)
  );
}

/**
 * Vakit bildiriminin çalacağı paket-içi ses dosyası.
 * `notify_sound='system'` veya ses kapalıysa null → sistem varsayılanı.
 * Vakit bazlı `sound_id` geçersiz kılması varsa o sesin paket dosyası;
 * ses silinmişse etkin sese düşer, paketsizse sistem sesine.
 */
function notifySoundFile(prefs: PrayerPrefs, key: PrayerKey): string | null {
  if (prefs.notify_sound !== 'ezan' || !prefs.sound_enabled) return null;
  const overrideId = prefs.prayer_notify[key]?.sound_id ?? null;
  if (overrideId) {
    const sound = soundById(prefs, overrideId);
    if (sound) return sound.bundled_file;
  }
  return prefs.effective_sound?.bundled_file ?? null;
}

/**
 * Android kanal sesi `res/raw` kaynağına bağlanır ve kanal oluşturulduktan
 * sonra değiştirilemez: her paket sesi kendi `prayer-snd-*` kanalını alır.
 * Sistem sesi mevcut `prayer` kanalında kalır (eski cihazlarda kanal
 * değişikliği gerekmez).
 */
function soundChannelId(file: string): string {
  const base = file
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  let hash = 0;
  for (let i = 0; i < file.length; i += 1) {
    hash = (hash * 31 + file.charCodeAt(i)) >>> 0;
  }
  return `prayer-snd-${(base || 'custom').slice(0, 40)}-${hash.toString(36)}`;
}

/** Paket sesleri için Android kanallarını oluşturur (idempotent). */
async function ensurePrayerSoundChannels(files: string[]): Promise<void> {
  const Notifications = notificationsModule();
  if (!Notifications || Platform.OS !== 'android' || files.length === 0) return;
  try {
    const existing = await Notifications.getNotificationChannelsAsync().catch(() => []);
    const known = new Set((existing ?? []).map((channel) => channel.id));
    await Promise.all(
      files.map(async (file) => {
        const id = soundChannelId(file);
        if (known.has(id)) return;
        await Notifications.setNotificationChannelAsync(id, {
          name: 'Ezan vakitleri',
          description: 'Namaz vakti bildirimleri',
          importance: Notifications.AndroidImportance.HIGH,
          sound: file,
          enableVibrate: true,
          showBadge: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        }).catch(() => undefined);
      }),
    );
  } catch {
    // Kanal oluşturma hatası planlamayı engellemez; bildirim sistem
    // sesiyle veya expo'nun varsayılan kanal davranışıyla gelir.
  }
}

/** Türkçe bulunma eki: "Yomra" → "Yomra'da", "Maçka" → "Maçka'da", "Of" → "Of'ta". */
function locative(place: string): string {
  const lower = place.toLocaleLowerCase('tr-TR');
  const vowels = lower.match(/[aeıioöuü]/g);
  const lastVowel = vowels?.[vowels.length - 1] ?? 'e';
  const vowel = 'aıou'.includes(lastVowel) ? 'a' : 'e';
  const consonant = 'fstkçşhp'.includes(lower.slice(-1)) ? 't' : 'd';
  return `${place}'${consonant}${vowel}`;
}

/** Bildirim metni seçili ilçeye (yoksa ile) göre yazılır; konum adı yoksa genel metin. */
function prayerContent(key: PrayerKey, place: string | null): { title: string; body: string } {
  const where = place ? locative(place) : null;
  const title = where ? `${where} ${PRAYER_TITLES_SAFE[key]}` : PRAYER_TITLES_SAFE[key];
  const prefix = where ?? 'Bulunduğunuz yerde';
  if (key === 'sunrise') return { title, body: `${prefix} güneş doğdu.` };
  if (key === 'imsak') return { title, body: `${prefix} imsak vakti girdi.` };
  const label = PRAYER_LABELS[key].toLocaleLowerCase('tr-TR');
  return { title, body: `${prefix} ${label} namazı vakti girdi. Namaza dur.` };
}

function fingerprint(prefs: PrayerPrefs, days: PrayerDay[], place: string | null): string {
  const parts = [
    place ?? '',
    String(prefs.notify_enabled),
    String(prefs.sound_enabled),
    String(prefs.sound_mode),
    prefs.sound_id ?? '',
    prefs.notify_sound,
    // Paket ses eşlemesi değişirse (admin bundled_file işaretlerse) plan
    // parmak izi de değişsin diye çözülen dosya adları eklenir.
    ...PRAYER_KEYS.map((key) => notifySoundFile(prefs, key) ?? ''),
    days.map((d) => d.date).join(','),
  ];
  for (const key of PRAYER_KEYS) {
    const entry = prefs.prayer_notify[key];
    parts.push(`${key}:${entry?.enabled !== false ? 1 : 0}:${entry?.sound_id ?? ''}`);
  }
  return parts.join('|');
}

/**
 * `days` içinden bugün ve yarının vakitlerini alır; her biri için
 * `utc` varsa onu, yoksa `time`'ı cihaz yerel saati olarak kullanır.
 */
function prayerInstants(
  days: PrayerDay[],
  key: PrayerKey,
): { day: PrayerDay; at: Date }[] {
  const out: { day: PrayerDay; at: Date }[] = [];
  const now = new Date();
  for (const day of days.slice(0, DAYS_AHEAD)) {
    const slot = day.timings[key];
    if (!slot) continue;
    let at: Date | null = null;
    if (slot.utc) {
      at = new Date(slot.utc);
      if (Number.isNaN(at.getTime())) at = null;
    }
    if (!at && slot.time) {
      // "HH:MM" → bugünün yerel saati.
      const hm = slot.time.split(':').map(Number);
      const ymd = day.date.split('-').map(Number);
      const hh = hm[0];
      const mm = hm[1];
      const y = ymd[0];
      const mo = ymd[1];
      const d = ymd[2];
      if (hh != null && mm != null && y != null && mo != null && d != null &&
          Number.isFinite(hh) && Number.isFinite(mm)) {
        at = new Date(y, mo - 1, d, hh, mm, 0, 0);
      }
    }
    if (at && at.getTime() > now.getTime() - 60_000) {
      out.push({ day, at });
    }
  }
  return out;
}

/** Tüm planlanmış ezan bildirimlerini iptal eder (kayıt + tarama). */
export async function cancelPrayerNotifications(): Promise<void> {
  const Notifications = notificationsModule();
  if (!Notifications) return;
  try {
    const record = await readRecord();
    const ids = new Set(record?.ids ?? []);
    const scheduled = await Notifications.getAllScheduledNotificationsAsync().catch(() => []);
    for (const item of scheduled ?? []) {
      const data = item.content?.data as { type?: string } | undefined;
      if (data?.type === 'prayer' || ids.has(item.identifier)) {
        await Notifications.cancelScheduledNotificationAsync(item.identifier).catch(() => undefined);
      }
    }
    await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
  } catch {
    // İptal hatası sonraki planlamayı engellemez.
  }
}

/**
 * Bildirim izni ister ve `prayer` Android kanalını oluşturur.
 * Zaten izin varsa yalnızca kanalı garanti eder.
 * Android 12+'ta `prompt=true` iken tam alarm izni de istenir
 * (sistem ayarları ekranı açılır); verilmezse bildirimler yine
 * planlanır ama sistem onları makul ölçüde geciktirebilir.
 */
export async function ensurePrayerChannelAndPermission(prompt: boolean): Promise<boolean> {
  const Notifications = notificationsModule();
  if (!Notifications) return false;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(PRAYER_CHANNEL_ID, {
        name: 'Ezan vakitleri',
        description: 'Namaz vakti bildirimleri',
        importance: Notifications.AndroidImportance.HIGH,
        enableVibrate: true,
        showBadge: true,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }
    const settings = await Notifications.getPermissionsAsync();
    const granted =
      settings.granted ||
      (Platform.OS === 'ios' &&
        (settings.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
          settings.ios?.status === Notifications.IosAuthorizationStatus.EPHEMERAL));
    if (!granted) {
      if (!prompt || !settings.canAskAgain) return false;
      const requested = await Notifications.requestPermissionsAsync();
      const ok =
        requested.granted ||
        (Platform.OS === 'ios' &&
          (requested.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL ||
            requested.ios?.status === Notifications.IosAuthorizationStatus.EPHEMERAL));
      if (!ok) return false;
    }
    // Tam alarm izni (Android 12+): bildirim izni verildikten sonra,
    // kullanıcı bu akışı açıkça tetiklediyse sistem ayarlarını aç.
    if (Platform.OS === 'android' && prompt && Notifications.requestExactAlarmPermissionsAsync) {
      try {
        const exact = await Notifications.getExactAlarmPermissionsAsync();
        if (!exact.granted) {
          await Notifications.requestExactAlarmPermissionsAsync();
        }
      } catch {
        // İzin ekranı açılamazsa bildirimler yine de planlanır.
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Verilen ay verisi ve tercihlerle ezan bildirimlerini yeniden planlar.
 * Aynı gün + aynı parmak iziyle tekrar çağrılırsa no-op'tur.
 */
export async function reschedulePrayerNotifications(
  prefs: PrayerPrefs,
  days: PrayerDay[],
  place: string | null = null,
): Promise<{ scheduled: number; skipped: 'same' | 'disabled' | 'unsupported' | 'denied' | 'empty' }> {
  const Notifications = notificationsModule();
  if (!Notifications) return { scheduled: 0, skipped: 'unsupported' };

  const fp = fingerprint(prefs, days, place);
  const record = await readRecord();
  const today = localDayKey(new Date());
  if (record && record.day === today && record.fingerprint === fp) {
    return { scheduled: record.ids.length, skipped: 'same' };
  }

  const systemOn = prefs.system.notify_enabled !== false;
  const featureDays = days.filter((d) => d.date >= today).slice(0, DAYS_AHEAD);
  if (!prefs.notify_enabled || !systemOn || featureDays.length === 0) {
    await cancelPrayerNotifications();
    return { scheduled: 0, skipped: 'disabled' };
  }

  const permitted = await ensurePrayerChannelAndPermission(false);
  if (!permitted) {
    // İzin yoksa eski planları temizle; kullanıcı ayarlardan izin verince
    // bir sonraki planlama turunda yeniden kurulur.
    await cancelPrayerNotifications();
    return { scheduled: 0, skipped: 'denied' };
  }

  await cancelPrayerNotifications();

  // Planlanacak vakitlerin ihtiyaç duyduğu paket seslerini topla; Android'de
  // her ses kendi kanalına bağlı olduğu için planlamadan önce kanallar
  // oluşturulmalı (yoksa bildirim sistem tarafından düşürülebilir).
  const perPrayerFile = new Map<PrayerKey, string | null>();
  const filesNeeded = new Set<string>();
  for (const key of PRAYER_KEYS) {
    if (!prayerEnabled(prefs, key)) continue;
    const file = notifySoundFile(prefs, key);
    perPrayerFile.set(key, file);
    if (file) filesNeeded.add(file);
  }
  await ensurePrayerSoundChannels([...filesNeeded]);

  const ids: string[] = [];
  for (const key of PRAYER_KEYS) {
    if (!prayerEnabled(prefs, key)) continue;
    const file = perPrayerFile.get(key) ?? null;
    for (const { at } of prayerInstants(featureDays, key)) {
      try {
        const id = await Notifications.scheduleNotificationAsync({
          content: {
            ...prayerContent(key, place),
            // Android 8+'da ses kanal düzeyinde çalar; content.sound false
            // her koşulda sessize alır, dosya adı Android <8'de res/raw'a,
            // iOS'ta bundle'daki bildirim sesine işaret eder.
            sound: !prefs.sound_enabled ? false : file ?? 'default',
            categoryIdentifier: PUSH_CATEGORY_PRAYER,
            data: { type: 'prayer', prayer: key, route: '/namaz' },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: at,
            channelId: file ? soundChannelId(file) : PRAYER_CHANNEL_ID,
          },
        });
        ids.push(id);
      } catch {
        // Tek vakit planlanamazsa diğerleri denenmeye devam eder.
      }
    }
  }

  await writeRecord({ ids, day: today, fingerprint: fp });
  return { scheduled: ids.length, skipped: ids.length === 0 ? 'empty' : 'same' };
}

const PRAYER_TITLES_SAFE: Record<PrayerKey, string> = {
  imsak: 'İmsak Vakti',
  sunrise: 'Güneş Vakti',
  dhuhr: 'Öğle Vakti',
  asr: 'İkindi Vakti',
  maghrib: 'Akşam Vakti',
  isha: 'Yatsı Vakti',
};
