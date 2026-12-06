import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from '@/utils/router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { ActionSheet, AppText, Button, SelectSheet, TextField } from '@/components/ui';
import { Screen } from '@/components/ui/Screen';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { HelpCategoryGrid } from '@/features/help/components/HelpCategoryGrid';
import { HelpVideoTrim, HELP_VIDEO_MAX_SECONDS } from '@/features/help/components/HelpVideoTrim';
import {
  AUDIENCE_META,
  DEFAULT_CITY,
  HELP_CATEGORY_MAP,
  SHARE_MODE_META,
  TRABZON_DISTRICTS,
  URGENCY_META,
} from '@/features/help/constants';
import { currentHelpUserId } from '@/features/help/services/help-service';
import { useCreateHelpRequest } from '@/features/help/hooks/use-help';
import type {
  HelpAudience,
  HelpCategory,
  HelpShareMode,
  HelpUrgency,
} from '@/features/help/types';
import { uploadMedia, publicMediaUrl } from '@/features/media/media-service';
import { loadVideoThumbnails } from '@/features/media/video-service';
import { useDeviceLocation } from '@/features/map/hooks/use-map';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

type LatLng = { lat: number; lng: number };

const URGENCIES: HelpUrgency[] = ['low', 'normal', 'high', 'critical'];
const SHARE_MODES: HelpShareMode[] = ['district', 'approx', 'accepted', 'meetup'];
const AUDIENCES: HelpAudience[] = ['nearby', 'district', 'city', 'community'];

function Chip({
  label,
  active,
  hint,
  onPress,
}: {
  label: string;
  active: boolean;
  hint?: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: active ? theme.colors.primarySoft : theme.colors.surface,
          borderColor: active ? theme.colors.primary : theme.colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <AppText variant="label" color={active ? 'primary' : 'text'} align="center">
        {label}
      </AppText>
      {hint ? (
        <AppText variant="caption" color="textTertiary" align="center">
          {hint}
        </AppText>
      ) : null}
    </Pressable>
  );
}

/** Yerel video dosyasından kapak karesi (önizleme karosu için). */
async function videoPoster(uri: string): Promise<string | null> {
  const thumbnails = loadVideoThumbnails();
  if (!thumbnails) {
    return null;
  }
  try {
    const shot = await thumbnails.getThumbnailAsync(uri, { time: 0, quality: 0.6 });
    return shot.uri;
  } catch {
    return null;
  }
}

