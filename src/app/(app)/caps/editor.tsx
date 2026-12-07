import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import type Svg from 'react-native-svg';

import { AppText, IconButton, Screen } from '@/components/ui';
import { CapsSvg, type CapsTextStyle } from '@/features/caps/components/CapsSvg';
import {
  CAPS_CAPTION_MAX,
  CAPS_DEFAULT_ZONES,
  CAPS_EXPORT_SIZE,
  CAPS_TEXT_MAX,
  CAPS_TEXT_PRESETS,
} from '@/features/caps/constants';
import type { CapsTemplate } from '@/features/caps/types';
import {
  useCapsCategories,
  useCapsTemplate,
} from '@/features/caps/hooks/use-caps';
import {
  exportCapsJpegFile,
  saveCapsFile,
  shareCapsFile,
  uploadCapsPng,
} from '@/features/caps/services/caps-export';
import { capsVideoOutputSize, renderCapsVideo } from '@/features/caps/services/caps-video';
import { publishCaps } from '@/features/caps/services/caps-service';
import { publicMediaUrl, uploadMedia } from '@/features/media/media-service';
import { useSession } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

type PublishPhase =
  | 'idle'
  | 'preparing'
  | 'uploading'
  | 'publishing'
  | 'error';

type Draft = {
  top: string;
  bottom: string;
  caption: string;
  category: string | null;
  preset: string;
  scale: number;
  align: CapsTextStyle['align'];
  bold: boolean;
};

/** Şablon bazlı taslak: geri dönüp tekrar girince düzenleme korunur. */
const drafts = new Map<string, Draft>();

const EMOJIS = ['😂', '🔥', '💯', '😎', '🤣', '😅', '🥲', '💙', '🖤', '⚽', '🌊', '🐟'];

function VideoPreview({
  spec,
  previewWidth,
}: {
  spec: { uri: string; startMs: number; durationMs: number; out: { width: number; height: number } };
  previewWidth: number;
}) {
  const player = useVideoPlayer(spec.uri, (instance) => {
    instance.loop = true;
    instance.muted = true;
    instance.play();
  });
  // Seçilen pencereyi göster: başlangıca sar.
  return (
    <VideoView
      player={player}
      style={{
        width: previewWidth,
        height: Math.round(previewWidth / (spec.out.width / spec.out.height)),
      }}
      contentFit="cover"
      surfaceType="textureView"
    />
  );
}

