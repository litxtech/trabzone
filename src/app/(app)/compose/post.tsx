import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import { AppText, Avatar, Button, Screen, ScreenHeader } from '@/components/ui';
import { MediaViewer } from '@/features/feed/components/MediaViewer';
import {
  ComposerLocationRow,
  ComposerLocationSheet,
  type ComposerLocation,
} from '@/features/feed/components/ComposerLocationPicker';
import { useComposerTextActions } from '@/features/feed/components/use-composer-text-actions';
import { TagSuggest } from '@/features/tags/components/TagSuggest';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { TopicPicker } from '@/features/tags/components/TopicPicker';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { VideoTrimEditor } from '@/features/media/components/VideoTrimEditor';
import { VoicePostSheet } from '@/features/voice-post/VoicePostSheet';
import { pickMedia, type PickedAsset } from '@/features/media/media-picker';
import { publicMediaUrl, type UploadedMedia } from '@/features/media/media-service';
import {
  cancelVideoPreparation,
  formatVideoSize,
  generateVideoPoster,
  prepareVideoForUpload,
} from '@/features/media/video-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { consumeComposerPrefill } from '@/features/ai-editor/compose-handoff';
import { useAiEditorAccess } from '@/features/ai-editor/hooks';
import { usePost, useUpdatePost } from '@/features/feed/hooks/use-feed';
import { enqueueShare } from '@/features/share-center/share-runner';
import { useShareCenter } from '@/features/share-center/share-store';
import type { FeedPost, PostVisibility } from '@/features/feed/services/feed-service';
import { useDeferredExit } from '@/hooks/use-deferred-exit';
import { useMeasuredWidth } from '@/hooks/use-measured-width';
import { useSafetyState } from '@/features/safety/hooks/use-safety';
import type { ExploreSearchItem } from '@/features/explore/types';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

const MAX_MEDIA = 10;
const MAX_BODY = 4000;
const DRAFT_KEY = 'trabzone.compose.post.draft.v1';

type DraftAsset = {
  key: string;
  uri: string;
  mediaType: 'image' | 'video';
  mimeType: string | null;
  fileName: string | null;
  /** Video için yerel kapak. `undefined`: henüz üretilmedi, `null`: üretilemedi. */
  thumbnailUri?: string | null;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
  uploaded?: UploadedMedia;
};

type SavedPostDraft = {
  version: 1;
  body: string;
  visibility: PostVisibility;
  city: string | null;
  /** Paylaşım merkezinden düzenlemeye açılan işlerde mekân etiketi korunur. */
  placeTag?: ExploreSearchItem | null;
  /** Birleşik konum seçimi (pin / bölge / işletme). */
  location?: ComposerLocation | null;
  assets: DraftAsset[];
  savedAt: number;
};

type DraftPayload = {
  uri: string;
  mediaType: 'image' | 'video';
  mimeType: string | null;
  fileName: string | null;
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
};

function finiteOrNull(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** "+" menüsünden galeride seçilen medyayı taşıyan parametreyi çözer. */
function parseDraft(raw: string | undefined): DraftAsset[] {
  if (typeof raw !== 'string' || raw.length === 0) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter((item): item is DraftPayload => {
        if (!item || typeof item !== 'object') {
          return false;
        }
        const candidate = item as Partial<DraftPayload>;
        return (
          typeof candidate.uri === 'string' &&
          (candidate.mediaType === 'image' || candidate.mediaType === 'video')
        );
      })
      .slice(0, MAX_MEDIA)
      .map((item, index) => ({
        key: `draft-${index}-${item.uri}`,
        uri: item.uri,
        mediaType: item.mediaType,
        mimeType: typeof item.mimeType === 'string' ? item.mimeType : null,
        fileName: typeof item.fileName === 'string' ? item.fileName : null,
        // Meta veri taşınırsa "Paylaş" anında native okuma beklenmez ve
        // sıkıştırma bit hızı doğru seçilir.
        durationMs: finiteOrNull(item.durationMs),
        width: finiteOrNull(item.width),
        height: finiteOrNull(item.height),
        fileSize: finiteOrNull(item.fileSize),
      }));
  } catch {
    return [];
  }
}

