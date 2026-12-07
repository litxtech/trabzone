import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  View,
} from 'react-native';

import { AppText, Button, Card, IconButton, Screen, ScreenHeader, SelectSheet } from '@/components/ui';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { konseyAudio } from '@/features/konsey/audio/konsey-audio';
import { expoAudioModule, type ExpoAudioModule } from '@/features/messaging/voice/expo-audio';
import { useQuery } from '@tanstack/react-query';
import { resolvePrayerAudioUri } from '@/features/prayer/services/prayer-audio';
import {
  prayerLocationPermission,
  resolvePrayerLocation,
} from '@/features/prayer/services/prayer-location';
import { prayerSoundUrl } from '@/features/prayer/services/prayer-service';
import { ensurePrayerChannelAndPermission } from '@/features/prayer/services/prayer-scheduler';
import { unwrap } from '@/utils/result';
import {
  fetchGeoCities,
  fetchGeoCityDistricts,
} from '@/features/explore/services/explore-service';
import type { GeoCity } from '@/features/explore/types';
import { usePrayerPrefs, useSavePrayerPrefs } from '@/features/prayer/hooks/use-prayer';
import { prefsToInput } from '@/features/prayer/hooks/use-prayer-times';
import {
  PRAYER_ICONS,
  PRAYER_KEYS,
  PRAYER_LABELS,
  type PrayerKey,
  type PrayerPrefs,
  type PrayerPrefsInput,
  type PrayerSound,
} from '@/features/prayer/types';
import { loginHref } from '@/features/auth/next-path';
import { useAuthStatus } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { useWebMeta } from '@/features/web/use-web-meta';
import { haptics } from '@/utils/haptics';

type Section = 'konum' | 'bildirim' | 'ses';

/** Ezan ayarları: konum, vakit bazlı bildirimler ve ses seçimi. */
export default function PrayerSettingsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ s?: string }>();
  const enabled = useFeature('module.prayer');
  const notifyOn = useFeature('prayer.notifications');
  const soundsOn = useFeature('prayer.sounds');
  const status = useAuthStatus();
  const [section, setSection] = useState<Section>(
    params.s === 'ses' && soundsOn ? 'ses' : params.s === 'bildirim' && notifyOn ? 'bildirim' : 'konum',
  );

  useWebMeta({
    title: 'Ezan ayarları | Trabzone',
    description: 'Namaz vakitleri konum, bildirim ve ses tercihleri.',
    path: '/namaz-ayarlar',
    noIndex: true,
  });

  const prefs = usePrayerPrefs(enabled && status === 'authenticated');

  if (!enabled || status !== 'authenticated') {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="Ezan ayarları" onBack={() => router.back()} />
        <View style={styles.center}>
          {status === 'booting' ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : (
            <>
              <AppText variant="body" color="textSecondary" align="center">
                {enabled
                  ? 'Ezan ayarlarını yönetmek için oturum açın.'
                  : 'Ezan Vakitleri şu anda kullanıma kapalı.'}
              </AppText>
              {enabled ? (
                <Button
                  label="Giriş yap"
                  onPress={() => router.push(loginHref('/namaz-ayarlar') as never)}
                />
              ) : null}
            </>
          )}
        </View>
      </Screen>
    );
  }

  if (prefs.isLoading || !prefs.data) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="Ezan ayarları" onBack={() => router.back()} />
        <View style={styles.center}>
          {prefs.isError ? (
            <>
              <AppText variant="body" color="textSecondary" align="center">
                Tercihler yüklenemedi.
              </AppText>
              <Button label="Tekrar dene" variant="outline" onPress={() => void prefs.refetch()} />
            </>
          ) : (
            <ActivityIndicator color={theme.colors.primary} />
          )}
        </View>
      </Screen>
    );
  }

  return (
    <PrefsForm
      prefs={prefs.data}
      section={section}
      onSection={setSection}
      notifyOn={notifyOn}
      soundsOn={soundsOn}
      onSaved={() => void prefs.refetch()}
    />
  );
}

