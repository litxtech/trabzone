import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { resolvePrayerLocation, type PrayerLocation } from '../services/prayer-location';
import { fetchPrayerPrefs, savePrayerPrefs } from '../services/prayer-service';
import { reschedulePrayerNotifications } from '../services/prayer-scheduler';
import { usePrayerMonth, usePrayerPrefs } from './use-prayer';
import {
  PRAYER_KEYS,
  PRAYER_LABELS,
  type PrayerDay,
  type PrayerKey,
  type PrayerMonth,
  type PrayerPrefs,
  type PrayerPrefsInput,
} from '../types';

export type PrayerLocationStatus =
  | 'loading'
  | 'ready'
  | 'manual'
  | 'needs_location'
  | 'denied'
  | 'unsupported';

export type NextPrayer = {
  key: PrayerKey;
  label: string;
  time: string;
  at: Date;
};

const AUTO_REFRESH_MIN_MS = 6 * 60 * 60 * 1000;
let lastAutoResolveAt = 0;

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "HH:MM" + gün tarihi → yerel Date. Geçersizse null. */
function slotToDate(day: PrayerDay, key: PrayerKey): Date | null {
  const slot = day.timings[key];
  if (slot?.utc) {
    const d = new Date(slot.utc);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (slot?.time) {
    const hm = slot.time.split(':').map(Number);
    const ymd = day.date.split('-').map(Number);
    const hh = hm[0];
    const mm = hm[1];
    const y = ymd[0];
    const mo = ymd[1];
    const dd = ymd[2];
    if (
      hh != null && mm != null && y != null && mo != null && dd != null &&
      Number.isFinite(hh) && Number.isFinite(mm)
    ) {
      return new Date(y, mo - 1, dd, hh, mm, 0, 0);
    }
  }
  return null;
}

/** Bugünün ve önümüzdeki vakitlerin üzerinden geçen/kalan hesabı. */
export function computeNextPrayer(
  days: PrayerDay[],
  now: Date,
): { today: PrayerDay | null; next: NextPrayer | null; upcoming: NextPrayer[] } {
  const todayKey = dayKey(now);
  const today = days.find((d) => d.date === todayKey) ?? null;
  const candidates: { day: PrayerDay; key: PrayerKey; at: Date }[] = [];
  for (const day of days) {
    if (day.date < todayKey) continue;
    for (const key of PRAYER_KEYS) {
      const at = slotToDate(day, key);
      if (at && at.getTime() > now.getTime() - 5 * 60 * 1000) {
        candidates.push({ day, key, at });
      }
    }
    if (day.date > todayKey) break;
  }
  candidates.sort((a, b) => a.at.getTime() - b.at.getTime());

  const upcoming = candidates.slice(0, 6).map((c) => ({
    key: c.key,
    label: PRAYER_LABELS[c.key],
    time: c.day.timings[c.key]?.time ?? '',
    at: c.at,
  }));
  return { today, next: upcoming[0] ?? null, upcoming };
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

function hijriLabel(day: PrayerDay | null): string | null {
  const h = day?.hijri;
  if (!h) return null;
  const parts = [h.day, h.month, h.year].filter(Boolean);
  return parts.length ? parts.join(' ') : null;
}

/** Tercihleri RPC'nin beklediği yük biçimine çevirir. */
export function prefsToInput(prefs: PrayerPrefs): PrayerPrefsInput {
  return {
    location_mode: prefs.location_mode,
    city_id: prefs.city?.id ?? null,
    district_id: prefs.district?.id ?? null,
    lat: prefs.coords?.lat ?? null,
    lng: prefs.coords?.lng ?? null,
    location_label: prefs.location_label,
    notify_enabled: prefs.notify_enabled,
    sound_enabled: prefs.sound_enabled,
    sound_mode: prefs.sound_mode,
    sound_id: prefs.sound_id,
    notify_sound: prefs.notify_sound,
    prayer_notify: prefs.prayer_notify,
  };
}

/**
 * Namaz vakitleri için tek giriş noktası:
 * tercih → konum → ay takvimi → sıradaki vakit + geri sayım.
 * `days` hazır olduğunda yerel bildirim planını da tazeler.
 */
export function usePrayerTimes(enabled = true) {
  const prefsQuery = usePrayerPrefs(enabled);
  const prefs = prefsQuery.data ?? null;
  const prefsData = prefsQuery.data;
  const refetchPrefsQuery = prefsQuery.refetch;
  const prefsLoading = prefsQuery.isLoading;
  const [location, setLocation] = useState<PrayerLocation | null>(null);
  const [locationStatus, setLocationStatus] = useState<PrayerLocationStatus>('loading');
  const [now, setNow] = useState(() => new Date());

  // Konumu çöz: manuel seçim öncelikli; auto'da en fazla 6 saatte bir GPS.
  useEffect(() => {
    const current = prefsData;
    if (!enabled || !current) return;
    let alive = true;

    const run = async () => {
      if (alive) setLocationStatus('loading');
      if (current.location_mode === 'auto') {
        // Otomatik modda GPS seyrek: oturumda en fazla 6 saatte bir.
        // Arada kalan sürede sunucudaki son koordinat kullanılır.
        const force = Date.now() - lastAutoResolveAt > AUTO_REFRESH_MIN_MS;
        if (!force && current.coords) {
          if (alive) {
            setLocation({
              coords: current.coords,
              label: current.location_label,
              city: current.city,
              district: current.district,
              source: 'gps',
            });
            setLocationStatus('ready');
          }
          return;
        }
        lastAutoResolveAt = Date.now();
      }
      const state = await resolvePrayerLocation(current, { prompt: false });
      if (!alive) return;
      if (state.status === 'ready' || state.status === 'manual') {
        setLocation(state.location);
        setLocationStatus(state.status === 'manual' ? 'manual' : 'ready');
        // Otomatik konumda çözülen koordinatı sunucuya da yaz: başka
        // cihazda açılışta GPS beklemeden doğru vakitler gelsin.
        if (state.status === 'ready' && current.location_mode === 'auto') {
          const merged: PrayerPrefs = {
            ...current,
            city: state.location.city ?? current.city,
            district: state.location.district ?? current.district,
            coords: state.location.coords,
            location_label: state.location.label ?? current.location_label,
          };
          void savePrayerPrefs(prefsToInput(merged))
            .then((saved) => {
              if (alive && saved.ok) void refetchPrefsQuery();
            })
            .catch(() => undefined);
        }
      } else if (state.status === 'denied') {
        setLocationStatus('denied');
      } else if (state.status === 'unsupported') {
        setLocationStatus('unsupported');
      } else {
        setLocationStatus('needs_location');
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [enabled, prefsData, refetchPrefsQuery]);

  // Etkin koordinat: çözülen konum > manuel seçim > sunucudaki son kayıt.
  const coords =
    location?.coords ??
    (prefs?.location_mode === 'manual' ? null : prefs?.coords) ??
    null;

  const monthQuery = usePrayerMonth(
    enabled && coords
      ? { lat: coords.lat, lng: coords.lng, year: now.getFullYear(), month: now.getMonth() + 1 }
      : null,
  );
  const month: PrayerMonth | null = monthQuery.data ?? null;

  // Bildirim metnindeki yer adı: ilçe varsa ilçe, yoksa il.
  const placeSource = location ?? prefs;
  const placeName = placeSource?.district?.name ?? placeSource?.city?.name ?? null;

  // Bildirim planını tazele (ay değişince; fingerprint no-op sağlar).
  useEffect(() => {
    if (!enabled || !prefs || !month?.days?.length) return;
    void reschedulePrayerNotifications(prefs, month.days, placeName).catch(() => undefined);
  }, [enabled, prefs, month, placeName]);

  // Geri sayım için 30 sn'de bir saat tazele; gece yarısı geçişi de buradan.
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, [enabled]);

  // Uygulama ön plana dönünce saati tazele (gece yarısı / saat dilimi).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(new Date());
    });
    return () => sub.remove();
  }, []);

  const computed = useMemo(() => {
    if (!month?.days?.length) {
      return { today: null, next: null, upcoming: [] as NextPrayer[], hijri: null as string | null };
    }
    const { today, next, upcoming } = computeNextPrayer(month.days, now);
    return { today, next, upcoming, hijri: hijriLabel(today) };
  }, [month, now]);

  const countdown = computed.next
    ? formatCountdown(computed.next.at.getTime() - now.getTime())
    : null;

  return {
    prefs,
    prefsError: prefsQuery.isError ? 'Tercihler yüklenemedi.' : null,
    location,
    locationStatus: prefsLoading ? 'loading' : locationStatus,
    coords,
    month,
    monthError: monthQuery.isError ? 'Vakitler alınamadı.' : null,
    today: computed.today,
    next: computed.next,
    upcoming: computed.upcoming,
    hijri: computed.hijri,
    countdown,
    now,
    refetchPrefs: async () => {
      const result = await fetchPrayerPrefs();
      if (result.ok) void prefsQuery.refetch();
      return result;
    },
  };
}