function readSavedDraft(raw: string | null): SavedPostDraft | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SavedPostDraft> | null;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    const body = typeof parsed.body === 'string' ? parsed.body.slice(0, MAX_BODY) : '';
    const visibility: PostVisibility = parsed.visibility === 'followers' ? 'followers' : 'public';
    const city = typeof parsed.city === 'string' ? parsed.city : null;
    const placeTag =
      parsed.placeTag && typeof parsed.placeTag === 'object'
        ? (parsed.placeTag as ExploreSearchItem)
        : null;
    // Eski taslaklar yalnızca `placeTag` taşır; yeni birleşik `location`
    // alanına çevrilir.
    const location: ComposerLocation | null =
      parsed.location && typeof parsed.location === 'object'
        ? (parsed.location as ComposerLocation)
        : placeTag
          ? { type: 'place', place: placeTag }
          : null;
    const assets = Array.isArray(parsed.assets)
      ? parsed.assets
          .filter((item): item is DraftAsset => {
            if (!item || typeof item !== 'object') {
              return false;
            }
            const candidate = item as Partial<DraftAsset>;
            return (
              typeof candidate.uri === 'string' &&
              (candidate.mediaType === 'image' || candidate.mediaType === 'video')
            );
          })
          .slice(0, MAX_MEDIA)
          .map((item, index) => ({
            key: typeof item.key === 'string' ? item.key : `saved-${index}`,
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
    if (!body.trim() && !city && assets.length === 0) {
      return null;
    }
    return { version: 1, body, visibility, city, location, assets, savedAt: parsed.savedAt ?? 0 };
  } catch {
    return null;
  }
}

export default function ComposePostScreen() {
  return (
    <FeatureGate feature="social.post_create" title="Gönderi">
      <ComposePostScreenInner />
    </FeatureGate>
  );
}

function ComposePostScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{
    postId?: string;
    media?: string;
    draft?: string;
  }>();
  const editingId = typeof params.postId === 'string' && params.postId ? params.postId : null;

  const { data: existing, isLoading } = usePost(editingId ?? '');
  const initialAssets = useMemo(() => parseDraft(params.draft), [params.draft]);

  // Doğrudan bağlantıyla gelindiğinde geri gidilecek ekran olmayabilir.
  const leaveEditor = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace('/feed' as never);
  };

  if (editingId && !existing) {
    return (
      <Screen edges={['top', 'left', 'right', 'bottom']}>
        <ScreenHeader title="Gönderiyi düzenle" onBack={leaveEditor} />
        <View style={styles.loadingBox}>
          {isLoading ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : (
            <AppText variant="body" color="textSecondary" align="center">
              Gönderi yüklenemedi.
            </AppText>
          )}
        </View>
      </Screen>
    );
  }

  return (
    <ComposePostForm
      // Düzenlenecek gönderi değiştiğinde form durumunun sıfırlanmasını sağlar.
      key={editingId ?? 'new'}
      editingId={editingId}
      existing={existing ?? null}
      initialAssets={initialAssets}
    />
  );
}

