import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar } from '@/components/ui';
import { useAiEditorAccess } from '@/features/ai-editor/hooks';
import { TagSuggest } from '@/features/tags/components/TagSuggest';
import { MediaViewer, type ViewerMedia } from './MediaViewer';
import { useComposerTextActions } from './use-composer-text-actions';
import type { PostVisibility } from '@/features/feed/services/feed-service';
import { captureWithCamera } from '@/features/media/camera-capture';
import { pickMedia, type PickedAsset } from '@/features/media/media-picker';
import { VideoTrimEditor } from '@/features/media/components/VideoTrimEditor';
import type { PostUploadAsset } from '@/features/media/post-upload';
import {
  cancelVideoPreparation,
  generateVideoPoster,
  prepareVideoForUpload,
} from '@/features/media/video-service';
import { enqueueShare } from '@/features/share-center/share-runner';
import { useShareCenter } from '@/features/share-center/share-store';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useSafetyState } from '@/features/safety/hooks/use-safety';
import { useRouter } from '@/utils/router';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { VoicePostSheet } from '@/features/voice-post/VoicePostSheet';

const MAX_MEDIA = 10;
const MAX_BODY = 4000;
const DRAFT_PREFIX = 'trabzone.smartcomposer.draft.v1:';

// Sırayla dönen teşvik metinleri: boş inputta kullanıcıyı yazmaya
// davet eder, alan canlı görünür.
const PLACEHOLDERS = [
  "Trabzon'da neler oluyor?",
  'Aklından geçenleri paylaş…',
  'Deniz, spor, semt — anlat…',
  'Bugün ne yaptın?',
] as const;
const PLACEHOLDER_MS = 3800;

type ComposerAsset = PostUploadAsset & {
  key: string;
  /** Video için yerel kapak; `undefined`: üretiliyor, `null`: üretilemedi. */
  thumbnailUri?: string | null;
};

type SavedDraftAsset = {
  uri: string;
  mediaType: 'image' | 'video';
  mimeType: string | null;
  fileName: string | null;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
};

type SavedDraft = {
  version: 1;
  body: string;
  assets: SavedDraftAsset[];
  savedAt: number;
};

function finiteOrNull(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function readDraft(raw: string | null): SavedDraft | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SavedDraft> | null;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const body = typeof parsed.body === 'string' ? parsed.body.slice(0, MAX_BODY) : '';
    const assets = Array.isArray(parsed.assets)
      ? parsed.assets
          .filter((item): item is SavedDraftAsset => {
            if (!item || typeof item !== 'object') {
              return false;
            }
            const candidate = item as Partial<SavedDraftAsset>;
            return (
              typeof candidate.uri === 'string' &&
              (candidate.mediaType === 'image' || candidate.mediaType === 'video')
            );
          })
          .slice(0, MAX_MEDIA)
          .map((item) => ({
            uri: item.uri,
            mediaType: item.mediaType,
            mimeType: typeof item.mimeType === 'string' ? item.mimeType : null,
            fileName: typeof item.fileName === 'string' ? item.fileName : null,
            durationMs: finiteOrNull(item.durationMs),
            width: finiteOrNull(item.width),
            height: finiteOrNull(item.height),
            fileSize: finiteOrNull(item.fileSize),
          }))
      : [];
    if (!body.trim() && assets.length === 0) {
      return null;
    }
    return { version: 1, body, assets, savedAt: parsed.savedAt ?? 0 };
  } catch {
    return null;
  }
}