function SectionLabel({ text, hint }: { text: string; hint?: string }) {
  return (
    <View style={styles.sectionLabel}>
      <AppText variant="label">{text}</AppText>
      {hint ? (
        <AppText variant="caption" color="textTertiary">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

export default function HelpCreateScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const profile = useMyProfile();
  const location = useDeviceLocation();
  const create = useCreateHelpRequest();

  const [category, setCategory] = useState<HelpCategory | null>(null);
  const [subKind, setSubKind] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [urgency, setUrgency] = useState<HelpUrgency>('normal');
  const [shareMode, setShareMode] = useState<HelpShareMode>('approx');
  const [audience, setAudience] = useState<HelpAudience>('district');
  const [district, setDistrict] = useState<string | null>(null);
  const [meetupPoint, setMeetupPoint] = useState('');
  const [coords, setCoords] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [districtSheet, setDistrictSheet] = useState(false);
  const [photos, setPhotos] = useState<{ path: string; url: string | null; localUri: string }[]>([]);
  const [videos, setVideos] = useState<
    { path: string; url: string | null; localUri: string; poster: string | null }[]
  >([]);
  const [uploading, setUploading] = useState(false);
  const [mediaSheet, setMediaSheet] = useState(false);
  const [trimSource, setTrimSource] = useState<{ uri: string; durationMs: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Kategoriye özel alanlar
  const [vehicleType, setVehicleType] = useState('');
  const [safePlace, setSafePlace] = useState<boolean | null>(null);
  const [timeWindow, setTimeWindow] = useState('');
  const [fromWhere, setFromWhere] = useState('');
  const [toWhere, setToWhere] = useState('');
  const [partySize, setPartySize] = useState('1');
  const [needWhat, setNeedWhat] = useState('');
  const [deliveryPref, setDeliveryPref] = useState<string | null>(null);

  const meta = category ? HELP_CATEGORY_MAP[category] : null;
  const subKindLabel = useMemo(
    () => meta?.subKinds.find((s) => s.key === subKind)?.label ?? null,
    [meta, subKind],
  );

  const pickLocation = useCallback(async () => {
    setLocating(true);
    try {
      const point = await location.request();
      if (point) {
        setCoords(point);
        haptics.success();
      } else {
        setError('Konum alınamadı; ilçeni listeden seçebilirsin.');
      }
    } finally {
      setLocating(false);
    }
  }, [location]);

  const uploadAssets = useCallback(
    async (
      assets: { uri: string; mimeType?: string | null }[],
      kind: 'image' | 'video',
    ) => {
      const uid = await currentHelpUserId();
      if (!uid) {
        setError('Oturum bulunamadı.');
        return;
      }
      setUploading(true);
      try {
        let failed = 0;
        for (const asset of assets) {
          const uploaded = await uploadMedia({
            bucket: 'posts',
            folder: uid,
            uri: asset.uri,
            mime: asset.mimeType ?? (kind === 'image' ? 'image/jpeg' : 'video/mp4'),
          });
          if (!uploaded.ok) {
            failed += 1;
            continue;
          }
          if (kind === 'image') {
            const item = {
              path: uploaded.data.path,
              url: uploaded.data.publicUrl,
              localUri: asset.uri,
            };
            setPhotos((prev) => [...prev, item]);
          } else {
            const poster = await videoPoster(asset.uri);
            const item = {
              path: uploaded.data.path,
              url: uploaded.data.publicUrl,
              localUri: asset.uri,
              poster,
            };
            setVideos((prev) => [...prev, item]);
          }
        }
        if (failed > 0) {
          haptics.error();
          setError(`${failed} dosya yüklenemedi; tekrar deneyebilirsin.`);
        } else {
          haptics.success();
        }
      } finally {
        setUploading(false);
      }
    },
    [],
  );

  const pickPhotoGallery = useCallback(async () => {
    setError(null);
    if (photos.length >= 4) {
      setError('En fazla 4 fotoğraf ekleyebilirsin.');
      return;
    }
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Fotoğraf eklemek için galeri izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      exif: false,
      allowsMultipleSelection: true,
      selectionLimit: 4 - photos.length,
    });
    if (result.canceled) {
      return;
    }
    await uploadAssets(result.assets.slice(0, 4 - photos.length), 'image');
  }, [photos.length, uploadAssets]);

  const capturePhoto = useCallback(async () => {
    setError(null);
    if (photos.length >= 4) {
      setError('En fazla 4 fotoğraf ekleyebilirsin.');
      return;
    }
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError('Fotoğraf çekmek için kamera izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      exif: false,
    });
    if (result.canceled || !result.assets[0]) {
      return;
    }
    await uploadAssets([result.assets[0]], 'image');
  }, [photos.length, uploadAssets]);

  const addVideo = useCallback(
    async (asset: { uri: string; duration?: number | null; mimeType?: string | null }) => {
      const durationMs = asset.duration ?? 0;
      // 30 sn'yi aşan videolarda kullanıcı kırpılacak bölümü kendisi seçer.
      if (durationMs > (HELP_VIDEO_MAX_SECONDS + 0.5) * 1000) {
        setTrimSource({ uri: asset.uri, durationMs });
        return;
      }
      await uploadAssets([{ uri: asset.uri, mimeType: asset.mimeType }], 'video');
    },
    [uploadAssets],
  );

  const pickVideoGallery = useCallback(async () => {
    setError(null);
    if (videos.length >= 1) {
      setError('En fazla 1 video ekleyebilirsin.');
      return;
    }
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Video eklemek için galeri izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      quality: 0.7,
    });
    if (result.canceled || !result.assets[0]) {
      return;
    }
    await addVideo(result.assets[0]);
  }, [videos.length, addVideo]);

  const captureVideo = useCallback(async () => {
    setError(null);
    if (videos.length >= 1) {
      setError('En fazla 1 video ekleyebilirsin.');
      return;
    }
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      setError('Video çekmek için kamera izni gerekli.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['videos'],
      videoMaxDuration: HELP_VIDEO_MAX_SECONDS,
      quality: 0.7,
    });
    if (result.canceled || !result.assets[0]) {
      return;
    }
    await addVideo(result.assets[0]);
  }, [videos.length, addVideo]);

  const handleTrimmed = useCallback(
    async (uri: string) => {
      setTrimSource(null);
      await uploadAssets([{ uri, mimeType: 'video/mp4' }], 'video');
    },
    [uploadAssets],
  );

  const details = useMemo((): Record<string, unknown> => {
    if (!category) return {};
    switch (category) {
      case 'vehicle':
        return {
          vehicle_type: vehicleType || null,
          safe_place: safePlace,
        };
      case 'shelter':
        return { time_window: timeWindow || null };
      case 'transport':
        return {
          from: fromWhere || null,
          to: toWhere || null,
          party_size: Math.max(1, parseInt(partySize, 10) || 1),
          time_window: timeWindow || null,
        };
      case 'essentials':
        return { need: needWhat || subKindLabel, delivery: deliveryPref };
      case 'health':
        return { need: needWhat || null };
      default:
        return {};
    }
  }, [
    category,
    vehicleType,
    safePlace,
    timeWindow,
    fromWhere,
    toWhere,
    partySize,
    needWhat,
    subKindLabel,
    deliveryPref,
  ]);

  const canSubmit = Boolean(category) && title.trim().length >= 3 && !create.isPending;

  const submit = useCallback(async () => {
    if (!category) return;
    setError(null);
    try {
      const result = await create.mutateAsync({
        client_key: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
        category,
        sub_kind: subKind,
        title: title.trim(),
        description: description.trim() || null,
        details,
        urgency,
        share_mode: shareMode,
        audience,
        contact_pref: 'chat',
        city: profile.data?.city ?? DEFAULT_CITY,
        district: district ?? profile.data?.district ?? null,
        lat: shareMode === 'district' ? null : coords?.lat ?? null,
        lng: shareMode === 'district' ? null : coords?.lng ?? null,
        meetup_point: shareMode === 'meetup' ? meetupPoint.trim() || null : null,
        photo_paths: photos.map((p) => p.path),
        video_paths: videos.map((v) => v.path),
      });
      haptics.success();
      router.replace(`/help/request/${result.id}` as never);
    } catch (e) {
      haptics.error();
      setError(
        e && typeof e === 'object' && 'message' in e
          ? String((e as { message: unknown }).message)
          : 'Çağrı oluşturulamadı.',
      );
    }
  }, [
    category,
    subKind,
    title,
    description,
    details,
    urgency,
    shareMode,
    audience,
    district,
    coords,
    meetupPoint,
    photos,
    videos,
    profile.data,
    create,
    router,
  ]);

  return (
    <Screen edges={['top', 'left', 'right']}>
      <ScreenHeader title="Yardım İste" onBack={() => router.back()} />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {/* Kategori */}
        <SectionLabel text="Nasıl bir desteğe ihtiyacın var?" />
        <HelpCategoryGrid
          selected={category}
          onSelect={(next) => {
            setCategory(next);
            setSubKind(null);
            if (!title.trim()) setTitle('');
          }}
        />

        {meta?.emergencyHint ? (
          <View
            style={[
              styles.emergencyHint,
              { backgroundColor: theme.colors.dangerSoft, borderColor: theme.colors.danger },
            ]}
          >
            <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
            <AppText variant="caption" color="textSecondary" style={styles.flex}>
              Hayati tehlike, şiddet veya ciddi yaralanma durumunda bu formu
              kullanma — doğrudan <AppText variant="caption" color="danger">112</AppText>&apos;yi ara.
            </AppText>
          </View>
        ) : null}

        {meta ? (
          <>
            <SectionLabel text="İhtiyaç türü" />
            <View style={styles.chips}>
              {meta.subKinds.map((s) => (
                <Chip
                  key={s.key}
                  label={s.label}
                  active={subKind === s.key}
                  onPress={() => {
                    setSubKind(s.key);
                    if (!title.trim()) {
                      setTitle(s.label);
                    }
                  }}
                />
              ))}
            </View>

            {/* Kategoriye özel alanlar */}
            {category === 'vehicle' ? (
              <>
                <TextField
                  label="Araç türü"
                  placeholder="Örn. binek otomobil, motosiklet"
                  value={vehicleType}
                  onChangeText={setVehicleType}
                  maxLength={60}
                />
                <SectionLabel text="Güvenli bir yerde misin?" />
                <View style={styles.chips}>
                  <Chip label="Evet, güvendeyim" active={safePlace === true} onPress={() => setSafePlace(true)} />
                  <Chip label="Hayır / emin değilim" active={safePlace === false} onPress={() => setSafePlace(false)} />
                </View>
              </>
            ) : null}

            {category === 'shelter' ? (
              <TextField
                label="Ne zaman aralığında gerekli?"
                placeholder="Örn. bu gece, 2-3 saat içinde"
                value={timeWindow}
                onChangeText={setTimeWindow}
                maxLength={80}
              />
            ) : null}

            {category === 'transport' ? (
              <>
                <TextField
                  label="Nereden?"
                  placeholder="Bulunduğun nokta"
                  value={fromWhere}
                  onChangeText={setFromWhere}
                  maxLength={100}
                />
                <TextField
                  label="Nereye?"
                  placeholder="Gitmek istediğin yer"
                  value={toWhere}
                  onChangeText={setToWhere}
                  maxLength={100}
                />
                <View style={styles.inlineRow}>
                  <View style={styles.flex}>
                    <TextField
                      label="Kaç kişi?"
                      keyboardType="number-pad"
                      value={partySize}
                      onChangeText={setPartySize}
                      maxLength={2}
                    />
                  </View>
                  <View style={styles.flex}>
                    <TextField
                      label="Ne zaman?"
                      placeholder="Örn. şimdi, 1 saat içinde"
                      value={timeWindow}
                      onChangeText={setTimeWindow}
                      maxLength={60}
                    />
                  </View>
                </View>
              </>
            ) : null}

            {category === 'essentials' ? (
              <>
                <TextField
                  label="Neye ihtiyacın var?"
                  placeholder="Örn. sıcak yemek, çocuk bezi"
                  value={needWhat}
                  onChangeText={setNeedWhat}
                  maxLength={120}
                />
                <SectionLabel text="Teslim tercihi" />
                <View style={styles.chips}>
                  <Chip label="Bölgeden teslim alabilirim" active={deliveryPref === 'pickup'} onPress={() => setDeliveryPref('pickup')} />
                  <Chip label="Güvenli teslimat gerekli" active={deliveryPref === 'delivery'} onPress={() => setDeliveryPref('delivery')} />
                </View>
              </>
            ) : null}

            {category === 'health' ? (
              <TextField
                label="Kısa not (isteğe bağlı)"
                placeholder="Örn. nöbetçi eczaneye ulaşım lazım"
                value={needWhat}
                onChangeText={setNeedWhat}
                maxLength={120}
                hint="Tıbbi tavsiye veya teşhis paylaşma; acil durumda 112."
              />
            ) : null}

            {/* Ortak alanlar */}
            <TextField
              label="Çağrı başlığı"
              placeholder="Kısa ve net bir başlık"
              value={title}
              onChangeText={setTitle}
              maxLength={120}
            />
            <TextField
              label="Kısa açıklama (isteğe bağlı)"
              placeholder="Durumunu birkaç cümleyle anlat"
              value={description}
              onChangeText={setDescription}
              maxLength={800}
              multiline
            />

            <SectionLabel text="Aciliyet" />
            <View style={styles.chips}>
              {URGENCIES.map((u) => (
                <Chip key={u} label={URGENCY_META[u].label} active={urgency === u} onPress={() => setUrgency(u)} />
              ))}
            </View>

            {/* Konum */}
            <SectionLabel
              text="Konum paylaşımı"
              hint="Tam adresin hiçbir zaman herkese açık gösterilmez"
            />
            <View style={styles.chips}>
              {SHARE_MODES.map((mode) => (
                <Chip
                  key={mode}
                  label={SHARE_MODE_META[mode].label}
                  hint={SHARE_MODE_META[mode].hint}
                  active={shareMode === mode}
                  onPress={() => setShareMode(mode)}
                />
              ))}
            </View>

            {shareMode === 'meetup' ? (
              <TextField
                label="Güvenli buluşma noktası"
                placeholder="Örn. Meydan parkı girişi, hastane önü"
                value={meetupPoint}
                onChangeText={setMeetupPoint}
                maxLength={200}
                hint="Kalabalık ve aydınlık bir yer seç"
              />
            ) : null}

            {shareMode !== 'district' ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void pickLocation()}
                disabled={locating}
                style={({ pressed }) => [
                  styles.locationBtn,
                  { borderColor: theme.colors.border, backgroundColor: theme.colors.surface, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                {locating ? (
                  <ActivityIndicator size="small" color={theme.colors.primary} />
                ) : (
                  <Ionicons
                    name={coords ? 'checkmark-circle' : 'locate-outline'}
                    size={17}
                    color={coords ? theme.colors.success : theme.colors.primaryDeep}
                  />
                )}
                <AppText variant="label" color={coords ? 'success' : 'text'}>
                  {coords ? 'Konum alındı' : 'Konumumu paylaş'}
                </AppText>
              </Pressable>
            ) : null}

            <SectionLabel text="Bölge (isteğe bağlı)" hint="Konum izni yoksa ilçeni seç" />
            <Pressable
              accessibilityRole="button"
              onPress={() => setDistrictSheet(true)}
              style={({ pressed }) => [
                styles.locationBtn,
                { borderColor: theme.colors.border, backgroundColor: theme.colors.surface, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Ionicons name="map-outline" size={17} color={theme.colors.primaryDeep} />
              <AppText variant="label">
                {district ?? profile.data?.district ?? 'İlçe seç'}
              </AppText>
              <Ionicons name="chevron-down" size={14} color={theme.colors.textTertiary} />
            </Pressable>

            <SectionLabel text="Kimlere gösterilsin?" />
            <View style={styles.chips}>
              {AUDIENCES.map((a) => (
                <Chip
                  key={a}
                  label={AUDIENCE_META[a].label}
                  hint={AUDIENCE_META[a].hint}
                  active={audience === a}
                  onPress={() => setAudience(a)}
                />
              ))}
            </View>

            {/* Medya */}
            <SectionLabel
              text="Fotoğraf / video (isteğe bağlı)"
              hint="En fazla 4 fotoğraf ve 1 video (30 sn) · kişisel bilgi içermesin"
            />
            <View style={styles.photoRow}>
              {photos.map((photo) => (
                <View key={photo.path} style={styles.photoWrap}>
                  <Image
                    source={{
                      uri: photo.localUri || photo.url || publicMediaUrl('posts', photo.path) || undefined,
                    }}
                    style={styles.photo}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Fotoğrafı kaldır"
                    onPress={() => setPhotos((prev) => prev.filter((p) => p.path !== photo.path))}
                    style={[styles.photoRemove, { backgroundColor: theme.colors.overlay }]}
                  >
                    <Ionicons name="close" size={12} color="#fff" />
                  </Pressable>
                </View>
              ))}
              {videos.map((video) => (
                <View key={video.path} style={styles.photoWrap}>
                  {video.poster ? (
                    <Image source={{ uri: video.poster }} style={styles.photo} />
                  ) : (
                    <View style={[styles.photo, { backgroundColor: '#000' }]} />
                  )}
                  <View style={styles.videoBadge}>
                    <Ionicons name="play" size={12} color="#fff" />
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Videoyu kaldır"
                    onPress={() => setVideos((prev) => prev.filter((v) => v.path !== video.path))}
                    style={[styles.photoRemove, { backgroundColor: theme.colors.overlay }]}
                  >
                    <Ionicons name="close" size={12} color="#fff" />
                  </Pressable>
                </View>
              ))}
              {photos.length < 4 || videos.length < 1 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    haptics.tap();
                    setMediaSheet(true);
                  }}
                  disabled={uploading}
                  style={({ pressed }) => [
                    styles.photoAdd,
                    { borderColor: theme.colors.border, opacity: pressed || uploading ? 0.7 : 1 },
                  ]}
                >
                  {uploading ? (
                    <ActivityIndicator size="small" color={theme.colors.primary} />
                  ) : (
                    <>
                      <Ionicons name="add" size={20} color={theme.colors.textTertiary} />
                      <AppText variant="caption" color="textTertiary">
                        Ekle
                      </AppText>
                    </>
                  )}
                </Pressable>
              ) : null}
            </View>

            <AppText variant="caption" color="textTertiary">
              Telefon numarası, kimlik veya açık adres gibi hassas bilgileri
              çağrına ekleme. İletişim uygulama içinden güvenle kurulur.
            </AppText>

            {error ? (
              <AppText variant="caption" color="danger">
                {error}
              </AppText>
            ) : null}

            <Button
              label="Çağrıyı Yayınla"
              variant="primary"
              loading={create.isPending}
              disabled={!canSubmit}
              onPress={() => void submit()}
            />
            {!district && !coords ? (
              <AppText variant="caption" color="textTertiary" align="center">
                Bölge eklemeden de yayınlayabilirsin; konum eklemek çağrının görünürlüğünü artırır.
              </AppText>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      <SelectSheet
        visible={districtSheet}
        title="İlçe seç"
        options={TRABZON_DISTRICTS}
        value={district}
        onSelect={(value) => {
          setDistrict(value);
          setDistrictSheet(false);
        }}
        onClose={() => setDistrictSheet(false)}
      />

      <ActionSheet
        visible={mediaSheet}
        title="Medya ekle"
        items={[
          ...(photos.length < 4
            ? [
                { key: 'photo_camera', label: 'Fotoğraf çek', icon: 'camera-outline' as const },
                { key: 'photo_gallery', label: 'Galeriden fotoğraf seç', icon: 'images-outline' as const },
              ]
            : []),
          ...(videos.length < 1
            ? [
                {
                  key: 'video_camera',
                  label: `Video çek (en fazla ${HELP_VIDEO_MAX_SECONDS} sn)`,
                  icon: 'videocam-outline' as const,
                },
                { key: 'video_gallery', label: 'Galeriden video seç', icon: 'film-outline' as const },
              ]
            : []),
        ]}
        onSelect={(key) => {
          setMediaSheet(false);
          if (key === 'photo_camera') {
            void capturePhoto();
          } else if (key === 'photo_gallery') {
            void pickPhotoGallery();
          } else if (key === 'video_camera') {
            void captureVideo();
          } else if (key === 'video_gallery') {
            void pickVideoGallery();
          }
        }}
        onClose={() => setMediaSheet(false)}
      />

      <HelpVideoTrim
        source={trimSource}
        onDone={(uri) => void handleTrimmed(uri)}
        onClose={() => setTrimSource(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 14, gap: 14, paddingBottom: 40 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1.5,
    gap: 2,
  },
  sectionLabel: { gap: 2, marginTop: 2 },
  emergencyHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    padding: 10,
  },
  inlineRow: { flexDirection: 'row', gap: 10 },
  locationBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 11,
    paddingHorizontal: 12,
    alignSelf: 'flex-start',
  },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  photoWrap: { width: 72, height: 72 },
  photo: { width: 72, height: 72, borderRadius: 14 },
  photoRemove: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoAdd: {
    width: 72,
    height: 72,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  videoBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