function ComposePostForm({
  editingId,
  existing,
  initialAssets,
}: {
  editingId: string | null;
  existing: FeedPost | null;
  initialAssets: DraftAsset[];
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();

  /**
   * Önizleme hücreleri kare ve üç sütunlu. Yüzde genişlik + `aspectRatio`
   * Yoga'da yüksekliği 0'a düşürebildiği için boyut ızgaranın ölçülen
   * genişliğinden sayısal olarak hesaplanır.
   */
  const mediaGrid = useMeasuredWidth(Math.max(1, Math.min(windowWidth - 40, 720)));
  const mediaCellSize = Math.max(48, Math.round(mediaGrid.width * 0.315));

  const { data: profile } = useMyProfile();
  const updatePost = useUpdatePost();
  // AI Haber Editörü simgesi yalnızca yetkili hesaplara görünür.
  const { data: aiEditorAccess } = useAiEditorAccess();
  const aiIconVisible = !editingId && aiEditorAccess?.composer_icon === true;
  /** AI editöründen gelen taslağın makale kimliği; yayınlanınca işaretlenir. */
  const aiArticleIdRef = useRef<string | null>(null);

  /**
   * Paylaşım ekranından çıkış niyeti.
   *
   * `router.replace`/`router.back` doğrudan çağrılmıyor: ekranda kaydedilmemiş
   * içerik varken `usePreventRemove` bu navigasyonu engelliyor. Önce çıkış
   * niyeti state'e yazılır, engel kalktıktan sonra effect gerçek navigasyonu
   * yapar. Paylaşım başarılı olduğunda da aynı yol kullanılır, aksi halde
   * "Paylaş" sonrası ekran açık kalırdı.
   */
  const [exit, setExit] = useState<{ replace: string } | { back: true } | null>(null);
  // Onaydan sonra engellenen geri hareketini güvenli biçimde tamamlar.
  const { approved: approvedExit, dispatchAfterApproval } = useDeferredExit();

  const [body, setBody] = useState(existing?.body ?? '');
  // Basılı tut: pano metni varsa yapıştır, metin varsa tümünü kopyala.
  const textActions = useComposerTextActions({ body, setBody, maxLength: MAX_BODY });
  const [visibilityInput, setVisibility] = useState<PostVisibility>(
    existing?.visibility ?? 'public',
  );
  // Gönderi sahibi paylaşım anında yorumları kapatabilir; düzenleme
  // ekranında mevcut kilit durumuyla başlar.
  const [commentsLocked, setCommentsLocked] = useState(existing?.comments_locked ?? false);
  const [locationInput, setLocation] = useState<ComposerLocation | null>(null);
  // Kısıtlanmış (18 yaş altı) hesapta görünürlük ve konum sunucuda zorunlu
  // olarak kapatılır; arayüz de aynı kuralı önceden uygular.
  const { data: safetyState } = useSafetyState();
  const restricted = safetyState?.is_child_protected ?? false;
  // Topluluk Masası gönderisi: görünürlük daima herkese açık, konum etiketi yok.
  const isCommunity = existing?.surface === 'community';
  // `module.tags` kapalıyken konu seçici gösterilmez.
  const tagsOn = useFeature('module.tags');
  const [assets, setAssets] = useState<DraftAsset[]>(initialAssets);
  /**
   * Video seçilir seçilmez arka planda hazırlanır. Böylece "Paylaş"a
   * basıldığında bekleme süresi yalnızca yükleme olur.
   */
  const [preparedVideos, setPreparedVideos] = useState<
    Record<string, { ratio: number; size: number | null }>
  >({});
  const [locationOpen, setLocationOpen] = useState(false);
  // Düzenleme modunda sunucudaki konularla açılır; yeni gönderide boş.
  const [topics, setTopics] = useState<string[]>(
    () => (existing?.topics ?? []).map((topic) => topic.id),
  );
  /** Büyük ekranda önizlenen medya indeksi; `null` iken kapalı. */
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  /** Kırpma ekranında bekleyen video; `null` iken kapalı. */
  const [trimAsset, setTrimAsset] = useState<PickedAsset | null>(null);
  // Sesli gönderi sayfaya gitmez; kayıt/önizleme/paylaşım sheet'te yerinde olur.
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [draftHydrated, setDraftHydrated] = useState(
    editingId !== null || initialAssets.length > 0,
  );
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const draftKey = profile?.id ? `${DRAFT_KEY}:${profile.id}` : null;

  // Kısıtlanmış hesapta herkese açık görünürlük, şehir ve mekân etiketi
  // kullanılamaz. Sunucu da bu değerleri zorla kapatır. Kısıt, state'e yazmak
  // yerine değerler türetilerek uygulanır; böylece taslak geri yüklemesi ya da
  // güvenlik durumunun sonradan gelmesi kısıtı atlatamaz.
  const visibility: PostVisibility = restricted ? 'followers' : visibilityInput;
  const location = restricted ? null : locationInput;
  // Şehir metni artık konum seçicisinden türetilir: şehir bölge etiketi
  // hem gönderi başlığını hem de haritadaki yaklaşık işareti besler.
  const city =
    location?.type === 'geo' && location.kind === 'city' ? location.name : null;
  const placeTag = location?.type === 'place' ? location.place : null;
  const locationTag = useMemo(
    () => (location?.type === 'geo' ? { kind: location.kind, id: location.id } : null),
    [location],
  );
  const mapPin = useMemo(
    () =>
      location?.type === 'pin'
        ? { lat: location.lat, lng: location.lng, label: location.label }
        : null,
    [location],
  );

  // Yeni gönderi taslağını kullanıcıya özel olarak cihazda saklar.
  useEffect(() => {
    if (editingId || initialAssets.length > 0 || !draftKey) {
      return;
    }
    let active = true;
    void AsyncStorage.getItem(draftKey)
      .then((raw) => {
        if (!active) {
          return;
        }
        const saved = readSavedDraft(raw);
        if (!saved) {
          return;
        }
        setBody(saved.body);
        setVisibility(saved.visibility);
        if (saved.location) {
          setLocation(saved.location);
        }
        setAssets(saved.assets);
        setDraftSavedAt(saved.savedAt || Date.now());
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
  }, [draftKey, editingId, initialAssets.length]);

  // AI Haber Editörü'nden gelen taslak: yerel taslak yüklendikten sonra
  // bir kez uygulanır; metin ve makale bağı burada yakalanır. Zamanlayıcı
  // içinde çalışır çünkü taslak geri yüklemesi de state günceller.
  useEffect(() => {
    if (editingId || !draftHydrated) {
      return;
    }
    const timer = setTimeout(() => {
      const prefill = consumeComposerPrefill();
      if (!prefill?.text) {
        return;
      }
      setBody(prefill.text.slice(0, MAX_BODY));
      aiArticleIdRef.current = prefill.articleId;
    }, 0);
    return () => clearTimeout(timer);
  }, [draftHydrated, editingId]);

  const persistDraft = useCallback(async () => {
    if (!draftKey) {
      return null;
    }
    const trimmed = body.trim();
    if (!trimmed && !city && assets.length === 0) {
      await AsyncStorage.removeItem(draftKey);
      return null;
    }
    const payload: SavedPostDraft = {
      version: 1,
      body: trimmed,
      visibility,
      city,
      location,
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
      savedAt: Date.now(),
    };
    await AsyncStorage.setItem(draftKey, JSON.stringify(payload));
    return payload.savedAt;
  }, [assets, body, city, draftKey, location, visibility]);

  useEffect(() => {
    if (editingId || !draftHydrated || !draftKey) {
      return;
    }
    const timer = setTimeout(() => {
      void persistDraft()
        .then((savedAt) => {
          setDraftSavedAt(savedAt);
        })
        .catch(() => undefined);
    }, 500);
    return () => clearTimeout(timer);
  }, [draftHydrated, draftKey, editingId, persistDraft]);

  const existingMedia = useMemo(
    () =>
      (existing?.media ?? [])
        .map((item) => ({
          id: item.id,
          uri: publicMediaUrl('posts', item.storage_path) ?? '',
          posterUri: publicMediaUrl('posts', item.thumbnail_path),
          mediaType: item.media_type,
          durationMs: item.duration_ms,
        }))
        .filter((item) => item.uri),
    [existing?.media],
  );

  const addPicked = useCallback((picked: PickedAsset[]) => {
    setAssets((current) => [
      ...current,
      ...picked.map((asset) => ({
        key: `${asset.uri}-${Math.random().toString(36).slice(2, 7)}`,
        uri: asset.uri,
        mediaType: asset.mediaType,
        mimeType: asset.mimeType,
        fileName: asset.fileName,
        durationMs: asset.durationMs,
        width: asset.width,
        height: asset.height,
        fileSize: asset.fileSize,
      })),
    ]);
  }, []);

  // Seçilen videoların kapak karesini hemen üretir; paylaşım ekranı videoyu
  // indirmeden gerçek bir önizleme gösterir.
  useEffect(() => {
    if (editingId) {
      return;
    }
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
  }, [assets, editingId]);

  // Video sıkıştırmasını seçim anında başlatır. Sonuç video-service içinde
  // URI bazında önbelleklendiği için "Paylaş" aynı işi ikinci kez yapmaz.
  const videoSignature = useMemo(
    () =>
      assets
        .filter((asset) => asset.mediaType === 'video')
        .map((asset) => asset.uri)
        .join('|'),
    [assets],
  );

  useEffect(() => {
    if (editingId || !videoSignature) {
      return;
    }
    let active = true;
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
        {
          onProgress: (ratio) => {
            if (!active) {
              return;
            }
            setPreparedVideos((current) => {
              const existing = current[asset.key];
              const next = Math.max(existing?.ratio ?? 0, ratio);
              if (existing && existing.ratio === next) {
                return current;
              }
              return { ...current, [asset.key]: { ratio: next, size: existing?.size ?? null } };
            });
          },
        },
      )
        .then((prepared) => {
          if (!active) {
            return;
          }
          setPreparedVideos((current) => ({
            ...current,
            [asset.key]: { ratio: 1, size: prepared.size },
          }));
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
    // `assets` her kapak güncellemesinde değişir; sıkıştırmayı yalnızca video
    // listesi değiştiğinde tetiklemek için imza kullanılır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId, videoSignature]);

  const addFromLibrary = useCallback(
    async (kind: 'image' | 'video' | 'all') => {
      const picked = await pickMedia({
        source: 'library',
        kind,
        multiple: kind !== 'video',
        limit: MAX_MEDIA - assets.length,
      });
      if (!picked) {
        return;
      }
      // Video önce kırpma ekranına düşer; "Olduğu gibi" seçilirse dosya
      // olduğu gibi eklenir. Kırpma ffmpeg ile gerçekten uygulanır —
      // iOS'un allowsEditing'i Android'de çalışmadığı için her iki
      // platformda da aynı deneyim sunulur. Web'de ffmpeg yoktur; video
      // doğrudan eklenir.
      if (kind === 'video' && picked[0]?.mediaType === 'video' && Platform.OS !== 'web') {
        setTrimAsset(picked[0]);
        return;
      }
      addPicked(picked);
    },
    [addPicked, assets.length],
  );

  const takePhoto = useCallback(async () => {
    const picked = await pickMedia({ source: 'camera', kind: 'image' });
    if (picked?.length) {
      addPicked(picked);
    }
  }, [addPicked]);

  const removeAsset = (key: string) => {
    // Kaldırılan video arka planda sıkıştırılmaya devam etmesin.
    const target = assets.find((asset) => asset.key === key);
    if (target?.mediaType === 'video') {
      cancelVideoPreparation(target.uri);
    }
    setAssets((current) => current.filter((asset) => asset.key !== key));
  };

  const moveAsset = useCallback((key: string, direction: -1 | 1) => {
    setAssets((current) => {
      const index = current.findIndex((asset) => asset.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) {
        return current;
      }
      const next = [...current];
      const [moved] = next.splice(index, 1);
      if (!moved) {
        return current;
      }
      next.splice(target, 0, moved);
      return next;
    });
  }, []);

  const submit = useCallback(async () => {
    const trimmed = body.trim();
    if (editingId) {
      if (!trimmed && existingMedia.length === 0) {
        Alert.alert('Gönderi boş', 'Bir metin yaz veya medya ekle.');
        return;
      }
      updatePost.mutate(
        { postId: editingId, body: trimmed || null, visibility, topics, commentsLocked },
        {
          onSuccess: () => {
            haptics.success();
            setExit({ back: true });
          },
          onError: (error) => Alert.alert('Güncellenemedi', toMessage(error)),
        },
      );
      return;
    }

    if (!trimmed && assets.length === 0) {
      Alert.alert('Gönderi boş', 'Bir metin yaz veya medya ekle.');
      return;
    }
    if (!profile?.id) {
      Alert.alert('Oturum gerekli', 'Gönderi paylaşmak için giriş yapmalısın.');
      return;
    }

    // Paylaşım merkezi kuyruğuna bırakılır: yükleme ve yayınlama arka planda
    // sürer; ilerleme, iptal ve düzenleme "Paylaşımlarım" ekranından izlenir.
    enqueueShare({
      ownerId: profile.id,
      ownerUsername: profile.username,
      payload: {
        kind: 'post',
        body: trimmed,
        visibility,
        city,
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
        placeTag,
        locationTag,
        mapPin,
        topics: topics.length > 0 ? topics : null,
        commentsLocked,
        aiArticleId: aiArticleIdRef.current,
      },
      title: trimmed.split('\n')[0]?.slice(0, 80) ?? '',
      thumbnailUri: assets[0]?.thumbnailUri ?? assets[0]?.uri ?? null,
    });
    useShareCenter
      .getState()
      .showNotice('Paylaşımın kuyruğa alındı — uygulamada gezmeye devam edebilirsin.', 'info');
    haptics.success();
    // İçerik artık iş kaydında; yerel taslak yeniden açılışta eski hâliyle
    // dönmesin diye temizlenir.
    if (draftKey) {
      void AsyncStorage.removeItem(draftKey).catch(() => undefined);
    }
    setDraftSavedAt(null);
    setAssets([]);
    setBody('');
    setTopics([]);
    aiArticleIdRef.current = null;
    setExit({ back: true });
  }, [
    assets,
    body,
    city,
    commentsLocked,
    draftKey,
    editingId,
    existingMedia,
    locationTag,
    mapPin,
    placeTag,
    profile,
    topics,
    updatePost,
    visibility,
  ]);

  const busy = updatePost.isPending;
  const canInteract = !busy;

  /** Kaydedilmemiş bir şey var mı? Çıkışta onay istemek için kullanılır. */
  const hasChanges = editingId
    ? body !== (existing?.body ?? '') ||
      visibility !== (existing?.visibility ?? 'public') ||
      topics.join(',') !== (existing?.topics ?? []).map((topic) => topic.id).join(',')
    : body.trim().length > 0 ||
      assets.length > 0 ||
      location !== null ||
      topics.length > 0;

  useEffect(() => {
    if (!exit) {
      return;
    }
    if ('back' in exit) {
      // Doğrudan bağlantıyla gelindiğinde geri gidilecek ekran olmayabilir.
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/feed' as never);
      }
      return;
    }
    router.replace(exit.replace as never);
  }, [exit, router]);

  const saveDraftAndClose = useCallback(async () => {
    if (!draftKey) {
      Alert.alert('Taslak kaydedilemedi', 'Hesap bilgilerin yükleniyor, birazdan yeniden dene.');
      return;
    }
    try {
      const savedAt = await persistDraft();
      if (savedAt) {
        haptics.success();
      }
      setExit({ back: true });
    } catch {
      Alert.alert('Taslak kaydedilemedi', 'Bağlantını kontrol edip yeniden dene.');
    }
  }, [draftKey, persistDraft]);

  /**
   * Arka planda başlamış video hazırlığını durdurur.
   *
   * Video seçildiği anda sıkıştırma başlıyor. Kullanıcı paylaşımdan
   * vazgeçtiğinde bu iş kendiliğinden bitene kadar çalışmaya devam ediyordu:
   * cihaz ısınıyor, pil tükeniyor ve native encoder açık kalıyordu.
   */
  const cancelVideoWork = useCallback(() => {
    for (const asset of assets) {
      if (asset.mediaType === 'video') {
        cancelVideoPreparation(asset.uri);
      }
    }
  }, [assets]);

  /**
   * "İptal" akışı. Hem üst köşedeki düğme hem donanım/yüzey geri hareketi
   * buradan geçer; böylece hiçbir çıkış yolu içeriği sessizce silmez.
   */
  const requestCancel = useCallback(
    (proceed: () => void) => {
      if (busy) {
        Alert.alert('Kaydediliyor', 'İşlem bitene kadar kısa bir süre bekle.', [
          { text: 'Tamam' },
        ]);
        return;
      }
      if (!hasChanges) {
        cancelVideoWork();
        proceed();
        return;
      }
      if (editingId) {
        Alert.alert('Vazgeçilsin mi?', 'Yaptığın değişiklikler kaydedilmeyecek.', [
          { text: 'Düzenlemeye dön', style: 'cancel' },
          {
            text: 'Vazgeç',
            style: 'destructive',
            onPress: () => {
              cancelVideoWork();
              proceed();
            },
          },
        ]);
        return;
      }
      Alert.alert(
        'Paylaşımdan vazgeçilsin mi?',
        'Yazdıkların ve seçtiğin medya kaldırılacak. Devam etmek istersen taslak olarak saklayabilirsin.',
        [
          { text: 'Paylaşıma dön', style: 'cancel' },
          {
            text: 'Taslak olarak sakla',
            onPress: () => {
              void (async () => {
                try {
                  await persistDraft();
                  haptics.success();
                  cancelVideoWork();
                  proceed();
                } catch {
                  Alert.alert('Taslak kaydedilemedi', 'Bağlantını kontrol edip yeniden dene.');
                }
              })();
            },
          },
          {
            text: 'Sil ve çık',
            style: 'destructive',
            onPress: () => {
              cancelVideoWork();
              if (draftKey) {
                void AsyncStorage.removeItem(draftKey).catch(() => undefined);
              }
              proceed();
            },
          },
        ],
      );
    },
    [busy, cancelVideoWork, draftKey, editingId, hasChanges, persistDraft],
  );

  // Donanım geri tuşu, üst kenardan geri kaydırma ve başlıktaki geri oku
  // aynı onay akışına bağlanır.
  usePreventRemove(!exit && !approvedExit && (hasChanges || busy), ({ data }) => {
    requestCancel(() => dispatchAfterApproval(data.action));
  });

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} scroll keyboardAware>
      <ScreenHeader
        title={editingId ? 'Gönderiyi düzenle' : 'Yeni gönderi'}
        subtitle={editingId ? 'Metni ve görünürlüğü güncelle' : 'Topluluğunla bir şey paylaş'}
        left={voiceOpen ? <View /> :
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paylaşımdan vazgeç"
            disabled={busy}
            onPress={() => requestCancel(() => setExit({ back: true }))}
            style={({ pressed }) => [styles.cancel, { opacity: busy ? 0.4 : pressed ? 0.6 : 1 }]}
          >
            <AppText variant="label" color="textSecondary">
              İptal
            </AppText>
          </Pressable>
        }
        right={voiceOpen ? <View /> :
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={editingId ? 'Gönderiyi kaydet' : 'Gönderiyi paylaş'}
            disabled={busy}
            onPress={() => void submit()}
            style={({ pressed }) => [
              styles.publish,
              {
                backgroundColor: theme.colors.primary,
                opacity: busy ? 0.5 : pressed ? 0.8 : 1,
              },
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color={theme.colors.onPrimary} />
            ) : (
              <AppText variant="label" color="onPrimary">
                {editingId ? 'Kaydet' : 'Paylaş'}
              </AppText>
            )}
          </Pressable>
        }
      />

      <View style={styles.authorRow}>
        <Avatar
          uri={profile ? mediaPublicUrl('avatar', profile.avatar_path) : null}
          name={profile ? `${profile.first_name} ${profile.last_name}` : 'Trabzone'}
          size={44}
        />
        <View style={styles.authorMeta}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {profile ? `${profile.first_name} ${profile.last_name}` : 'Sen'}
          </AppText>
          <AppText variant="caption" color="textTertiary">
            @{profile?.username ?? 'trabzone'}
          </AppText>
        </View>
        {!editingId ? (
          <View
            style={[styles.draftStatus, { backgroundColor: theme.colors.surfaceMuted }]}
            accessibilityLabel={draftSavedAt ? 'Taslak kaydedildi' : 'Taslak otomatik kaydedilir'}
          >
            <Ionicons
              name={draftSavedAt ? 'cloud-done-outline' : 'cloud-upload-outline'}
              size={14}
              color={theme.colors.textTertiary}
            />
            <AppText variant="caption" color="textTertiary">
              {draftSavedAt ? 'Taslak kaydedildi' : 'Taslak'}
            </AppText>
          </View>
        ) : null}
      </View>

      {voiceOpen ? <VoicePostSheet visibility={visibility} onClose={() => setVoiceOpen(false)} /> : <>
      {(() => {
        const input = (
          <TextInput
            value={body}
            onChangeText={(value) => setBody(value.slice(0, MAX_BODY))}
            placeholder="Ne düşünüyorsun?"
            placeholderTextColor={theme.colors.textTertiary}
            multiline
            editable={canInteract}
            // Native'de basılı tut sistemin kendi menüsünü açar; web'de
            // özel Pressable menüsü devrede kalır.
            contextMenuHidden={Platform.OS === 'web'}
            accessibilityLabel="Gönderi metni"
            selection={textActions.selection}
            onSelectionChange={textActions.onSelectionChange}
            style={[styles.bodyInput, { color: theme.colors.text }]}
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
      <View style={styles.counterRow}>
        {aiIconVisible ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="AI Haber Editörü"
            onPress={() => {
              haptics.tap();
              router.push('/ai-editor' as never);
            }}
            style={({ pressed }) => [
              styles.aiIconButton,
              {
                backgroundColor: theme.colors.primarySoft,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons name="sparkles" size={14} color={theme.colors.primaryDeep} />
          </Pressable>
        ) : null}
        <AppText variant="caption" color="textTertiary" align="right" style={styles.flex1}>
          {body.length}/{MAX_BODY}
        </AppText>
      </View>

      {editingId ? (
        existingMedia.length > 0 ? (
          <View style={styles.mediaGrid} onLayout={mediaGrid.onLayout}>
            {existingMedia.map((item) => (
              <View
                key={item.id}
                style={[styles.mediaCell, { height: mediaCellSize, borderRadius: theme.radius.md }]}
              >
                {item.mediaType === 'video' ? (
                  <VideoThumbnail
                    posterUri={item.posterUri}
                    durationMs={item.durationMs}
                    style={StyleSheet.absoluteFill}
                  />
                ) : (
                  <Image
                    source={{ uri: item.uri }}
                    style={StyleSheet.absoluteFill}
                    contentFit="cover"
                  />
                )}
              </View>
            ))}
            <AppText variant="caption" color="textTertiary">
              Düzenleme sırasında medya değiştirilemez; yeni medya için gönderiyi silip yeniden
              paylaşabilirsin.
            </AppText>
          </View>
        ) : null
      ) : (
        <>
          {assets.length > 0 ? (
            <View style={styles.mediaGrid} onLayout={mediaGrid.onLayout}>
              {assets.map((asset, index) => (
                <View
                  key={asset.key}
                  style={[
                    styles.mediaCell,
                    { height: mediaCellSize, borderRadius: theme.radius.md },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Medyayı büyük ekranda önizle"
                    onPress={() => setPreviewIndex(index)}
                    style={StyleSheet.absoluteFill}
                  >
                    {asset.mediaType === 'video' ? (
                      <VideoThumbnail
                        posterUri={asset.thumbnailUri}
                        durationMs={asset.durationMs}
                        style={StyleSheet.absoluteFill}
                      />
                    ) : (
                      <Image
                        source={{ uri: asset.uri }}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                      />
                    )}
                  </Pressable>
                  {asset.mediaType === 'video' ? (
                    <VideoPrepBadge
                      ratio={preparedVideos[asset.key]?.ratio ?? 0}
                      size={preparedVideos[asset.key]?.size ?? null}
                    />
                  ) : null}
                  {index === 0 ? (
                    <View style={styles.coverBadge}>
                      <AppText variant="caption" color="onPrimary">
                        Kapak
                      </AppText>
                    </View>
                  ) : null}
                  {assets.length > 1 ? (
                    <View style={styles.reorderRow}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Medyayı öne al"
                        disabled={index === 0}
                        onPress={() => moveAsset(asset.key, -1)}
                        style={[styles.reorderButton, index === 0 ? styles.reorderDisabled : null]}
                      >
                        <Ionicons name="chevron-back" size={13} color="#FFFFFF" />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Medyayı arkaya al"
                        disabled={index === assets.length - 1}
                        onPress={() => moveAsset(asset.key, 1)}
                        style={[
                          styles.reorderButton,
                          index === assets.length - 1 ? styles.reorderDisabled : null,
                        ]}
                      >
                        <Ionicons name="chevron-forward" size={13} color="#FFFFFF" />
                      </Pressable>
                    </View>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Medyayı kaldır"
                    onPress={() => removeAsset(asset.key)}
                    style={styles.removeMedia}
                  >
                    <Ionicons name="close" size={13} color="#FFFFFF" />
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}

          {assets.length < MAX_MEDIA ? (
            <View style={styles.pickRow}>
              <PickerAction
                icon="images-outline"
                label="Galeri"
                onPress={() => void addFromLibrary('all')}
              />
              <PickerAction icon="camera-outline" label="Kamera" onPress={() => void takePhoto()} />
              <PickerAction
                icon="videocam-outline"
                label="Video"
                onPress={() => void addFromLibrary('video')}
              />
              <PickerAction
                icon="mic-outline"
                label="Sesli"
                onPress={() => {
                  haptics.tap();
                  setVoiceOpen(true);
                }}
              />
            </View>
          ) : (
            <AppText variant="caption" color="textTertiary">
              En fazla {MAX_MEDIA} medya ekleyebilirsin.
            </AppText>
          )}

          {assets.some((asset) => asset.mediaType === 'video') ? (
            <View style={[styles.videoHint, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons name="sparkles-outline" size={14} color={theme.colors.primaryDeep} />
              <AppText variant="caption" color="primaryDeep" style={styles.videoHintText}>
                Süre sınırı yok. Hangi boyutta olursa olsun video paylaşılmadan önce otomatik
                sıkıştırılır; seçtiğin anda arka planda başlar.
              </AppText>
            </View>
          ) : null}
        </>
      )}

      {!isCommunity ? (
        <View style={styles.optionGroup}>
        <AppText variant="label" color="textSecondary">
          Görünürlük
        </AppText>
        {restricted ? (
          <View style={[styles.restrictedNote, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name="shield-checkmark" size={15} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="primaryDeep" style={styles.optionLabel}>
              Çocuk Hesabı: Gönderilerin yalnızca bağlantıların tarafından görülebilir. Herkese açık
              paylaşım ve konum etiketi bu hesapta kapalıdır.
            </AppText>
          </View>
        ) : null}
        <View style={styles.segmentRow}>
          {(restricted
            ? [{ key: 'followers', label: 'Bağlantılar', icon: 'people-outline' }]
            : [
                { key: 'public', label: 'Herkes', icon: 'globe-outline' },
                { key: 'followers', label: 'Bağlantılar', icon: 'people-outline' },
              ]
          ).map((option) => {
            const active = visibility === option.key;
            return (
              <Pressable
                key={option.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active, disabled: restricted }}
                accessibilityLabel={option.label}
                disabled={restricted}
                onPress={() => setVisibility(option.key as PostVisibility)}
                style={({ pressed }) => [
                  styles.segment,
                  {
                    backgroundColor: active ? theme.colors.primarySoft : theme.colors.surface,
                    borderColor: active ? theme.colors.primary : theme.colors.border,
                    opacity: pressed || restricted ? 0.75 : 1,
                  },
                ]}
              >
                <Ionicons
                  name={option.icon as React.ComponentProps<typeof Ionicons>['name']}
                  size={15}
                  color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
                />
                <AppText variant="label" color={active ? 'primaryDeep' : 'textSecondary'}>
                  {option.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        </View>
      ) : null}

      {!isCommunity ? (
        <View style={[styles.switchRow, { borderColor: theme.colors.border }]}>
          <View style={styles.switchText}>
            <AppText variant="bodyStrong">Yorumları kapat</AppText>
            <AppText variant="caption" color="textSecondary">
              Gönderi sahibi dışında kimse yorum yazamasın
            </AppText>
          </View>
          <Switch
            value={commentsLocked}
            onValueChange={(value) => {
              haptics.selection();
              setCommentsLocked(value);
            }}
            trackColor={{ true: theme.colors.primary }}
          />
        </View>
      ) : null}

      {!editingId && !restricted && !isCommunity ? (
        <ComposerLocationRow
          value={location}
          onPress={() => setLocationOpen(true)}
          onClear={() => setLocation(null)}
        />
      ) : null}

      {!restricted && tagsOn ? <TopicPicker selected={topics} onChange={setTopics} /> : null}

      {!editingId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Taslak olarak kaydet ve çık"
          disabled={busy}
          onPress={() => void saveDraftAndClose()}
          style={({ pressed }) => [styles.draftButton, { opacity: busy ? 0.5 : pressed ? 0.7 : 1 }]}
        >
          <Ionicons name="bookmark-outline" size={17} color={theme.colors.textSecondary} />
          <AppText variant="label" color="textSecondary">
            Taslak olarak kaydet
          </AppText>
        </Pressable>
      ) : null}

      {!editingId ? (
        <Button
          label="Gönderiyi paylaş"
          onPress={() => void submit()}
          loading={busy}
          size="lg"
          style={styles.submit}
        />
      ) : (
        <Button
          label="Değişiklikleri kaydet"
          onPress={() => void submit()}
          loading={busy}
          size="lg"
          style={styles.submit}
        />
      )}

      <ComposerLocationSheet
        visible={locationOpen}
        onClose={() => setLocationOpen(false)}
        onSelect={setLocation}
      />

      <MediaViewer
        visible={previewIndex != null}
        media={assets.map((asset) => ({
          id: asset.key,
          uri: asset.uri,
          media_type: asset.mediaType,
          thumbnailUri: asset.thumbnailUri ?? null,
          width: asset.width ?? null,
          height: asset.height ?? null,
        }))}
        startIndex={previewIndex ?? 0}
        onClose={() => setPreviewIndex(null)}
      />

      <Modal
        visible={trimAsset !== null}
        animationType="fade"
        onRequestClose={() => setTrimAsset(null)}
      >
        {trimAsset ? (
          <VideoTrimEditor
            asset={trimAsset}
            onDone={(asset) => {
              const index = assets.length;
              setTrimAsset(null);
              addPicked([asset]);
              // Kırpma sonucu büyük ekranda önizlenir.
              setPreviewIndex(index);
            }}
            onCancel={() => setTrimAsset(null)}
          />
        ) : null}
      </Modal>

      </>}
    </Screen>
  );
}

function PickerAction({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pickerAction,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <Ionicons name={icon} size={19} color={theme.colors.primaryDeep} />
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
    </Pressable>
  );
}

function VideoPrepBadge({ ratio, size }: { ratio: number; size: number | null }) {
  const sizeLabel = formatVideoSize(size);
  return (
    <View style={styles.prepBadge}>
      <AppText variant="caption" color="onPrimary" style={styles.prepBadgeText}>
        {ratio >= 1
          ? `Hazır${sizeLabel ? ` · ${sizeLabel}` : ''}`
          : `Hazırlanıyor %${Math.round(ratio * 100)}`}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  counterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 4,
  },
  aiIconButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  flex1: { flex: 1 },
  cancel: {
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    paddingRight: 4,
  },
  publish: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
    minWidth: 74,
    alignItems: 'center',
    justifyContent: 'center',
  },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  authorMeta: { flex: 1, gap: 2 },
  draftStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
  },
  bodyInput: {
    fontSize: 17,
    lineHeight: 25,
    minHeight: 108,
    marginTop: 8,
    textAlignVertical: 'top',
    includeFontPadding: false,
  },
  mediaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 },
  mediaCell: { width: '31.5%', overflow: 'hidden', backgroundColor: '#00000010' },
  videoPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  removeMedia: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(9,14,28,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverBadge: {
    position: 'absolute',
    top: 5,
    left: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(9,14,28,0.65)',
  },
  prepBadge: {
    position: 'absolute',
    bottom: 5,
    left: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(9,14,28,0.65)',
    maxWidth: '90%',
  },
  prepBadgeText: { fontSize: 9.5, lineHeight: 13 },
  reorderRow: {
    position: 'absolute',
    left: 5,
    right: 5,
    bottom: 5,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  reorderButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(9,14,28,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reorderDisabled: { opacity: 0.3 },
  pickRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  videoHint: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    padding: 10,
    borderRadius: 12,
    marginTop: 10,
  },
  videoHintText: { flex: 1, lineHeight: 17 },
  pickerAction: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  optionGroup: { gap: 8, marginTop: 22 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    padding: 13,
    borderRadius: 12,
    marginTop: 12,
  },
  switchText: { flex: 1, gap: 1 },
  segmentRow: { flexDirection: 'row', gap: 8 },
  restrictedNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: 12,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  optionLabel: { flex: 1 },
  progress: {
    gap: 8,
    padding: 12,
    borderRadius: 14,
    marginTop: 14,
  },
  progressHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  progressCancel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: 'auto',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 26,
  },
  progressLabel: { flex: 1 },
  progressTrack: { height: 4, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2 },
  draftButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 12,
    marginTop: 18,
  },
  submit: { marginTop: 22 },
});