function toComposerAsset(picked: PickedAsset, index: number): ComposerAsset {
  return {
    key: `${picked.uri}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    uri: picked.uri,
    mediaType: picked.mediaType,
    mimeType: picked.mimeType,
    fileName: picked.fileName,
    durationMs: picked.durationMs,
    width: picked.width,
    height: picked.height,
    fileSize: picked.fileSize,
  };
}

/**
 * Akış üstündeki kompakt Smart Composer: metin + medya tek kartta.
 * Tam editör (`/compose/post`) ayrıdır; burada hızlı paylaşım yapılır.
 * Medya yükleme kuyruğu `uploadPostAssets` ile editörle ortaktır.
 */
export function SmartComposer({
  onFocusRequest,
  onDismiss,
}: {
  onFocusRequest?: () => void;
  onDismiss?: () => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  const { width: windowWidth } = useWindowDimensions();
  const { data: profile } = useMyProfile();
  const { data: safetyState } = useSafetyState();
  // AI Haber Editörü simgesi yalnızca yetkili hesaplara görünür.
  const { data: aiEditorAccess } = useAiEditorAccess();
  const aiIconVisible = aiEditorAccess?.composer_icon === true;

  const restricted = safetyState?.is_child_protected ?? false;
  const visibility: PostVisibility = restricted ? 'followers' : 'public';

  const [body, setBody] = useState('');
  // Basılı tut: pano metni varsa yapıştır, metin varsa tümünü kopyala.
  const textActions = useComposerTextActions({ body, setBody, maxLength: MAX_BODY });
  const [assets, setAssets] = useState<ComposerAsset[]>([]);
  const [busy, setBusy] = useState(false);
  const [postedFlash, setPostedFlash] = useState(false);
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  // Önizleme şeridindeki medyaya dokununca açılan tam ekran görüntüleyici.
  const [previewAsset, setPreviewAsset] = useState<ComposerAsset | null>(null);
  // Kırpma ekranında bekleyen video; `null` iken kapalı.
  const [trimAsset, setTrimAsset] = useState<PickedAsset | null>(null);
  const previewIndex = useMemo(() => {
    if (!previewAsset) {
      return 0;
    }
    const index = assets.findIndex((asset) => asset.key === previewAsset.key);
    return index >= 0 ? index : 0;
  }, [assets, previewAsset]);
  const previewMedia = useMemo<ViewerMedia[]>(
    () =>
      assets.map((asset) => ({
        id: asset.key,
        uri: asset.uri,
        media_type: asset.mediaType,
        thumbnailUri: asset.thumbnailUri ?? null,
        width: asset.width,
        height: asset.height,
      })),
    [assets],
  );
  // Teşvik metni dönüşümü: boşken placeholder'lar sırayla değişir.
  const [placeholderIndex, setPlaceholderIndex] = useState(0);
  // Sesli gönderi sayfaya gitmez; kayıt/önizleme/paylaşım sheet'te yerinde olur.
  const [voiceOpen, setVoiceOpen] = useState(false);

  // Mount'ta yumuşak giriş: kart hafif aşağıdan gelir.
  const enter = useSharedValue(reduceMotion ? 1 : 0);
  useEffect(() => {
    enter.value = withTiming(1, { duration: 450, easing: Easing.out(Easing.cubic) });
  }, [enter]);
  const enterStyle = useAnimatedStyle(() => ({
    opacity: enter.value,
    transform: [{ translateY: (1 - enter.value) * 14 }],
  }));

  // Kartta dönen ışık süpürmesi: premium his, çok hafif.
  const active = useScreenActive();
  const shine = useSharedValue(0);
  useEffect(() => {
    if (reduceMotion || !active) {
      shine.value = 0;
      return;
    }
    shine.value = withRepeat(
      withTiming(1, { duration: 4200, easing: Easing.inOut(Easing.quad) }),
      -1,
      false,
    );
  }, [reduceMotion, shine, active]);
  const shineStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -160 + shine.value * (windowWidth + 200) }],
  }));

  // Paylaş butonu aktifken hafif nabız: "paylaş"a davet eder.
  const pulse = useSharedValue(1);
  const canShareEarly =
    !busy && Boolean(profile?.id) && (body.trim().length > 0 || assets.length > 0);
  useEffect(() => {
    if (reduceMotion || !canShareEarly || busy || !active) {
      pulse.value = withTiming(1, { duration: 200 });
      return;
    }
    pulse.value = withRepeat(
      withTiming(1.045, { duration: 900, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
  }, [busy, canShareEarly, pulse, reduceMotion, active]);
  const pulseStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  // Placeholder döngüsü: yalnızca boşken anlamlı.
  useEffect(() => {
    if (body.trim().length > 0 || inputFocused || !active) {
      return;
    }
    const id = setInterval(
      () => setPlaceholderIndex((value) => (value + 1) % PLACEHOLDERS.length),
      PLACEHOLDER_MS,
    );
    return () => clearInterval(id);
  }, [body, inputFocused, active]);

  // state güncellemesi render sonrasına düşer; aynı karedeki çift
  // dokunuşu senkron ref ile de keseriz.
  const submittingRef = useRef(false);
  const profileId = profile?.id ?? null;
  const draftKey = profileId ? `${DRAFT_PREFIX}${profileId}` : null;

  const displayName =
    `${profile?.first_name ?? ''} ${profile?.last_name ?? ''}`.trim() || profile?.username || '';
  const avatarUrl = mediaPublicUrl('avatar', profile?.avatar_path);

  // Taslak geri yükleme: kullanıcıya özel, uygulama yeniden açılınca döner.
  useEffect(() => {
    if (!draftKey) {
      return;
    }
    let active = true;
    void AsyncStorage.getItem(draftKey)
      .then((raw) => {
        if (!active) {
          return;
        }
        const saved = readDraft(raw);
        if (!saved) {
          return;
        }
        setBody(saved.body);
        setAssets(
          saved.assets.map((asset, index) => ({
            ...asset,
            key: `draft-${index}-${asset.uri}`,
          })),
        );
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setDraftHydrated(true);
        }
      });
    return () => {
      active = false;
    };
  }, [draftKey]);

  // Taslak kaydı: metin/medya değişiminde 500ms sonra diske yazılır.
  const persistDraft = useCallback(async () => {
    if (!draftKey) {
      return;
    }
    const trimmed = body.trim();
    if (!trimmed && assets.length === 0) {
      await AsyncStorage.removeItem(draftKey);
      return;
    }
    const payload: SavedDraft = {
      version: 1,
      body: trimmed,
      assets: assets.map((asset) => ({
        uri: asset.uri,
        mediaType: asset.mediaType,
        mimeType: asset.mimeType,
        fileName: asset.fileName,
        durationMs: asset.durationMs ?? null,
        width: asset.width ?? null,
        height: asset.height ?? null,
        fileSize: asset.fileSize ?? null,
      })),
      savedAt: Date.now(),
    };
    await AsyncStorage.setItem(draftKey, JSON.stringify(payload));
  }, [assets, body, draftKey]);

  useEffect(() => {
    if (!draftHydrated || !draftKey || busy) {
      return;
    }
    const timer = setTimeout(() => {
      void persistDraft().catch(() => undefined);
    }, 500);
    return () => clearTimeout(timer);
  }, [busy, draftHydrated, draftKey, persistDraft]);

  // Seçilen videoların kapak karesi: önizlemede gerçek görsel gösterilir.
  useEffect(() => {
    const pending = assets.filter(
      (asset) => asset.mediaType === 'video' && asset.thumbnailUri === undefined,
    );
    if (pending.length === 0) {
      return;
    }
    let active = true;
    void (async () => {
      for (const asset of pending) {
        const poster = await generateVideoPoster(asset.uri);
        if (!active) {
          return;
        }
        setAssets((current) =>
          current.map((item) =>
            item.key === asset.key ? { ...item, thumbnailUri: poster?.uri ?? null } : item,
          ),
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [assets]);

  // Video sıkıştırmasını seçim anında başlat: "Paylaş" yalnızca yükleme
  // kadar bekler. Sonuç video-service içinde URI bazlı önbelleklenir.
  const videoSignature = useMemo(
    () =>
      assets
        .filter((asset) => asset.mediaType === 'video')
        .map((asset) => asset.uri)
        .join('|'),
    [assets],
  );

  useEffect(() => {
    if (!videoSignature) {
      return;
    }
    const videos = assets.filter((asset) => asset.mediaType === 'video');
    for (const asset of videos) {
      void prepareVideoForUpload(
        {
          uri: asset.uri,
          durationMs: asset.durationMs,
          width: asset.width,
          height: asset.height,
          size: asset.fileSize,
        },
        { onProgress: () => undefined },
      ).catch(() => undefined);
    }
    // `assets` her kapak güncellemesinde değişir; imza değişmedikçe
    // sıkıştırma yeniden tetiklenmez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoSignature]);

  const addPicked = useCallback((picked: PickedAsset[]) => {
    setAssets((current) => [
      ...current,
      ...picked
        .slice(0, MAX_MEDIA - current.length)
        .map((asset, index) => toComposerAsset(asset, current.length + index)),
    ]);
  }, []);

  const pickGallery = useCallback(async () => {
    if (busy) {
      return;
    }
    // Dokunuş anında haptik: native picker'ın açılış süresi (~yüzlerce ms)
    // kullanıcıya "tepkisiz" hissettirmesin.
    haptics.tap();
    const picked = await pickMedia({
      source: 'library',
      kind: 'all',
      multiple: true,
      limit: MAX_MEDIA - assets.length,
    });
    if (picked?.length) {
      addPicked(picked);
    }
  }, [addPicked, assets.length, busy]);

  // Kamerayla cekim: story kamerasi `target=post` ile acilir; cekilen
  // medya hikayeye degil bu bilesene captureWithCamera uzerinden doner.
  const openCamera = useCallback(async () => {
    if (busy || assets.length >= MAX_MEDIA) {
      return;
    }
    haptics.tap();
    const pendingCapture = captureWithCamera();
    router.push('/compose/story-camera?target=post' as never);
    const asset = await pendingCapture;
    if (asset) {
      addPicked([asset]);
    }
  }, [addPicked, assets.length, busy, router]);

  const pickVideo = useCallback(async () => {
    if (busy) {
      return;
    }
    haptics.tap();
    const picked = await pickMedia({
      source: 'library',
      kind: 'video',
      multiple: false,
    });
    // Video önce kırpma ekranına düşer; kırpma ffmpeg ile gerçekten
    // uygulanır (iOS allowsEditing Android'de çalışmaz). Web'de ffmpeg
    // yoktur; video doğrudan eklenir.
    if (picked?.[0]?.mediaType === 'video') {
      if (Platform.OS === 'web') {
        addPicked(picked);
      } else {
        setTrimAsset(picked[0]);
      }
    }
  }, [addPicked, busy]);

  const removeAsset = useCallback(
    (key: string) => {
      const target = assets.find((asset) => asset.key === key);
      if (target?.mediaType === 'video') {
        cancelVideoPreparation(target.uri);
      }
      setAssets((current) => current.filter((asset) => asset.key !== key));
    },
    [assets],
  );

  const canShare = !busy && Boolean(profileId) && (body.trim().length > 0 || assets.length > 0);

  const submit = useCallback(async () => {
    const trimmed = body.trim();
    if (!canShare || submittingRef.current || !profile?.id) {
      return;
    }
    submittingRef.current = true;
    haptics.tap();
    setBusy(true);
    try {
      // Paylaşım merkezi kuyruğuna bırakılır: yükleme ve yayınlama arka planda
      // sürer, kullanıcı akışta gezmeye devam eder.
      enqueueShare({
        ownerId: profile.id,
        ownerUsername: profile.username,
        payload: {
          kind: 'post',
          body: trimmed,
          visibility,
          city: null,
          assets: assets.map((asset) => ({
            key: asset.key,
            uri: asset.uri,
            mediaType: asset.mediaType,
            mimeType: asset.mimeType,
            fileName: asset.fileName,
            durationMs: asset.durationMs ?? null,
            width: asset.width ?? null,
            height: asset.height ?? null,
            fileSize: asset.fileSize ?? null,
          })),
          placeTag: null,
        },
        title: trimmed.split('\n')[0]?.slice(0, 80) ?? '',
        thumbnailUri: assets[0]?.thumbnailUri ?? assets[0]?.uri ?? null,
      });
      useShareCenter
        .getState()
        .showNotice('Paylaşımın kuyruğa alındı — uygulamada gezmeye devam edebilirsin.', 'info');

      // Başarı: alan temizlenir, taslak silinir; feed invalidate iş yayınlandığında
      // ShareCenterHost tarafından tetiklenir.
      setBody('');
      setAssets([]);
      setPostedFlash(true);
      haptics.success();
      if (draftKey) {
        void AsyncStorage.removeItem(draftKey).catch(() => undefined);
      }
      setTimeout(() => setPostedFlash(false), 2200);
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }, [assets, body, canShare, draftKey, profile, visibility]);

  if (!profileId) {
    return null;
  }

  // Önizleme çerçevesi tema token'ından gelir (açık/koyu uyumlu).
  const previewFrameStyle = {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.colors.border,
  };

  return (
    <Animated.View style={enterStyle}>
      <LinearGradient
        // Koyu semada kart siyah zemine oturur (arka planla ayni ton);
        // cam gorunum yalnizca acik semada kalir.
        colors={
          theme.scheme === 'dark'
            ? [theme.colors.background, theme.colors.background]
            : theme.gradients.glass
        }
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[
          styles.card,
          // Koyu semada kart saf siyah: gölge görünmez, gradyan+gölge
          // birleşimi iOS'ta maliyetli offscreen çizim uyarısı üretir.
          theme.scheme === 'dark' ? null : theme.shadows.card,
          { borderColor: theme.colors.glassBorder },
        ]}
      >
        {/* Cam yüzeyin üst kenarındaki ince ışık çizgisi. */}
        <View
          pointerEvents="none"
          style={[styles.glassHighlight, { backgroundColor: theme.colors.glassHighlight }]}
        />
        {/* Dönen ışık süpürmesi: premium parıltı, reduce-motion'da kapalı. */}
        {!reduceMotion ? (
          <Animated.View pointerEvents="none" style={[styles.shineBand, shineStyle]}>
            <LinearGradient
              colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.14)', 'rgba(255,255,255,0)']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.shineFill}
            />
          </Animated.View>
        ) : null}

        <View style={styles.headRow}>
          <Avatar
            uri={avatarUrl}
            name={displayName}
            size={40}
            recycleKey={profileId}
            ring
            borderColor={theme.colors.primarySoft}
          />
          <View style={styles.headText}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              Yeni bir gönderi oluştur
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              Trabzone topluluğuyla paylaş
            </AppText>
          </View>
          {voiceOpen ? null : postedFlash ? (
            <View style={[styles.postedBadge, { backgroundColor: theme.colors.successSoft }]}>
              <Ionicons name="checkmark" size={12} color={theme.colors.success} />
              <AppText variant="caption" color="success">
                Paylaşıldı
              </AppText>
            </View>
          ) : (
            // Hızlı kart görünürlüğünü/şehir gibi gelişmiş opsiyonlar için
            // tam editöre kısayol.
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Gelişmiş düzenleyiciyi aç"
              onPress={() => {
                haptics.tap();
                router.push('/compose/post' as never);
              }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.editButton,
                { backgroundColor: theme.colors.surfaceMuted },
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="create-outline" size={16} color={theme.colors.textSecondary} />
            </Pressable>
          )}
          {onDismiss && !voiceOpen ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Paylaşım alanını kapat"
              onPress={() => {
                haptics.tap();
                onDismiss();
              }}
              hitSlop={8}
              style={({ pressed }) => [
                styles.editButton,
                { backgroundColor: theme.colors.surfaceMuted },
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>

        {voiceOpen ? <VoicePostSheet visibility={visibility} onClose={() => setVoiceOpen(false)} /> : <>
        <View
          style={[
            styles.inputBox,
            {
              backgroundColor:
                theme.scheme === 'dark'
                  ? theme.colors.background
                  : theme.colors.inputBackground,
              borderColor: inputFocused ? theme.colors.primary : theme.colors.border,
              borderWidth: inputFocused ? 1.5 : StyleSheet.hairlineWidth,
            },
          ]}
        >
          {(() => {
            const input = (
              <TextInput
                value={body}
                onChangeText={setBody}
                placeholder={PLACEHOLDERS[placeholderIndex]}
                placeholderTextColor={theme.colors.textTertiary}
                multiline
                maxLength={MAX_BODY}
                editable={!busy}
                // Native'de basılı tut sisteme ait düzenleme menüsünü (Kopyala/
                // Yapıştır/Tümünü Seç) açar; web'de tarayıcı menüsü olmadığı
                // için özel Pressable menüsü devrede kalır.
                contextMenuHidden={Platform.OS === 'web'}
                blurOnSubmit={false}
                selection={textActions.selection}
                onSelectionChange={textActions.onSelectionChange}
                style={[styles.input, { color: theme.colors.text }]}
                onFocus={() => {
                  setInputFocused(true);
                  // Klavye açılınca başlık/medya listesiyle composer görünür
                  // kalsın diye liste başa kayar.
                  onFocusRequest?.();
                }}
                onBlur={() => setInputFocused(false)}
              />
            );
            return Platform.OS === 'web' ? (
              <Pressable onLongPress={textActions.onLongPress} delayLongPress={350}>
                {input}
              </Pressable>
            ) : (
              input
            );
          })()}

          {/* Odak koşuluna bağlama: satıra dokununca input blur olur ve panel
              jest tamamlanmadan unmount olur; onPress iptal edilir, seçim
              metne hiç eklenmez. Token yoksa bileşen zaten null döner. */}
          <TagSuggest
            body={body}
            cursor={textActions.selection.start}
            onPick={({ start, text }) => {
              const caret = textActions.selection.start;
              const next = (body.slice(0, start) + text + body.slice(caret)).slice(0, MAX_BODY);
              const nextCaret = Math.min(start + text.length, next.length);
              setBody(next);
              textActions.setSelection({ start: nextCaret, end: nextCaret });
            }}
          />

          {body.length > 0 && !busy ? (
            <View style={styles.charCountRow}>
              <AppText variant="caption" color="textTertiary" style={styles.charCount}>
                {body.length}/{MAX_BODY}
              </AppText>
            </View>
          ) : null}

          <View
            pointerEvents="none"
            style={[styles.controlsDivider, { backgroundColor: theme.colors.divider }]}
          />
          <View style={styles.controlsRow}>
            {/* En başta Ben Buradayım: check-in sayfasına kısayol; yeşil
                BURADA rozetinin tonuyla öne çıkar. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ben Buradayım — konumunu paylaş"
              onPress={() => {
                haptics.tap();
                router.push('/checkin' as never);
              }}
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [
                styles.controlButton,
                { backgroundColor: theme.colors.successSoft },
                { opacity: pressed || busy ? 0.55 : 1 },
              ]}
            >
              <Ionicons name="location" size={19} color={theme.colors.success} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Galeriden medya ekle"
              onPress={() => void pickGallery()}
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [
                styles.controlButton,
                { backgroundColor: theme.colors.primarySoft },
                { opacity: pressed || busy ? 0.55 : 1 },
              ]}
            >
              <Ionicons name="images-outline" size={19} color={theme.colors.primaryDeep} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Video ekle"
              onPress={() => void pickVideo()}
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [
                styles.controlButton,
                { backgroundColor: theme.colors.accentSoft },
                { opacity: pressed || busy ? 0.55 : 1 },
              ]}
            >
              <Ionicons name="videocam-outline" size={20} color={theme.colors.accent} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kamerayla fotoğraf veya video çek"
              onPress={() => void openCamera()}
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [
                styles.controlButton,
                { backgroundColor: theme.colors.surfaceMuted },
                { opacity: pressed || busy ? 0.55 : 1 },
              ]}
            >
              <Ionicons name="camera-outline" size={20} color={theme.colors.text} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sesli gönderi kaydet"
              onPress={() => {
                haptics.tap();
                setVoiceOpen(true);
              }}
              disabled={busy}
              hitSlop={8}
              style={({ pressed }) => [
                styles.controlButton,
                { backgroundColor: theme.colors.primarySoft },
                { opacity: pressed || busy ? 0.55 : 1 },
              ]}
            >
              <Ionicons name="mic-outline" size={20} color={theme.colors.primaryDeep} />
            </Pressable>
            {aiIconVisible ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="AI Haber Editörü"
                onPress={() => {
                  haptics.tap();
                  router.push('/ai-editor' as never);
                }}
                disabled={busy}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.controlButton,
                  { backgroundColor: theme.colors.primarySoft },
                  { opacity: pressed || busy ? 0.55 : 1 },
                ]}
              >
                <Ionicons name="sparkles" size={19} color={theme.colors.primaryDeep} />
              </Pressable>
            ) : null}

            <View style={styles.flex} />

            {busy ? (
              <LinearGradient
                colors={theme.gradients.primary}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.shareButton}
              >
                <ActivityIndicator size="small" color={theme.colors.onPrimary} />
              </LinearGradient>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Paylaş"
                onPress={() => void submit()}
                disabled={!canShare}
                style={{ opacity: !canShare ? 0.5 : 1 }}
              >
                {({ pressed }) => (
                  <Animated.View style={pulseStyle}>
                    <LinearGradient
                      colors={theme.gradients.primary}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={[styles.shareButton, { opacity: pressed ? 0.85 : 1 }]}
                    >
                      <AppText variant="label" color="onPrimary">
                        Paylaş
                      </AppText>
                    </LinearGradient>
                  </Animated.View>
                )}
              </Pressable>
            )}
          </View>
        </View>

        {/* Seçilen medya inputun altında listelenir; dokununca tam ekran
          önizleme açılır. */}
        {assets.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.previewRow}
            keyboardShouldPersistTaps="handled"
          >
            {assets.map((asset) => (
              <View key={asset.key} style={styles.previewCell}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Medyayı önizle"
                  onPress={() => setPreviewAsset(asset)}
                  disabled={busy}
                  style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                >
                  {asset.mediaType === 'image' ? (
                    <Image
                      source={{ uri: asset.uri }}
                      style={[styles.previewImage, previewFrameStyle]}
                      contentFit="cover"
                      recyclingKey={asset.uri}
                    />
                  ) : asset.thumbnailUri ? (
                    <Image
                      source={{ uri: asset.thumbnailUri }}
                      style={[styles.previewImage, previewFrameStyle]}
                      contentFit="cover"
                      recyclingKey={asset.thumbnailUri}
                    />
                  ) : (
                    <View
                      style={[
                        styles.previewImage,
                        styles.previewVideoFallback,
                        previewFrameStyle,
                        { backgroundColor: theme.colors.surfaceMuted },
                      ]}
                    >
                      <Ionicons name="videocam" size={22} color={theme.colors.textSecondary} />
                    </View>
                  )}
                  {asset.mediaType === 'video' ? (
                    <View style={styles.previewPlay} pointerEvents="none">
                      <Ionicons name="play" size={13} color="#FFFFFF" />
                    </View>
                  ) : null}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Medyayı kaldır"
                  onPress={() => removeAsset(asset.key)}
                  disabled={busy}
                  hitSlop={6}
                  style={[styles.previewRemove, { backgroundColor: theme.colors.overlay }]}
                >
                  <Ionicons name="close" size={12} color="#FFFFFF" />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        </>}
      </LinearGradient>

      {/* Tam ekran önizleme: görseller feed'in ortak görüntüleyicisinde,
        videolar kendi tam ekran oynatıcısında açılır (MarketMediaViewer
        video için oran koruyup küçük kutu gösterir). */}
      {previewAsset?.mediaType === 'image' ? (
        <MediaViewer
          visible={previewAsset !== null}
          media={previewMedia}
          startIndex={previewIndex}
          onClose={() => setPreviewAsset(null)}
        />
      ) : null}
      {previewAsset?.mediaType === 'video' ? (
        <Modal
          visible
          animationType="fade"
          onRequestClose={() => setPreviewAsset(null)}
          statusBarTranslucent
        >
          <ComposerVideoPreview uri={previewAsset.uri} onClose={() => setPreviewAsset(null)} />
        </Modal>
      ) : null}
      <Modal
        visible={trimAsset !== null}
        animationType="fade"
        onRequestClose={() => setTrimAsset(null)}
        statusBarTranslucent
      >
        {trimAsset ? (
          <VideoTrimEditor
            asset={trimAsset}
            onDone={(asset) => {
              setTrimAsset(null);
              addPicked([asset]);
            }}
            onCancel={() => setTrimAsset(null)}
          />
        ) : null}
      </Modal>
    </Animated.View>
  );
}

/**
 * Composer video önizlemesi: ekranı tamamen kaplayan oynatıcı.
 * `compose/video` ekranındaki tam ekran oynatıcıyla aynı desen.
 */
function ComposerVideoPreview({ uri, onClose }: { uri: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.play();
  });
  return (
    <View style={styles.previewFullscreen}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls
        allowsPictureInPicture={false}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Önizlemeyi kapat"
        onPress={onClose}
        hitSlop={10}
        style={({ pressed }) => [
          styles.previewFullscreenClose,
          { top: insets.top + 10, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Ionicons name="chevron-down" size={22} color="#FFFFFF" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 12,
    overflow: 'hidden',
  },
  glassHighlight: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: StyleSheet.hairlineWidth,
    opacity: 0.9,
  },
  shineBand: {
    position: 'absolute',
    top: -40,
    bottom: -40,
    left: 0,
    width: 90,
  },
  shineFill: { flex: 1 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  editButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headText: { flex: 1, gap: 1 },
  postedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  previewRow: { gap: 10, paddingVertical: 2 },
  previewFullscreen: { flex: 1, backgroundColor: '#000000' },
  previewFullscreenClose: {
    position: 'absolute',
    left: 14,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewCell: { width: 76, height: 76 },
  previewImage: {
    width: 76,
    height: 76,
    borderRadius: 18,
    overflow: 'hidden',
  },
  previewVideoFallback: { alignItems: 'center', justifyContent: 'center' },
  previewPlay: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewRemove: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputBox: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    gap: 8,
  },
  input: {
    fontSize: 15,
    lineHeight: 20,
    minHeight: 24,
    maxHeight: 120,
    padding: 0,
    textAlignVertical: 'top',
    includeFontPadding: false,
  },
  controlsDivider: { height: StyleSheet.hairlineWidth, marginTop: 2 },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    rowGap: 6,
    gap: 4,
    marginTop: 8,
  },
  charCountRow: { flexDirection: 'row', justifyContent: 'flex-end' },
  charCount: { fontVariant: ['tabular-nums'] },
  controlButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareButton: {
    minWidth: 78,
    height: 38,
    borderRadius: 19,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  flex: { flex: 1 },
});
