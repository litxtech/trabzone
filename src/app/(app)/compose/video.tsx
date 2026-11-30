import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useRouter } from '@/utils/router';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  View,
} from 'react-native';

import { AppImage, AppText, Button, Screen, ScreenHeader, SelectSheet, TextField } from '@/components/ui';
import { pickMedia, type PickedAsset } from '@/features/media/media-picker';
import { uploadMedia } from '@/features/media/media-service';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { loadVideoThumbnails, prepareVideoForUpload } from '@/features/media/video-service';
import { useMyProfile } from '@/features/profile/hooks/use-my-profile';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  VIDEO_CATEGORIES,
  VIDEO_BUCKET,
} from '@/features/videos/constants';
import { createVideo } from '@/features/videos/services/video-service';
import {
  uploadLongVideo,
  videoUploadKey,
  type VideoUploadProgress,
} from '@/features/videos/services/video-upload';
import type { VideoVisibility } from '@/features/videos/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

const VISIBILITIES: { key: VideoVisibility; label: string; hint: string }[] = [
  { key: 'public', label: 'Herkese açık', hint: 'Herkes görebilir' },
  { key: 'followers', label: 'Bağlantılar', hint: 'Yalnızca bağlantıların' },
  { key: 'private', label: 'Özel', hint: 'Yalnızca sen' },
  { key: 'draft', label: 'Taslak', hint: 'Şimdilik yayınlama' },
];

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) {
    return '';
  }
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB`;
}

function formatDuration(ms: number | null): string {
  if (!ms) {
    return '';
  }
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

export default function ComposeVideoScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const { data: profile } = useMyProfile();

  const [asset, setAsset] = useState<PickedAsset | null>(null);
  const [cover, setCover] = useState<{ uri: string; mime: string | null } | null>(null);
  const [thumbBusy, setThumbBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('trabzon');
  const [tagsText, setTagsText] = useState('');
  const [visibility, setVisibility] = useState<VideoVisibility>('public');
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [commentsLocked, setCommentsLocked] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [progress, setProgress] = useState<VideoUploadProgress | null>(null);
  const [prepRatio, setPrepRatio] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const coverRequest = useRef(0);

  const chooseVideo = useCallback(async () => {
    const picked = await pickMedia({ source: 'library', kind: 'video', allowVideoTrim: true });
    const video = picked?.[0];
    if (!video) {
      return;
    }
    haptics.selection();
    setAsset(video);

    // Sıkıştırmayı seçim anında arka planda başlat: "Yayınla"ya basıldığında
    // iş genelde bitmiştir. 1080p sabit; boyut/süre sınırı yok.
    void prepareVideoForUpload(
      {
        uri: video.uri,
        durationMs: video.durationMs,
        width: video.width,
        height: video.height,
        size: video.fileSize,
      },
      { maxLongSide: 1080 },
    );
    coverRequest.current += 1;
    setCover(null);

    // Kapak videodan otomatik üretilir; kullanıcı isterse sonra değiştirir.
    const Thumbnails = loadVideoThumbnails();
    if (!Thumbnails) {
      return;
    }
    const request = ++coverRequest.current;
    setThumbBusy(true);
    try {
      const thumbnail = await Thumbnails.getThumbnailAsync(video.uri, {
        time: 1000,
        quality: 0.7,
      });
      if (coverRequest.current === request) {
        setCover({ uri: thumbnail.uri, mime: 'image/jpeg' });
      }
    } catch {
      // Kapak üretilemezse video karesi oynatıcıda gösterilir.
    } finally {
      if (coverRequest.current === request) {
        setThumbBusy(false);
      }
    }
  }, []);

  const chooseCover = useCallback(async () => {
    const picked = await pickMedia({ source: 'library', kind: 'image' });
    const image = picked?.[0];
    if (!image) {
      return;
    }
    coverRequest.current += 1;
    setThumbBusy(false);
    setCover({ uri: image.uri, mime: image.mimeType });
    haptics.selection();
  }, []);

  const tags = useMemo(
    () =>
      tagsText
        .split(',')
        .map((tag) => tag.trim().replace(/^#/, '').toLowerCase())
        .filter(Boolean)
        .slice(0, 10),
    [tagsText],
  );

  const eta = useMemo(() => {
    if (!progress?.bytesPerSecond || progress.bytesPerSecond <= 0) {
      return null;
    }
    const remaining = (progress.totalBytes - progress.sentBytes) / progress.bytesPerSecond;
    if (remaining > 90) {
      return `~${Math.round(remaining / 60)} dk kaldı`;
    }
    return `~${Math.max(1, Math.round(remaining))} sn kaldı`;
  }, [progress]);

  const cancelUpload = useCallback(() => {
    abortRef.current?.abort();
    setPublishing(false);
    setProgress(null);
    Alert.alert(
      'Yükleme duraklatıldı',
      'İlerleme kaydedildi; videoyu tekrar yayınlamayı denediğinde kaldığı yerden devam eder.',
    );
  }, []);

  const publish = useCallback(async () => {
    if (!asset) {
      Alert.alert('Video seç', 'Yayınlamak için önce bir video dosyası seç.');
      return;
    }
    if (!profile?.id) {
      Alert.alert('Oturum gerekli', 'Video yayınlamak için giriş yapmalısın.');
      return;
    }
    if (!title.trim()) {
      Alert.alert('Başlık gerekli', 'Videona bir başlık ver.');
      return;
    }
    if (title.trim().length > MAX_TITLE_LENGTH) {
      Alert.alert('Başlık uzun', `Başlık en fazla ${MAX_TITLE_LENGTH} karakter olabilir.`);
      return;
    }
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      Alert.alert('Açıklama uzun', `Açıklama en fazla ${MAX_DESCRIPTION_LENGTH} karakter olabilir.`);
      return;
    }

    haptics.press();
    setPublishing(true);
    setProgress(null);
    setPrepRatio(null);
    const controller = new AbortController();
    abortRef.current = controller;

    let videoPath: string | null = null;
    try {
      // 1) Sıkıştırma: 1080p'ye sabitlenir; seçim anında başlatıldığı için
      //    çoğu zaman bu satır anında döner. Boyut/süre sınırı yok.
      const prepared = await prepareVideoForUpload(
        {
          uri: asset.uri,
          durationMs: asset.durationMs,
          width: asset.width,
          height: asset.height,
          size: asset.fileSize,
        },
        {
          maxLongSide: 1080,
          signal: controller.signal,
          onProgress: (ratio) => setPrepRatio(ratio),
        },
      );

      // 2) Multipart video yükleme (resume destekli).
      const key = videoUploadKey(profile.id, asset.fileName ?? 'video.mp4');
      const uploaded = await uploadLongVideo({
        uri: prepared.uri,
        contentType: prepared.compressed ? 'video/mp4' : (asset.mimeType ?? 'video/mp4'),
        key,
        fileSize: prepared.size ?? asset.fileSize,
        signal: controller.signal,
        onProgress: setProgress,
      });
      if (!uploaded.ok) {
        if (uploaded.error.code !== 'cancelled') {
          Alert.alert('Video yüklenemedi', uploaded.error.message);
        }
        return;
      }
      videoPath = uploaded.data.path;

      // 3) Kapak (varsa).
      let coverPath: string | null = null;
      if (cover?.uri) {
        const uploadedCover = await uploadMedia({
          bucket: VIDEO_BUCKET,
          folder: profile.id,
          uri: cover.uri,
          mime: cover.mime ?? 'image/jpeg',
        });
        if (uploadedCover.ok) {
          coverPath = uploadedCover.data.path;
        }
      }

      // 4) Kayıt.
      const created = await createVideo({
        title: title.trim(),
        description: description.trim() || null,
        videoPath,
        coverPath,
        durationMs: prepared.durationMs ?? asset.durationMs ?? null,
        width: prepared.width ?? asset.width ?? null,
        height: prepared.height ?? asset.height ?? null,
        sizeBytes: uploaded.data.size,
        visibility,
        category,
        tags,
      });
      if (!created.ok) {
        Alert.alert('Video yayınlanamadı', created.error.message);
        return;
      }

      haptics.success();
      if (visibility === 'draft' || visibility === 'private') {
        router.replace('/video-manage' as never);
      } else {
        router.replace(`/video/${created.data.id}` as never);
      }
    } finally {
      abortRef.current = null;
      setPublishing(false);
      setProgress(null);
      setPrepRatio(null);
    }
  }, [
    asset,
    category,
    cover,
    description,
    profile?.id,
    router,
    tags,
    title,
    visibility,
  ]);

  const visibilityMeta =
    VISIBILITIES.find((v) => v.key === visibility) ??
    ({ key: 'public', label: 'Herkese açık', hint: 'Herkes görebilir' } as const);

  return (
    <Screen scroll contentContainerStyle={styles.body}>
      <ScreenHeader title="Uzun Video" subtitle="Süre sınırı olmadan video yayınla" onBack={() => router.back()} />
        {/* Dosya seçimi */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Video dosyası seç"
          onPress={() => void chooseVideo()}
          disabled={publishing}
          style={({ pressed }) => [
            styles.pickCard,
            {
              borderColor: asset ? theme.colors.success : theme.colors.primary,
              backgroundColor: asset ? theme.colors.surfaceMuted : theme.colors.primarySoft,
              borderRadius: theme.radius.lg,
              opacity: pressed ? 0.85 : 1,
            },
          ]}
        >
          {asset ? (
            <View style={styles.assetRow}>
              {cover ? (
                <AppImage source={{ uri: cover.uri }} style={styles.assetThumb} contentFit="cover" />
              ) : (
                <VideoThumbnail posterUri={null} style={styles.assetThumb} />
              )}
              <View style={styles.assetText}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {asset.fileName ?? 'video.mp4'}
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  {formatDuration(asset.durationMs)}
                  {asset.fileSize ? ` · ${formatBytes(asset.fileSize)}` : ''}
                </AppText>
              </View>
              <Ionicons name="swap-horizontal-outline" size={18} color={theme.colors.primary} />
            </View>
          ) : (
            <View style={styles.pickInner}>
              <Ionicons name="cloud-upload-outline" size={26} color={theme.colors.primary} />
              <AppText variant="bodyStrong" color="primaryDeep">
                Video dosyası seç
              </AppText>
              <AppText variant="caption" color="textSecondary" align="center">
                MP4, MOV, WebM · Süre sınırı yok · 1080p'ye sıkıştırılır · Kesintide devam eder
              </AppText>
            </View>
          )}
        </Pressable>

        {/* Önizleme: küçük kart + tam ekran izleme */}
        {asset ? (
          <ComposerVideoPreview uri={asset.uri} />
        ) : null}

        {/* Kapak */}
        {asset ? (
          <View style={styles.field}>
            <AppText variant="caption" color="textSecondary">
              Kapak görseli {thumbBusy ? '• oluşturuluyor…' : ''}
            </AppText>
            <View style={styles.coverRow}>
              {cover ? (
                <AppImage source={{ uri: cover.uri }} style={styles.coverPreview} contentFit="cover" />
              ) : (
                <View style={[styles.coverPreview, { backgroundColor: theme.colors.surfaceMuted }]} />
              )}
              <View style={styles.coverActions}>
                <Button label="Kapak seç" variant="secondary" onPress={() => void chooseCover()} />
                {cover ? (
                  <Button
                    label="Kaldır"
                    variant="ghost"
                    onPress={() => {
                      coverRequest.current += 1;
                      setCover(null);
                    }}
                  />
                ) : null}
              </View>
            </View>
          </View>
        ) : null}

        {/* Form */}
        <View style={styles.field}>
          <AppText variant="caption" color="textSecondary">
            Başlık *
          </AppText>
          <TextField
            value={title}
            onChangeText={setTitle}
            placeholder="Videonun başlığı"
            maxLength={MAX_TITLE_LENGTH}
          />
        </View>

        <View style={styles.field}>
          <AppText variant="caption" color="textSecondary">
            Açıklama
          </AppText>
          <TextField
            value={description}
            onChangeText={setDescription}
            placeholder="İsteğe bağlı açıklama…"
            multiline
            maxLength={MAX_DESCRIPTION_LENGTH}
            style={styles.description}
          />
        </View>

        <View style={styles.field}>
          <AppText variant="caption" color="textSecondary">
            Kategori
          </AppText>
          <View style={styles.chipGrid}>
            {VIDEO_CATEGORIES.map((item) => {
              const active = category === item.code;
              return (
                <Pressable
                  key={item.code}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    haptics.selection();
                    setCategory(item.code);
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    {
                      backgroundColor: active ? theme.colors.primary : theme.colors.surface,
                      borderColor: active ? theme.colors.primary : theme.colors.border,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <AppText variant="caption" style={active ? { color: '#fff' } : undefined}>
                    {item.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.field}>
          <AppText variant="caption" color="textSecondary">
            Etiketler <AppText variant="caption" color="textTertiary">(virgülle ayır)</AppText>
          </AppText>
          <TextField
            value={tagsText}
            onChangeText={setTagsText}
            placeholder="trabzon, doğa, gezi"
            autoCapitalize="none"
          />
        </View>

        <View style={styles.field}>
          <AppText variant="caption" color="textSecondary">
            Görünürlük
          </AppText>
          <Pressable
            accessibilityRole="button"
            onPress={() => setVisibilityOpen(true)}
            style={({ pressed }) => [
              styles.selectRow,
              { borderColor: theme.colors.border, borderRadius: theme.radius.md, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <View style={styles.selectText}>
              <AppText variant="bodyStrong">{visibilityMeta.label}</AppText>
              <AppText variant="caption" color="textSecondary">
                {visibilityMeta.hint}
              </AppText>
            </View>
            <Ionicons name="chevron-down" size={16} color={theme.colors.textSecondary} />
          </Pressable>
        </View>

        <View style={[styles.switchRow, { borderColor: theme.colors.border }]}>
          <View style={styles.selectText}>
            <AppText variant="bodyStrong">Yorumları kapat</AppText>
            <AppText variant="caption" color="textSecondary">
              İzleyenler yorum yapamasın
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

        {/* Sıkıştırma ilerlemesi (yükleme başlamadan önce) */}
        {publishing && prepRatio !== null && prepRatio < 1 && !progress ? (
          <View style={[styles.progressCard, { borderColor: theme.colors.border, borderRadius: theme.radius.lg }]}>
            <View style={styles.progressHead}>
              <AppText variant="bodyStrong">
                Sıkıştırılıyor %{Math.round(prepRatio * 100)}
              </AppText>
            </View>
            <View style={[styles.progressTrack, { backgroundColor: theme.colors.surfaceMuted }]}>
              <View
                style={[
                  styles.progressFill,
                  { backgroundColor: theme.colors.primary, width: `${Math.round(prepRatio * 100)}%` },
                ]}
              />
            </View>
            <AppText variant="caption" color="textTertiary">
              Video 1080p'ye hazırlanıyor; bitince otomatik yüklenir.
            </AppText>
          </View>
        ) : null}

        {/* Yükleme ilerlemesi */}
        {publishing && progress ? (
          <View style={[styles.progressCard, { borderColor: theme.colors.border, borderRadius: theme.radius.lg }]}>
            <View style={styles.progressHead}>
              <AppText variant="bodyStrong">
                Yükleniyor %{Math.round(progress.ratio * 100)}
              </AppText>
              {eta ? (
                <AppText variant="caption" color="textSecondary">
                  {eta}
                </AppText>
              ) : null}
            </View>
            <View style={[styles.progressTrack, { backgroundColor: theme.colors.surfaceMuted }]}>
              <View
                style={[
                  styles.progressFill,
                  { backgroundColor: theme.colors.primary, width: `${Math.round(progress.ratio * 100)}%` },
                ]}
              />
            </View>
            <View style={styles.progressHead}>
              <AppText variant="caption" color="textTertiary">
                {formatBytes(progress.sentBytes)} / {formatBytes(progress.totalBytes)}
                {progress.bytesPerSecond ? ` · ${formatBytes(progress.bytesPerSecond)}/sn` : ''}
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Yüklemeyi duraklat"
                onPress={cancelUpload}
              >
                <AppText variant="caption" color="danger">
                  Duraklat
                </AppText>
              </Pressable>
            </View>
            <AppText variant="caption" color="textTertiary">
              Başka sayfaya geçebilirsin; kesilirse kaldığı yerden devam eder.
            </AppText>
          </View>
        ) : null}

        <Button
          label={
            publishing
              ? 'Yükleniyor…'
              : visibility === 'draft'
                ? 'Taslak olarak kaydet'
                : 'Yayınla'
          }
          onPress={() => void publish()}
          disabled={!asset}
          loading={publishing}
        />

      <SelectSheet
        visible={visibilityOpen}
        onClose={() => setVisibilityOpen(false)}
        title="Kimler görebilir?"
        options={VISIBILITIES.map((item) => `${item.label} — ${item.hint}`)}
        value={`${visibilityMeta.label} — ${visibilityMeta.hint}`}
        onSelect={(option) => {
          const match = VISIBILITIES.find(
            (item) => `${item.label} — ${item.hint}` === option,
          );
          if (match) {
            setVisibility(match.key);
          }
          setVisibilityOpen(false);
        }}
      />
    </Screen>
  );
}

/**
 * Seçilen video için küçük önizleme kartı. Ortadaki dokunuş oynat/duraklat,
 * sağ üstteki düğme tam ekran oynatıcıyı açar.
 */
// Memo: açıklama/etiket yazarken her tuş vuruşunda VideoView yeniden
// çizilmesin — aksi halde önizleme titriyor.
const ComposerVideoPreview = memo(function ComposerVideoPreview({ uri }: { uri: string }) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    // Web'de sessiz autoplay çoğu tarayıcıda engellenir.
    instance.muted = Platform.OS === 'web';
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { status } = useEvent(player, 'statusChange', { status: player.status });

  const togglePlay = () => {
    haptics.tap();
    if (isPlaying) {
      player.pause();
    } else {
      player.play();
    }
  };

  const openFullscreen = () => {
    haptics.tap();
    player.pause();
    setExpanded(true);
  };

  return (
    <View
      style={[
        styles.previewCard,
        { borderColor: theme.colors.border, borderRadius: theme.radius.lg },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? 'Videoyu duraklat' : 'Videoyu oynat'}
        onPress={togglePlay}
        style={({ pressed }) => [{ opacity: pressed ? 0.9 : 1 }]}
      >
        <VideoView
          player={player}
          style={styles.previewVideo}
          contentFit="cover"
          nativeControls={false}
          allowsPictureInPicture={false}
        />
        {status === 'loading' ? (
          <View style={styles.previewOverlay} pointerEvents="none">
            <ActivityIndicator color="#fff" size="small" />
          </View>
        ) : !isPlaying ? (
          <View style={styles.previewOverlay} pointerEvents="none">
            <View style={styles.previewPlayBtn}>
              <Ionicons name="play" size={22} color="#fff" />
            </View>
          </View>
        ) : null}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Tam ekran izle"
        onPress={openFullscreen}
        style={({ pressed }) => [
          styles.previewExpand,
          {
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <Ionicons name="expand-outline" size={15} color={theme.colors.text} />
      </Pressable>

      <AppText variant="caption" color="textTertiary" style={styles.previewHint}>
        Önizleme — kırpmak için videoyu yeniden seç (iOS'ta kırpma ekranı açılır)
      </AppText>

      <Modal
        visible={expanded}
        animationType="fade"
        onRequestClose={() => setExpanded(false)}
      >
        {expanded ? (
          <FullscreenVideoPlayer uri={uri} onClose={() => setExpanded(false)} />
        ) : null}
      </Modal>
    </View>
  );
});

/** Tam ekran oynatıcı: native kontroller (seek, ses, hız) + kapat düğmesi. */
function FullscreenVideoPlayer({ uri, onClose }: { uri: string; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
    instance.play();
  });

  return (
    <View style={styles.fullscreen}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls
        allowsPictureInPicture={false}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Kapat"
        onPress={onClose}
        style={({ pressed }) => [
          styles.fullscreenClose,
          { top: insets.top + 10, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Ionicons name="chevron-down" size={22} color="#fff" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16, paddingBottom: 12 },
  previewCard: { borderWidth: 1, overflow: 'hidden' },
  previewVideo: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000' },
  previewOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewPlayBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewExpand: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewHint: { paddingHorizontal: 12, paddingBottom: 10 },
  fullscreen: { flex: 1, backgroundColor: '#000' },
  fullscreenClose: {
    position: 'absolute',
    left: 14,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickCard: { borderWidth: 1.5, borderStyle: 'dashed', padding: 16 },
  pickInner: { alignItems: 'center', gap: 9, paddingVertical: 20 },
  assetRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  assetThumb: { width: 64, height: 40, borderRadius: 8, overflow: 'hidden' },
  assetText: { flex: 1, gap: 2 },
  field: { gap: 7 },
  coverRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  coverPreview: { width: 128, height: 72, borderRadius: 10, overflow: 'hidden' },
  coverActions: { gap: 8 },
  description: { minHeight: 90, textAlignVertical: 'top' },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    padding: 13,
  },
  selectText: { flex: 1, gap: 1 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    padding: 13,
    borderRadius: 12,
  },
  progressCard: { borderWidth: 1, padding: 14, gap: 10 },
  progressHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressTrack: { height: 8, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 4 },
});