function PrefsForm({
  prefs,
  section,
  onSection,
  notifyOn,
  soundsOn,
  onSaved,
}: {
  prefs: PrayerPrefs;
  section: Section;
  onSection: (s: Section) => void;
  notifyOn: boolean;
  soundsOn: boolean;
  onSaved: () => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const save = useSavePrayerPrefs();
  const [draft, setDraft] = useState<PrayerPrefsInput | null>(null);
  const [picker, setPicker] = useState<'city' | 'district' | 'prayer-sound' | 'notify-sound' | null>(null);
  const [prayerSoundKey, setPrayerSoundKey] = useState<PrayerKey | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const [locating, setLocating] = useState(false);

  const value = draft ?? prefsToInput(prefs);
  const dirty = draft != null;

  const cities = useQuery({
    queryKey: ['prayer', 'cities'],
    queryFn: async () => unwrap(fetchGeoCities()),
    staleTime: 24 * 60 * 60 * 1000,
  });
  const districts = useQuery({
    queryKey: ['prayer', 'districts', value.city_id],
    queryFn: async () => unwrap(fetchGeoCityDistricts(value.city_id!)),
    enabled: Boolean(value.city_id),
    staleTime: 60 * 60 * 1000,
  });

  const update = (patch: Partial<PrayerPrefsInput>) => {
    setMessage(null);
    setDraft({ ...value, ...patch });
  };

  const submit = () => {
    setMessage(null);
    // Bildirimler açılıyorsa önce OS iznini iste (Android'de tam alarm
    // izni de sistem ayarlarından istenir). Web'de bildirim yok.
    const needsPermission = value.notify_enabled && Platform.OS !== 'web';
    const askPermission = needsPermission
      ? ensurePrayerChannelAndPermission(true)
      : Promise.resolve(true);
    void askPermission.then((permitted) => {
      save.mutate(value, {
        onSuccess: () => {
          setDraft(null);
          setMessage({
            tone: 'ok',
            text: permitted
              ? 'Tercihleriniz kaydedildi.'
              : 'Tercihleriniz kaydedildi ancak bildirim izni verilmedi; sistem ayarlarından açabilirsiniz.',
          });
          onSaved();
        },
        onError: (error) => setMessage({ tone: 'warn', text: error.message || 'Kaydedilemedi.' }),
      });
    });
  };

  const locateMyLocation = async () => {
    setLocating(true);
    setMessage(null);
    try {
      const perm = await prayerLocationPermission();
      const state = await resolvePrayerLocation(
        { ...prefs, location_mode: 'auto' },
        { prompt: perm === 'undetermined' },
      );
      if (state.status === 'ready' || state.status === 'manual') {
        const loc = state.location;
        update({
          location_mode: 'auto',
          city_id: loc.city?.id ?? null,
          district_id: loc.district?.id ?? null,
          lat: loc.coords.lat,
          lng: loc.coords.lng,
          location_label: loc.label,
        });
        setMessage({ tone: 'ok', text: `Konum güncellendi: ${loc.label ?? 'mevcut konum'}.` });
      } else if (state.status === 'denied') {
        setMessage({
          tone: 'warn',
          text: 'Konum izni verilmedi. Şehir seçerek devam edebilirsiniz.',
        });
        if (Platform.OS !== 'web') void Linking.openSettings().catch(() => undefined);
      } else {
        setMessage({
          tone: 'warn',
          text: 'Konum alınamadı. Şehir ve ilçe seçebilirsiniz.',
        });
      }
    } finally {
      setLocating(false);
    }
  };

  const soundLabel = (soundId: string | null): string => {
    if (!soundId) return 'Varsayılan ses';
    return prefs.sounds.find((s) => s.id === soundId)?.title ?? 'Ses';
  };

  const prayerNotify = (key: PrayerKey) => value.prayer_notify[key] ?? { enabled: true, sound_id: null };
  const selectedSound = (value.sound_mode === 'custom'
    ? prefs.sounds.find((s) => s.id === value.sound_id) : null) ?? prefs.default_sound;
  const inheritedLabel = selectedSound ? `Varsayılan: ${selectedSound.title}` : 'Varsayılan sesi kullan';
  const setPrayerNotify = (key: PrayerKey, patch: Partial<{ enabled: boolean; sound_id: string | null }>) => {
    update({
      prayer_notify: {
        ...value.prayer_notify,
        [key]: { ...prayerNotify(key), ...patch },
      },
    });
  };

  const tabs: { key: Section; label: string; show: boolean }[] = [
    { key: 'konum', label: 'Konum', show: true },
    { key: 'bildirim', label: 'Bildirimler', show: notifyOn },
    { key: 'ses', label: 'Ses', show: soundsOn },
  ];

  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <ScreenHeader title="Ezan ayarları" subtitle="Konum · bildirim · ses" onBack={() => router.back()} />

      {/* Bölüm sekmeleri — segmented kontrol */}
      <View style={[styles.segment, { backgroundColor: theme.colors.surfaceMuted }]}>
        {tabs
          .filter((t) => t.show)
          .map((t) => {
            const active = section === t.key;
            return (
              <Pressable
                key={t.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  haptics.tap();
                  onSection(t.key);
                }}
                style={[
                  styles.segmentItem,
                  active && {
                    backgroundColor: theme.colors.surface,
                    ...(theme.scheme === 'dark' ? theme.shadows.card : theme.shadows.none),
                  },
                ]}
              >
                <AppText variant="label" color={active ? 'primaryDeep' : 'textSecondary'}>
                  {t.label}
                </AppText>
              </Pressable>
            );
          })}
      </View>

      {section === 'konum' ? (
        <>
          <Card padding={0}>
            <View style={styles.row}>
              <RowIcon name="navigate-circle-outline" />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">Otomatik konum</AppText>
                <AppText variant="caption" color="textTertiary">
                  Açıkken bulunduğunuz yerin vakitleri gösterilir; seyahat ederseniz
                  konum yenilenir. Manuel seçim her zaman önceliklidir.
                </AppText>
              </View>
              <Switch
                accessibilityLabel="Otomatik konum"
                value={value.location_mode === 'auto'}
                onValueChange={(on) =>
                  update({ location_mode: on ? 'auto' : 'manual' })
                }
                trackColor={{ true: theme.colors.primary, false: theme.colors.border }}
              />
            </View>
          </Card>

          {value.location_mode === 'manual' ? (
            <Card padding={0} style={styles.cardGap}>
              <PickerRow
                icon="business-outline"
                label="Şehir"
                value={cityName(value.city_id, cities.data ?? [])}
                onPress={() => setPicker('city')}
              />
              <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
              <PickerRow
                icon="location-outline"
                label="İlçe"
                value={
                  value.district_id != null
                    ? (districts.data?.find((d) => d.id === value.district_id)?.name ?? 'İlçe')
                    : 'İsteğe bağlı'
                }
                onPress={() => value.city_id && setPicker('district')}
                disabled={!value.city_id}
              />
            </Card>
          ) : null}

          <Button
            label={locating ? 'Konum alınıyor…' : 'Konumumu kullan'}
            variant="secondary"
            leftIcon={<Ionicons name="locate-outline" size={18} color={theme.colors.primaryDeep} />}
            loading={locating}
            onPress={() => void locateMyLocation()}
            fullWidth
            style={styles.cardGap}
          />

          {prefs.location_label || value.location_label ? null : (
            <AppText variant="caption" color="textTertiary" style={styles.note}>
              Henüz konum seçilmedi. Otomatik konum açıkken izin verilirse
              konumunuz otomatik algılanır; kapalıysa şehir ve ilçe seçin.
            </AppText>
          )}
        </>
      ) : null}

      {section === 'bildirim' && notifyOn ? (
        <>
          <Card padding={0}>
            <View style={styles.row}>
              <RowIcon name="notifications-outline" />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">Ezan bildirimleri</AppText>
                <AppText variant="caption" color="textTertiary">
                  Vakit geldiğinde cihazınıza bildirim gönderilir.
                </AppText>
              </View>
              <Switch
                accessibilityLabel="Ezan bildirimleri"
                value={value.notify_enabled}
                onValueChange={(on) => update({ notify_enabled: on })}
                trackColor={{ true: theme.colors.primary, false: theme.colors.border }}
              />
            </View>
            <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
            <View style={styles.row}>
              <RowIcon name="volume-high-outline" />
              <View style={styles.flex}>
                <AppText variant="body">Bildirim sesi</AppText>
                <AppText variant="caption" color="textTertiary">
                  Kapalıyken bildirimler sessiz gelir.
                </AppText>
              </View>
              <Switch
                accessibilityLabel="Bildirim sesi"
                value={value.sound_enabled}
                onValueChange={(on) => update({ sound_enabled: on })}
                trackColor={{ true: theme.colors.primary, false: theme.colors.border }}
              />
            </View>
            <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Bildirimde çalacak ses"
              onPress={() => setPicker('notify-sound')}
              style={({ pressed }) => [
                styles.row,
                { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
              ]}
            >
              <RowIcon name="musical-notes-outline" />
              <View style={styles.flex}>
                <AppText variant="body">Bildirimde çalacak ses</AppText>
                <AppText variant="caption" color="textTertiary">
                  {value.notify_sound === 'system'
                    ? 'Telefonun varsayılan bildirim sesi'
                    : selectedSound?.bundled_file
                      ? `Ezan: ${selectedSound.title}`
                      : 'Seçili ezan pakette yoksa sistem sesi çalar'}
                </AppText>
              </View>
              <AppText variant="caption" color="primaryDeep">
                {value.notify_sound === 'system' ? 'Sistem' : 'Ezan'}
              </AppText>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
            </Pressable>
          </Card>

          <AppText variant="overline" color="textTertiary" style={styles.sectionTitle}>
            VAKİT BAZLI BİLDİRİMLER
          </AppText>
          <Card padding={0}>
            {PRAYER_KEYS.map((key, index) => {
              const entry = prayerNotify(key);
              return (
                <View key={key}>
                  {index > 0 ? (
                    <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
                  ) : null}
                  <View style={styles.row}>
                    <View style={[styles.pickerIcon, { backgroundColor: theme.colors.primarySoft }]}>
                      <Ionicons name={PRAYER_ICONS[key]} size={15} color={theme.colors.primaryDeep} />
                    </View>
                    <View style={styles.flex}>
                      <AppText variant="body">{PRAYER_LABELS[key]} Vakti</AppText>
                      {soundsOn ? (
                        <AppText variant="caption" color="textTertiary">
                          {entry.sound_id ? `Özel ses: ${soundLabel(entry.sound_id)}` : inheritedLabel}
                        </AppText>
                      ) : null}
                    </View>
                    {soundsOn ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${PRAYER_LABELS[key]} sesi`}
                        onPress={() => {
                          setPrayerSoundKey(key);
                          setPicker('prayer-sound');
                        }}
                        style={styles.soundChip}
                      >
                        <Ionicons name="musical-notes-outline" size={14} color={theme.colors.primaryDeep} />
                        <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
                          {entry.sound_id ? 'Özel' : 'Ses'}
                        </AppText>
                      </Pressable>
                    ) : null}
                    <Switch
                      accessibilityLabel={`${PRAYER_LABELS[key]} bildirimi`}
                      value={entry.enabled}
                      onValueChange={(on) => setPrayerNotify(key, { enabled: on })}
                      trackColor={{ true: theme.colors.primary, false: theme.colors.border }}
                    />
                  </View>
                </View>
              );
            })}
          </Card>
          <AppText variant="caption" color="textTertiary" style={styles.note}>
            Bildirimler cihazınızda planlanır; uygulama kapalıyken de gelir.
            Özel sesler bildirimde yalnızca uygulama paketine eklenmiş ezan
            dosyaları için çalar; diğer sesler uygulama içinden dinlenir.
          </AppText>
        </>
      ) : null}

      {section === 'ses' && soundsOn ? (
        <>
          <Card padding={0}>
            <View style={styles.row}>
              <RowIcon name="musical-notes-outline" />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">Ses tercihi</AppText>
                <AppText variant="caption" color="textTertiary">
                  {value.sound_mode === 'custom'
                    ? `Özel: ${soundLabel(value.sound_id)}`
                    : `Varsayılan: ${prefs.default_sound?.title ?? 'ses yok'}`}
                </AppText>
              </View>
            </View>
            <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
            <SoundList
              sounds={prefs.sounds}
              selectedId={selectedSound?.id ?? null}
              onSelect={(id) => update({ sound_mode: 'custom', sound_id: id })}
            />
            {prefs.sounds.length === 0 ? (
              <View style={styles.row}>
                <AppText variant="caption" color="textTertiary">
                  Henüz ses eklenmedi.
                </AppText>
              </View>
            ) : null}
            {value.sound_mode === 'custom' ? (
              <>
                <View style={[styles.divider, { backgroundColor: theme.colors.divider }]} />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => update({ sound_mode: 'default', sound_id: null })}
                  style={styles.row}
                >
                  <Ionicons name="arrow-undo-outline" size={16} color={theme.colors.primaryDeep} />
                  <AppText variant="body" color="primaryDeep" style={styles.flex}>
                    Varsayılan sese dön
                  </AppText>
                </Pressable>
              </>
            ) : null}
          </Card>
          <AppText variant="caption" color="textTertiary" style={styles.note}>
            Vakit bazlı bildirimlerde de vakit başına ayrı ses seçebilirsiniz.
          </AppText>
        </>
      ) : null}

      {message ? (
        <AppText
          variant="caption"
          color={message.tone === 'ok' ? 'success' : 'warning'}
          accessibilityLiveRegion="polite"
          style={styles.message}
        >
          {message.text}
        </AppText>
      ) : null}

      <Button
        label="Kaydet"
        disabled={!dirty}
        loading={save.isPending}
        onPress={submit}
        fullWidth
      />

      {/* Şehir seçici */}
      <SelectSheet
        visible={picker === 'city'}
        title="Şehir seç"
        options={(cities.data ?? []).map((c) => c.name)}
        value={cityName(value.city_id, cities.data ?? [])}
        onSelect={(name) => {
          const city = (cities.data ?? []).find((c) => c.name === name);
          if (city) {
            update({ city_id: city.id, district_id: null });
          }
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
      {/* İlçe seçici */}
      <SelectSheet
        visible={picker === 'district'}
        title="İlçe seç"
        options={(districts.data ?? []).map((d) => d.name)}
        value={
          value.district_id != null
            ? (districts.data?.find((d) => d.id === value.district_id)?.name ?? null)
            : null
        }
        onSelect={(name) => {
          const district = (districts.data ?? []).find((d) => d.name === name);
          if (district) {
            update({ district_id: district.id });
          }
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
      {/* Vakit bazlı ses seçici */}
      <SelectSheet
        visible={picker === 'prayer-sound'}
        title={prayerSoundKey ? `${PRAYER_LABELS[prayerSoundKey]} için ses` : 'Ses seç'}
        options={[inheritedLabel, ...prefs.sounds.map((s) => s.title)]}
        value={
          prayerSoundKey
            ? prayerNotify(prayerSoundKey).sound_id
              ? soundLabel(prayerNotify(prayerSoundKey).sound_id)
              : inheritedLabel
            : undefined
        }
        onSelect={(name) => {
          if (!prayerSoundKey) {
            setPicker(null);
            return;
          }
          if (name === inheritedLabel) {
            setPrayerNotify(prayerSoundKey, { sound_id: null });
          } else {
            const sound = prefs.sounds.find((s) => s.title === name);
            if (sound) setPrayerNotify(prayerSoundKey, { sound_id: sound.id });
          }
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
      {/* Bildirim sesi seçici */}
      <SelectSheet
        visible={picker === 'notify-sound'}
        title="Bildirimde çalacak ses"
        options={['Ezan sesi', 'Sistem sesi']}
        value={value.notify_sound === 'system' ? 'Sistem sesi' : 'Ezan sesi'}
        onSelect={(name) => {
          update({ notify_sound: name === 'Sistem sesi' ? 'system' : 'ezan' });
          setPicker(null);
        }}
        onClose={() => setPicker(null)}
      />
    </Screen>
  );
}

function cityName(cityId: string | null, cities: GeoCity[]): string | null {
  if (!cityId) return null;
  return cities.find((c) => c.id === cityId)?.name ?? null;
}

/** Ayar satırlarının başındaki renkli simge rozeti. */
function RowIcon({ name }: { name: React.ComponentProps<typeof Ionicons>['name'] }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.pickerIcon, { backgroundColor: theme.colors.primarySoft }]}>
      <Ionicons name={name} size={16} color={theme.colors.primaryDeep} />
    </View>
  );
}

function PickerRow({
  icon,
  label,
  value,
  onPress,
  disabled = false,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string | null;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      onPress={disabled ? undefined : onPress}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: pressed && !disabled ? theme.colors.surfaceMuted : 'transparent' },
        disabled && { opacity: 0.5 },
      ]}
    >
      <View style={[styles.pickerIcon, { backgroundColor: theme.colors.surfaceMuted }]}>
        <Ionicons name={icon} size={16} color={theme.colors.primaryDeep} />
      </View>
      <View style={styles.flex}>
        <AppText variant="caption" color="textTertiary">
          {label}
        </AppText>
        <AppText variant="body" numberOfLines={1}>
          {value ?? 'Seçin'}
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
    </Pressable>
  );
}

function SoundList({ sounds, selectedId, onSelect }: {
  sounds: PrayerSound[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const current = useRef<ReturnType<ExpoAudioModule['createAudioPlayer']> | null>(null);
  const generation = useRef(0);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => {
    generation.current++;
    current.current?.remove();
    current.current = null;
  }, []);

  const preview = async (sound: PrayerSound) => {
    const request = ++generation.current;
    const releasePlayer = () => {
      const player = current.current;
      current.current = null;
      player?.remove();
    };
    releasePlayer();
    setError(null);
    if (previewId === sound.id) {
      setPreviewId(null);
      return;
    }
    setPreviewId(sound.id);
    try {
      // Web playback must start in the tap handler, without a native-module check or await.
      const audio: ExpoAudioModule | null = Platform.OS === 'web'
        ? require('expo-audio')
        : expoAudioModule();
      if (!audio) throw new Error('Ses önizlemesi için uygulamayı güncelleyin.');
      const remote = prayerSoundUrl(sound);
      const uri = Platform.OS === 'web' ? remote : await resolvePrayerAudioUri(sound);
      if (request !== generation.current) return;
      if (!uri) throw new Error('Ses dosyası bulunamadı.');
      // LiveKit owns the session while connected. Otherwise silent-mode playback
      // is a preference: an OS refusal must not prevent play in the current mode.
      if (Platform.OS === 'ios' && !konseyAudio.connected) {
        await audio.setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'duckOthers' })
          .catch(() => undefined);
      }
      if (request !== generation.current) return;
      const start = (source: string) => {
        const failed = () => {
          if (request !== generation.current) return;
          releasePlayer();
          if (remote && source !== remote) {
            start(remote);
          } else {
            setPreviewId(null);
            setError('Ezan sesi oynatılamadı. Bağlantınızı kontrol edip tekrar deneyin.');
          }
        };
        try {
          const player = audio.createAudioPlayer({ uri: source });
          current.current = player;
          player.addListener('playbackStatusUpdate', (status) => {
            if (request !== generation.current || current.current !== player) return;
            if (status.error) failed();
            else if (status.didJustFinish) {
              releasePlayer();
              setPreviewId(null);
            }
          });
          player.play();
        } catch {
          failed();
        }
      };
      start(uri);
    } catch (cause) {
      if (request !== generation.current) return;
      generation.current++;
      releasePlayer();
      setPreviewId(null);
      setError(cause instanceof Error ? cause.message : 'Ses çalınamadı.');
    }
  };
  return (
    <>
      {sounds.map((sound) => (
        <SoundRow
          key={sound.id}
          sound={sound}
          selected={selectedId === sound.id}
          playing={previewId === sound.id}
          onSelect={() => { onSelect(sound.id); void preview(sound); }}
          onPreview={() => void preview(sound)}
        />
      ))}
      {error ? <AppText variant="caption" color="danger">{error}</AppText> : null}
    </>
  );
}

function SoundRow({
  sound,
  selected,
  playing,
  onPreview,
  onSelect,
}: {
  sound: PrayerSound;
  selected: boolean;
  playing: boolean;
  onPreview: () => void;
  onSelect: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.row}>
      <View style={[styles.pickerIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <Ionicons name="musical-notes" size={15} color={theme.colors.primaryDeep} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${sound.title} sesini seç`}
        onPress={onSelect}
        style={({ pressed }) => [
          styles.flex,
          styles.rowInner,
          { backgroundColor: pressed ? theme.colors.surfaceMuted : 'transparent' },
        ]}
      >
        <Ionicons
          name={selected ? 'radio-button-on' : 'radio-button-off'}
          size={18}
          color={selected ? theme.colors.primary : theme.colors.textTertiary}
        />
        <View style={styles.flex}>
          <AppText variant="body" numberOfLines={1}>
            {sound.title}
            {sound.is_default ? ' · Varsayılan' : ''}
          </AppText>
          {sound.description ? (
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {sound.description}
            </AppText>
          ) : null}
        </View>
      </Pressable>
      <IconButton
        name={playing ? 'stop' : 'play'}
        accessibilityLabel={`${sound.title} ${playing ? 'önizlemesini durdur' : 'önizle'}`}
        variant="surface"
        size={16}
        onPress={onPreview}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { paddingVertical: 48, paddingHorizontal: 24, gap: 14, alignItems: 'center' },
  segment: {
    flexDirection: 'row',
    gap: 4,
    marginBottom: 14,
    padding: 4,
    borderRadius: 999,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 999,
  },
  cardGap: { marginTop: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    minHeight: 52,
  },
  rowInner: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  flex: { flex: 1 },
  pickerIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  soundChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.05)',
    maxWidth: 90,
  },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 56 },
  sectionTitle: { marginTop: 18, paddingHorizontal: 4 },
  note: { marginTop: 12, lineHeight: 17 },
  message: { marginTop: 12 },
});