export default function CapsEditorScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { width } = useWindowDimensions();
  const session = useSession();
  const userId = session?.user?.id ?? '';
  const params = useLocalSearchParams<{
    template?: string;
    src?: string;
    w?: string;
    h?: string;
    video?: string;
    vs?: string;
    vd?: string;
    cx?: string;
    cy?: string;
    cw?: string;
    ch?: string;
    poster?: string;
  }>();
  const templateId = typeof params.template === 'string' ? params.template : '';
  // Kullanıcı yüklemesi: `src` yerel dosya (galeri görseli veya video karesi).
  const customSrc = typeof params.src === 'string' && params.src ? params.src : null;
  // Video caps: `video` kaynak uri'si + pencere + kırpma parametreleri.
  const videoUri = typeof params.video === 'string' && params.video ? params.video : null;
  const isVideo = Boolean(videoUri);
  const isCustom = Boolean(customSrc) || isVideo;
  const srcW = Number(params.w) || 0;
  const srcH = Number(params.h) || 0;
  const posterUri = typeof params.poster === 'string' && params.poster ? params.poster : null;
  const videoSpec = useMemo(() => {
    if (!videoUri) {
      return null;
    }
    const crop = {
      x: Number(params.cx) || 0,
      y: Number(params.cy) || 0,
      width: Number(params.cw) || srcW,
      height: Number(params.ch) || srcH,
    };
    return {
      uri: videoUri,
      startMs: Number(params.vs) || 0,
      durationMs: Number(params.vd) || 3000,
      crop,
      out: capsVideoOutputSize(crop.width || srcW, crop.height || srcH),
    };
  }, [videoUri, params.cx, params.cy, params.cw, params.ch, params.vs, params.vd, srcW, srcH]);
  const ratio =
    isVideo && videoSpec
      ? videoSpec.out.width / videoSpec.out.height
      : isCustom && srcW > 0 && srcH > 0
        ? srcW / srcH
        : 1;
  const draftKey = isCustom
    ? `custom:${(videoUri ?? customSrc ?? '').slice(-32)}`
    : templateId;

  const templateQuery = useCapsTemplate(templateId, !isCustom);
  const categories = useCapsCategories();
  // Özel modda şablon yok; varsayılan alan/stille sanal şablon üretilir.
  const template = useMemo<CapsTemplate | null>(() => {
    if (isCustom) {
      return {
        id: 'custom',
        title: isVideo ? 'Kendi videon' : 'Kendi görselin',
        category_key: 'gunluk',
        image_path: '',
        width: null,
        height: null,
        zones: CAPS_DEFAULT_ZONES,
        style: {},
        is_active: true,
        is_featured: false,
        usage_count: 0,
        created_at: '',
      };
    }
    return templateQuery.data ?? null;
  }, [isCustom, isVideo, templateQuery.data]);
  const imageUrl = isVideo
    ? posterUri ?? ''
    : isCustom
      ? customSrc
      : template
        ? publicMediaUrl('caps', template.image_path)
        : undefined;

  const [draft, setDraft] = useState<Draft>(
    () =>
      drafts.get(draftKey) ?? {
        top: '',
        bottom: '',
        caption: '',
        category: null,
        preset: 'classic',
        scale: 1,
        align: 'center',
        bold: true,
      },
  );
  const [focus, setFocus] = useState<'top' | 'bottom'>('top');
  const [phase, setPhase] = useState<PublishPhase>('idle');
  const [error, setError] = useState<string | null>(null);
  // Dışa aktarma geri bildirimi — yayınlama akışından bağımsız küçük not.
  const [note, setNote] = useState<string | null>(null);
  const exportBusy = useRef(false);
  const topInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const bottomInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const svgRef = useRef<Svg | null>(null);
  // Idempotency anahtarı ilk yayın denemesinde üretilir (render'da saf olmayan
  // çağrı yok); tekrar denemeler aynı anahtarla tekilleşir.
  const idemKey = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Taslağı her değişimde sakla.
  const patch = (next: Partial<Draft>) => {
    setDraft((prev) => {
      const merged = { ...prev, ...next };
      drafts.set(draftKey, merged);
      return merged;
    });
  };

  const preset = CAPS_TEXT_PRESETS.find((item) => item.key === draft.preset) ??
    CAPS_TEXT_PRESETS[0];

  const textStyle: Partial<CapsTextStyle> = {
    fill: preset.fill,
    stroke: preset.stroke,
    bold: draft.bold,
    align: draft.align,
    scale: draft.scale,
    uppercase: true,
  };

  const previewWidth = Math.min(width - 32, 420);
  const busy = phase !== 'idle' && phase !== 'error';
  // Metin ve başlık isteğe bağlı — boş bırakılan caps de yayınlanabilir.
  const canPublish =
    Boolean(template) && (isVideo ? Boolean(videoSpec && posterUri) : Boolean(imageUrl)) && !busy;

  const phaseLabel =
    phase === 'preparing'
      ? 'Görsel hazırlanıyor…'
      : phase === 'uploading'
        ? 'Yükleniyor…'
        : phase === 'publishing'
          ? 'Yayınlanıyor…'
          : null;

  const publish = () => {
    if (!template || !imageUrl || !userId || busy) {
      return;
    }
    setError(null);
    setPhase('preparing');
    abortRef.current = new AbortController();

    const published = () => {
      drafts.delete(draftKey);
      haptics.success();
      void queryClient.invalidateQueries({ queryKey: ['caps', 'feed'] });
      void queryClient.invalidateQueries({ queryKey: ['caps', 'mine'] });
      router.dismissTo('/caps');
    };

    const finishVideo = (overlayBase64: string) => {
      if (!videoSpec) {
        return;
      }
      void (async () => {
        // 1) Metin katmanını dosyaya yaz — ffmpeg overlay girişi.
        const FileSystem = await import('expo-file-system/legacy');
        const overlayTarget = `${FileSystem.cacheDirectory}caps-overlay-${Date.now()}.png`;
        try {
          await FileSystem.writeAsStringAsync(overlayTarget, overlayBase64, {
            encoding: FileSystem.EncodingType.Base64,
          });
        } catch {
          setPhase('error');
          setError('Metin katmanı hazırlanamadı. Tekrar dene.');
          return;
        }

        // 2) Kırp + ölçekle + yazıyı videoya yak (720p mp4).
        setPhase('preparing');
        const rendered = await renderCapsVideo({
          videoUri: videoSpec.uri,
          startMs: videoSpec.startMs,
          durationMs: videoSpec.durationMs,
          crop: videoSpec.crop.width > 0 ? videoSpec.crop : null,
          outWidth: videoSpec.out.width,
          outHeight: videoSpec.out.height,
          overlayUri: overlayTarget,
        });
        void FileSystem.deleteAsync(overlayTarget, { idempotent: true }).catch(
          () => undefined,
        );
        if (!rendered.ok) {
          setPhase('error');
          setError(rendered.error.message);
          return;
        }

        // 3) Video + poster PARALEL yüklenir — iki upload sırayla yapılınca
        // yayınlama süresi neredeyse iki katına çıkıyordu.
        setPhase('uploading');
        const [video, poster] = await Promise.all([
          uploadMedia({
            bucket: 'caps',
            folder: userId,
            uri: rendered.data.uri,
            mime: 'video/mp4',
            fileName: 'caps.mp4',
            compressVideos: false,
            signal: abortRef.current?.signal,
          }),
          uploadMedia({
            bucket: 'caps',
            folder: userId,
            uri: posterUri ?? rendered.data.uri,
            mime: 'image/jpeg',
            fileName: 'caps-poster.jpg',
            signal: abortRef.current?.signal,
          }),
        ]);
        if (!video.ok) {
          setPhase('error');
          setError(video.error.message || 'Video yüklenemedi. Tekrar dene.');
          return;
        }
        if (!poster.ok) {
          setPhase('error');
          setError(poster.error.message || 'Kapak yüklenemedi. Tekrar dene.');
          return;
        }

        // 4) Yayınla.
        setPhase('publishing');
        const result = await publishCaps({
          templateId: null,
          imagePath: poster.data.path,
          thumbPath: poster.data.path,
          videoPath: video.data.path,
          width: videoSpec.out.width,
          height: videoSpec.out.height,
          caption: draft.caption.trim(),
          topText: draft.top.trim(),
          bottomText: draft.bottom.trim(),
          category: draft.category ?? template?.category_key ?? 'gunluk',
          idempotencyKey: (idemKey.current ??= `caps-${Date.now().toString(36)}-${Math.random()
            .toString(36)
            .slice(2, 10)}`),
        });
        if (!result.ok) {
          setPhase('error');
          setError(result.error.message || 'Yayınlanamadı. Tekrar dene.');
          return;
        }
        published();
      })();
    };

    if (isVideo) {
      const svg = svgRef.current;
      if (!svg) {
        setPhase('error');
        setError('Önizleme hazır değil. Birkaç saniye sonra tekrar dene.');
        return;
      }
      try {
        svg.toDataURL(
          (base64: string) => finishVideo(base64),
          videoSpec
            ? { width: videoSpec.out.width, height: videoSpec.out.height }
            : undefined,
        );
      } catch {
        setPhase('error');
        setError('Metin katmanı oluşturulamadı. Tekrar dene.');
      }
      return;
    }

    const finish = (base64: string) => {
      setPhase('uploading');
      void uploadCapsPng({
        base64,
        userId,
        signal: abortRef.current?.signal,
      }).then(async (uploaded) => {
        if (!uploaded.ok) {
          setPhase('error');
          setError(
            uploaded.error.code === 'cancelled'
              ? 'Yükleme iptal edildi.'
              : uploaded.error.message || 'Görsel yüklenemedi. Tekrar dene.',
          );
          return;
        }
        setPhase('publishing');
        const result = await publishCaps({
          templateId: isCustom ? null : template.id,
          imagePath: uploaded.data.path,
          thumbPath: uploaded.data.path,
          width: CAPS_EXPORT_SIZE,
          height: Math.round(CAPS_EXPORT_SIZE / ratio),
          caption: draft.caption.trim(),
          topText: draft.top.trim(),
          bottomText: draft.bottom.trim(),
          category: draft.category ?? template.category_key ?? 'gunluk',
          idempotencyKey: (idemKey.current ??= `caps-${Date.now().toString(36)}-${Math.random()
            .toString(36)
            .slice(2, 10)}`),
        });
        if (!result.ok) {
          setPhase('error');
          setError(result.error.message || 'Yayınlanamadı. Tekrar dene.');
          return;
        }
        published();
      });
    };

    const svg = svgRef.current;
    if (!svg) {
      setPhase('error');
      setError('Önizleme hazır değil. Birkaç saniye sonra tekrar dene.');
      return;
    }
    try {
      svg.toDataURL(
        (base64: string) => finish(base64),
        { width: CAPS_EXPORT_SIZE, height: Math.round(CAPS_EXPORT_SIZE / ratio) },
      );
    } catch {
      setPhase('error');
      setError('Görsel oluşturulamadı. Tekrar dene.');
    }
  };

  /** Önizlemenin üst/alt yarısına dokunmak ilgili metin alanına odaklanır. */
  const focusZone = (zone: 'top' | 'bottom') => {
    setFocus(zone);
    (zone === 'top' ? topInputRef : bottomInputRef).current?.focus();
  };

  /** Yayınlamadan dışa aktar: önizlemeyi JPEG yapıp galeriye/paylaşıma verir. */
  const exportLocal = (mode: 'share' | 'save') => {
    const svg = svgRef.current;
    if (!svg || isVideo || exportBusy.current) {
      return;
    }
    exportBusy.current = true;
    setNote(null);
    haptics.tap();
    const done = (text: string, ok: boolean) => {
      exportBusy.current = false;
      setNote(text);
      if (ok) {
        haptics.success();
      }
    };
    try {
      svg.toDataURL(
        (base64: string) => {
          void (async () => {
            const uri = await exportCapsJpegFile(base64);
            const outcome = uri
              ? mode === 'share'
                ? await shareCapsFile(uri)
                : await saveCapsFile(uri)
              : 'failed';
            if (outcome === 'shared' || outcome === 'dismissed') {
              done(mode === 'share' ? 'Paylaşım ekranı açıldı.' : 'Galeriye kaydedildi.', true);
            } else if (outcome === 'saved') {
              done('Galeriye kaydedildi.', true);
            } else {
              done('Dışa aktarılamadı. Tekrar dene.', false);
            }
          })();
        },
        { width: CAPS_EXPORT_SIZE, height: Math.round(CAPS_EXPORT_SIZE / ratio) },
      );
    } catch {
      done('Dışa aktarılamadı. Tekrar dene.', false);
    }
  };

  const chip = (active: boolean) => [
    styles.chip,
    {
      backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
      borderColor: active ? theme.colors.primary : theme.colors.border,
    },
  ];
  const chipText = (active: boolean) => ({
    color: active ? '#fff' : theme.colors.text,
    fontWeight: '600' as const,
  });

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <IconButton
            name="chevron-back"
            accessibilityLabel="Geri"
            variant="surface"
            size={20}
            onPress={() => router.back()}
          />
          <View style={{ flex: 1 }}>
            <AppText variant="h3" numberOfLines={1}>
              {template?.title ?? 'Caps Düzenle'}
            </AppText>
          </View>
          <Pressable
            onPress={publish}
            disabled={!canPublish}
            accessibilityRole="button"
            accessibilityLabel="Yayınla"
            style={({ pressed }) => [
              styles.publishBtn,
              {
                backgroundColor: theme.colors.primary,
                opacity: !canPublish ? 0.45 : pressed ? 0.8 : 1,
              },
            ]}
          >
            {busy ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <AppText variant="bodyStrong" style={{ color: '#fff' }}>
                Yayınla
              </AppText>
            )}
          </Pressable>
        </View>

        {templateQuery.isLoading && !isCustom ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.colors.primary} />
            <AppText variant="body" color="textSecondary">
              Şablon yükleniyor…
            </AppText>
          </View>
        ) : (!isCustom && (!template || !imageUrl)) || !template ? (
          <View style={styles.center}>
            <Ionicons name="alert-circle-outline" size={30} color={theme.colors.textSecondary} />
            <AppText variant="body" color="textSecondary" align="center">
              Şablon bulunamadı veya yayından kaldırıldı.
            </AppText>
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={styles.body}
            keyboardShouldPersistTaps="handled"
          >
            {/* Anlık önizleme — üst/alt yarısına dokunmak ilgili metin
                alanına odaklanır. */}
            <View style={styles.preview}>
              {isVideo && videoSpec ? (
                <VideoPreview spec={videoSpec} previewWidth={previewWidth} />
              ) : null}
              <View style={isVideo ? styles.previewOverlay : undefined}>
                <CapsSvg
                  template={template}
                  imageUrl={imageUrl ?? ''}
                  topText={draft.top}
                  bottomText={draft.bottom}
                  style={textStyle}
                  displayWidth={previewWidth}
                  ratio={ratio}
                  overlayOnly={isVideo}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Üst yazıyı düzenle"
                onPress={() => focusZone('top')}
                style={styles.zoneTop}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Alt yazıyı düzenle"
                onPress={() => focusZone('bottom')}
                style={styles.zoneBottom}
              />
            </View>

            {/* Yayınlamadan dışa aktar (yalnız görsel caps) */}
            {!isVideo ? (
              <View style={styles.exportRow}>
                <Pressable
                  onPress={() => exportLocal('save')}
                  style={[styles.exportBtn, { borderColor: theme.colors.border }]}
                  accessibilityRole="button"
                >
                  <Ionicons name="download-outline" size={15} color={theme.colors.textSecondary} />
                  <AppText variant="caption" color="textSecondary">
                    Galeriye kaydet
                  </AppText>
                </Pressable>
                <Pressable
                  onPress={() => exportLocal('share')}
                  style={[styles.exportBtn, { borderColor: theme.colors.border }]}
                  accessibilityRole="button"
                >
                  <Ionicons name="share-outline" size={15} color={theme.colors.textSecondary} />
                  <AppText variant="caption" color="textSecondary">
                    Paylaş
                  </AppText>
                </Pressable>
              </View>
            ) : null}

            {/* Dışa aktarım için tam boy gizli yüzey */}
            <View style={styles.offscreen} pointerEvents="none">
              <CapsSvg
                template={template}
                imageUrl={imageUrl ?? ''}
                topText={draft.top}
                bottomText={draft.bottom}
                style={textStyle}
                displayWidth={
                  isVideo && videoSpec ? videoSpec.out.width : CAPS_EXPORT_SIZE
                }
                ratio={ratio}
                overlayOnly={isVideo}
                svgRef={svgRef}
              />
            </View>

            {phaseLabel || error || note ? (
              <AppText
                variant="caption"
                color={error ? 'danger' : 'textSecondary'}
                align="center"
              >
                {error ?? phaseLabel ?? note}
              </AppText>
            ) : null}

            {/* Metin alanları */}
            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Üst yazı
            </AppText>
            <TextInput
              ref={topInputRef}
              value={draft.top}
              onChangeText={(top) => patch({ top })}
              onFocus={() => setFocus('top')}
              placeholder="Üst yazı (isteğe bağlı)"
              placeholderTextColor={theme.colors.textTertiary}
              maxLength={CAPS_TEXT_MAX}
              multiline
              style={[
                styles.input,
                {
                  color: theme.colors.text,
                  backgroundColor: theme.colors.surface,
                  borderColor:
                    focus === 'top' ? theme.colors.primary : theme.colors.border,
                },
              ]}
            />
            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Alt yazı
            </AppText>
            <TextInput
              ref={bottomInputRef}
              value={draft.bottom}
              onChangeText={(bottom) => patch({ bottom })}
              onFocus={() => setFocus('bottom')}
              placeholder="Alt yazı (isteğe bağlı)"
              placeholderTextColor={theme.colors.textTertiary}
              maxLength={CAPS_TEXT_MAX}
              multiline
              style={[
                styles.input,
                {
                  color: theme.colors.text,
                  backgroundColor: theme.colors.surface,
                  borderColor:
                    focus === 'bottom' ? theme.colors.primary : theme.colors.border,
                },
              ]}
            />

            {/* Emoji şeridi */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {EMOJIS.map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => {
                    haptics.tap();
                    patch(
                      focus === 'top'
                        ? { top: `${draft.top}${emoji}`.slice(0, CAPS_TEXT_MAX) }
                        : { bottom: `${draft.bottom}${emoji}`.slice(0, CAPS_TEXT_MAX) },
                    );
                  }}
                  style={[styles.emoji, { backgroundColor: theme.colors.surfaceMuted }]}
                  accessibilityRole="button"
                >
                  <AppText style={{ fontSize: 17 }}>{emoji}</AppText>
                </Pressable>
              ))}
            </ScrollView>

            {/* Stil */}
            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Yazı stili
            </AppText>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {CAPS_TEXT_PRESETS.map((item) => (
                <Pressable
                  key={item.key}
                  onPress={() => {
                    haptics.selection();
                    patch({ preset: item.key });
                  }}
                  style={chip(draft.preset === item.key)}
                  accessibilityRole="button"
                >
                  <View
                    style={[
                      styles.presetDot,
                      { backgroundColor: item.fill, borderColor: item.stroke },
                    ]}
                  />
                  <AppText variant="caption" style={chipText(draft.preset === item.key)}>
                    {item.label}
                  </AppText>
                </Pressable>
              ))}
            </ScrollView>

            <View style={styles.toolRow}>
              <Pressable
                onPress={() => patch({ scale: Math.max(0.7, +(draft.scale - 0.1).toFixed(2)) })}
                style={chip(false)}
                accessibilityRole="button"
                accessibilityLabel="Yazıyı küçült"
              >
                <AppText variant="bodyStrong" style={chipText(false)}>
                  A−
                </AppText>
              </Pressable>
              <Pressable
                onPress={() => patch({ scale: Math.min(1.6, +(draft.scale + 0.1).toFixed(2)) })}
                style={chip(false)}
                accessibilityRole="button"
                accessibilityLabel="Yazıyı büyüt"
              >
                <AppText variant="bodyStrong" style={chipText(false)}>
                  A+
                </AppText>
              </Pressable>
              <Pressable
                onPress={() => patch({ bold: !draft.bold })}
                style={chip(draft.bold)}
                accessibilityRole="button"
                accessibilityLabel="Kalın"
              >
                <Ionicons
                  name="text-outline"
                  size={15}
                  color={draft.bold ? '#fff' : theme.colors.text}
                />
                <AppText variant="caption" style={chipText(draft.bold)}>
                  Kalın
                </AppText>
              </Pressable>
              {(['left', 'center', 'right'] as const).map((align) => (
                <Pressable
                  key={align}
                  onPress={() => patch({ align })}
                  style={chip(draft.align === align)}
                  accessibilityRole="button"
                  accessibilityLabel={`Hizala: ${align}`}
                >
                  <Ionicons
                    name={
                      align === 'left'
                        ? 'reorder-two-outline'
                        : align === 'center'
                          ? 'reorder-three-outline'
                          : 'reorder-four-outline'
                    }
                    size={16}
                    color={draft.align === align ? '#fff' : theme.colors.text}
                  />
                </Pressable>
              ))}
            </View>

            {/* Kategori */}
            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Kategori
            </AppText>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {(categories.data ?? []).map((item) => {
                const active = (draft.category ?? template.category_key ?? 'gunluk') === item.key;
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => {
                      haptics.selection();
                      patch({ category: item.key });
                    }}
                    style={chip(active)}
                    accessibilityRole="button"
                  >
                    <AppText variant="caption" style={chipText(active)}>
                      {item.label_tr}
                    </AppText>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Açıklama */}
            <AppText variant="caption" color="textSecondary" style={styles.label}>
              Açıklama (isteğe bağlı)
            </AppText>
            <TextInput
              value={draft.caption}
              onChangeText={(caption) => patch({ caption })}
              placeholder="Caps'ine bir açıklama ekle…"
              placeholderTextColor={theme.colors.textTertiary}
              maxLength={CAPS_CAPTION_MAX}
              multiline
              style={[
                styles.input,
                {
                  color: theme.colors.text,
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            />
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  publishBtn: {
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 20,
    minWidth: 86,
    alignItems: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 32,
  },
  body: { padding: 16, gap: 6, paddingBottom: 40 },
  previewOverlay: { position: 'absolute', left: 0, top: 0 },
  preview: { alignSelf: 'center', borderRadius: 14, overflow: 'hidden' },
  zoneTop: { position: 'absolute', left: 0, right: 0, top: 0, height: '45%' },
  zoneBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '45%' },
  exportRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
    paddingTop: 2,
  },
  exportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  offscreen: { position: 'absolute', left: -4000, top: 0, opacity: 0 },
  label: { marginTop: 10, marginBottom: 2, fontWeight: '600' },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 44,
  },
  chipRow: { gap: 6, paddingVertical: 4 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  emoji: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
  },
  toolRow: { flexDirection: 'row', gap: 6, marginTop: 6 },
});
