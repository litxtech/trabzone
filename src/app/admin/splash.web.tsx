import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import { createElement, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import { AppText, Badge, Button, TextField } from '@/components/ui';
import { AdminPage, AdminSection } from '@/features/admin/components/AdminPage';
import { ReasonDialog } from '@/features/admin/components/ReasonDialog';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { uploadToR2 } from '@/features/media/r2-service';
import { useSession } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { adminErrorText } from '@/features/admin/services/admin-service';

import {
  useAdminSplashArchive,
  useAdminSplashDelete,
  useAdminSplashList,
  useAdminSplashPublish,
  useAdminSplashSave,
} from '@/features/splash/hooks/use-splash-admin';
import {
  splashMediaUrl,
  type SplashContentRow,
  type SplashTransition,
} from '@/features/splash';

// ---------------------------------------------------------------------------
// Tür ve boyut doğrulama
// ---------------------------------------------------------------------------

const ACCEPTED = {
  jpg: { mediaType: 'image', maxBytes: 15 * 1024 * 1024 },
  jpeg: { mediaType: 'image', maxBytes: 15 * 1024 * 1024 },
  png: { mediaType: 'image', maxBytes: 15 * 1024 * 1024 },
  webp: { mediaType: 'image', maxBytes: 15 * 1024 * 1024 },
  gif: { mediaType: 'image', maxBytes: 15 * 1024 * 1024 },
  mp4: { mediaType: 'video', maxBytes: 60 * 1024 * 1024 },
  webm: { mediaType: 'video', maxBytes: 60 * 1024 * 1024 },
  json: { mediaType: 'lottie', maxBytes: 5 * 1024 * 1024 },
} satisfies Record<
  string,
  { mediaType: SplashContentRow['media_type']; maxBytes: number }
>;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'application/json': 'json',
  'text/json': 'json',
};

const TRANSITIONS: { key: SplashTransition; label: string }[] = [
  { key: 'slide_down', label: 'Aşağı kayma' },
  { key: 'slide_up', label: 'Yukarı kayma' },
  { key: 'fade', label: 'Yumuşak fade' },
  { key: 'zoom', label: 'Zoom' },
];

const FOCAL_PRESETS = [
  { key: 'top-left', x: 0.25, y: 0.25, label: '↖' },
  { key: 'top', x: 0.5, y: 0.2, label: '↑' },
  { key: 'top-right', x: 0.75, y: 0.25, label: '↗' },
  { key: 'left', x: 0.2, y: 0.5, label: '←' },
  { key: 'center', x: 0.5, y: 0.5, label: '•' },
  { key: 'right', x: 0.8, y: 0.5, label: '→' },
  { key: 'bottom-left', x: 0.25, y: 0.75, label: '↙' },
  { key: 'bottom', x: 0.5, y: 0.8, label: '↓' },
  { key: 'bottom-right', x: 0.75, y: 0.75, label: '↘' },
] as const;

const ASPECTS = [
  { key: 'iphone', label: 'iPhone', ratio: 9 / 19.5 },
  { key: 'android', label: 'Android', ratio: 9 / 20 },
  { key: 'classic', label: 'Klasik', ratio: 9 / 16 },
] as const;

type PickedFile = {
  uri: string;
  name: string;
  mime: string;
  size: number | null;
  ext: string;
  mediaType: SplashContentRow['media_type'];
};

function detectFile(asset: {
  name?: string | null;
  mimeType?: string | null;
  file?: File | null;
}): { ext: keyof typeof ACCEPTED; mediaType: SplashContentRow['media_type'] } | null {
  const name = asset.name ?? '';
  const fromName = name.split('.').pop()?.toLowerCase() ?? '';
  const mime = asset.mimeType ?? asset.file?.type ?? '';
  const ext = fromName in ACCEPTED ? (fromName as keyof typeof ACCEPTED) : MIME_TO_EXT[mime.toLowerCase()];
  if (!ext || !(ext in ACCEPTED)) {
    return null;
  }
  const key = ext as keyof typeof ACCEPTED;
  return { ext: key, mediaType: ACCEPTED[key].mediaType };
}

const STATUS_LABEL: Record<SplashContentRow['status'], string> = {
  draft: 'Taslak',
  published: 'Yayında',
  archived: 'Arşiv',
};

// ---------------------------------------------------------------------------
// Önizleme çerçevesi
// ---------------------------------------------------------------------------

function SplashPreview({
  row,
  aspect,
  localUri,
}: {
  row: SplashContentRow;
  aspect: (typeof ASPECTS)[number];
  /** Yeni yüklemede henüz depoya gitmemiş dosyanın yerel adresi. */
  localUri?: string | null;
}) {
  const url = localUri ?? splashMediaUrl(row.storage_path);
  const frameStyle = {
    aspectRatio: aspect.ratio,
    width: '100%',
    maxWidth: 300,
    borderRadius: 28,
    overflow: 'hidden' as const,
    backgroundColor: '#05070F',
    borderWidth: 6,
    borderColor: '#1B2440',
  };
  const mediaTransform = {
    transform: [
      { translateX: `${(0.5 - row.focal_x) * 24 * row.zoom_scale}%` },
      { translateY: `${(0.5 - row.focal_y) * 24 * row.zoom_scale}%` },
      { scale: row.zoom_scale },
    ],
  };

  if (row.media_type === 'lottie') {
    return (
      <View style={[frameStyle, styles.previewCenter]}>
        <Ionicons name="musical-notes" size={40} color="#8FB8FF" />
        <AppText variant="caption" color="textTertiary" align="center">
          Lottie animasyonu{`\n`}uygulamada oynatılır
        </AppText>
      </View>
    );
  }
  if (row.media_type === 'video') {
    return (
      <View style={frameStyle}>
        {url
          ? createElement('video', {
              src: url,
              autoPlay: true,
              muted: true,
              loop: true,
              playsInline: true,
              style: {
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                ...mediaTransform,
              },
            })
          : null}
      </View>
    );
  }
  return (
    <View style={frameStyle}>
      {url ? (
        <Image
          source={{ uri: url }}
          style={[StyleSheet.absoluteFill, mediaTransform]}
          contentFit="cover"
        />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sayfa
// ---------------------------------------------------------------------------

export default function AdminSplashScreen() {
  const { theme } = useTheme();
  const toast = useAdminToast();
  const session = useSession();
  const uid = session?.user?.id ?? null;
  const list = useAdminSplashList();
  const publish = useAdminSplashPublish();
  const archive = useAdminSplashArchive();
  const remove = useAdminSplashDelete();

  const [uploading, setUploading] = useState(false);
  const [editor, setEditor] = useState<SplashContentRow | 'new' | null>(null);
  const [preview, setPreview] = useState<SplashContentRow | null>(null);
  const [picked, setPicked] = useState<PickedFile | null>(null);
  const [actionTarget, setActionTarget] = useState<{
    row: SplashContentRow;
    kind: 'publish' | 'archive' | 'delete';
  } | null>(null);

  const rows = useMemo(() => list.data ?? [], [list.data]);
  const published = rows.find((r) => r.status === 'published');

  const pickFile = async () => {
    if (!uid) {
      toast.error('Oturum bulunamadı.');
      return;
    }
    const result = await DocumentPicker.getDocumentAsync({
      type: [
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/webp',
        'image/gif',
        'video/mp4',
        'video/webm',
        'application/json',
        'text/json',
      ],
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.[0]) {
      return;
    }
    const asset = result.assets[0];
    const detected = detectFile(asset);
    if (!detected) {
      toast.error('Desteklenmeyen dosya. JPG, PNG, WebP, GIF, MP4, WebM veya Lottie JSON yükleyin.');
      return;
    }
    const limit = ACCEPTED[detected.ext].maxBytes;
    const size = asset.size ?? null;
    if (size !== null && size > limit) {
      toast.error(`Dosya çok büyük (sınır ${Math.round(limit / 1024 / 1024)} MB).`);
      return;
    }
    haptics.tap();
    setPicked({
      uri: asset.uri,
      name: asset.name ?? `splash.${detected.ext}`,
      mime: asset.mimeType ?? 'application/octet-stream',
      size,
      ext: detected.ext,
      mediaType: detected.mediaType,
    });
    setEditor('new');
  };

  const uploadPicked = async (): Promise<string | null> => {
    if (!picked || !uid) {
      return null;
    }
    setUploading(true);
    try {
      const random = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const path = `${uid}/r2/splash-${random}.${picked.ext}`;
      const ext = picked.ext as string;
      const contentType =
        picked.mediaType === 'image'
          ? picked.mime.startsWith('image/')
            ? picked.mime
            : `image/${ext === 'jpg' ? 'jpeg' : ext}`
          : picked.mediaType === 'video'
            ? `video/${ext === 'webm' ? 'webm' : 'mp4'}`
            : 'application/json';
      const result = await uploadToR2({
        bucket: 'splash-media',
        path,
        uri: picked.uri,
        contentType,
      });
      if (!result.ok) {
        toast.error(adminErrorText(result.error));
        return null;
      }
      return result.data.path;
    } finally {
      setUploading(false);
    }
  };

  const confirmAction = async (reason: string) => {
    if (!actionTarget) {
      return;
    }
    const { row, kind } = actionTarget;
    try {
      if (kind === 'publish') {
        await publish.mutateAsync({ id: row.id, reason });
        toast.success(`"${row.title}" yayına alındı.`);
      } else if (kind === 'archive') {
        await archive.mutateAsync({ id: row.id, reason });
        toast.success('Açılış ekranı yayından kaldırıldı.');
      } else {
        await remove.mutateAsync({ id: row.id, reason });
        toast.success('Taslak silindi.');
      }
    } catch (error) {
      toast.error(adminErrorText(error));
    } finally {
      setActionTarget(null);
    }
  };

  return (
    <AdminPage
      title="Açılış Ekranı"
      subtitle="Uygulama açılışında gösterilen görsel, video ve Lottie içerikleri. Yayınlanan içerik uygulamaya uygulama güncellemesi olmadan yansır; eski içerik cihaz önbelleğinde kalır."
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      actions={
        <Button
          label={uploading ? 'Yükleniyor…' : 'Yeni içerik yükle'}
          size="sm"
          loading={uploading}
          leftIcon={<Ionicons name="cloud-upload-outline" size={15} color="#FFFFFF" />}
          onPress={() => void pickFile()}
        />
      }
    >
      {list.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : rows.length === 0 ? (
        <AdminSection title="Henüz içerik yok">
          <AppText variant="body" color="textSecondary">
            İlk açılış görselinizi yükleyin. JPG, PNG, WebP, GIF, MP4, WebM veya Lottie JSON
            kabul edilir. Önerilen tuval: 1080×2400 (9:20).
          </AppText>
        </AdminSection>
      ) : (
        <>
          {published ? (
            <AdminSection
              title="Şu an yayında"
              subtitle={`Sürüm ${published.version} · ${published.duration_ms} ms gösterim`}
            >
              <View style={styles.publishedRow}>
                <SplashThumb row={published} />
                <View style={styles.publishedMeta}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {published.title}
                  </AppText>
                  <AppText variant="caption" color="textTertiary">
                    {published.media_type === 'lottie'
                      ? 'Lottie animasyonu'
                      : published.media_type === 'video'
                        ? 'Video'
                        : 'Görsel'}
                    {' · '}
                    {TRANSITIONS.find((t) => t.key === published.transition_type)?.label}
                  </AppText>
                </View>
                <Button
                  label="Önizle"
                  size="sm"
                  variant="outline"
                  fullWidth={false}
                  onPress={() => setPreview(published)}
                />
              </View>
            </AdminSection>
          ) : (
            <AdminSection title="Yayında içerik yok">
              <AppText variant="body" color="textSecondary">
                Şu anda uygulama yerleşik Trabzone marka açılışını gösteriyor. Yayınlamak için
                bir taslağı öne çıkarın.
              </AppText>
            </AdminSection>
          )}

          <AdminSection title="İçerikler" subtitle={`${rows.length} kayıt`}>
            <View style={styles.list}>
              {rows.map((row) => (
                <View
                  key={row.id}
                  style={[
                    styles.row,
                    {
                      backgroundColor: theme.colors.surfaceMuted,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <SplashThumb row={row} small />
                  <View style={styles.rowMeta}>
                    <View style={styles.rowTitleLine}>
                      <AppText variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
                        {row.title}
                      </AppText>
                      <Badge
                        label={STATUS_LABEL[row.status]}
                        tone={
                          row.status === 'published'
                            ? 'success'
                            : row.status === 'draft'
                              ? 'warning'
                              : 'neutral'
                        }
                      />
                    </View>
                    <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                      v{row.version} ·{' '}
                      {row.media_type === 'lottie'
                        ? 'Lottie'
                        : row.media_type === 'video'
                          ? 'Video'
                          : 'Görsel'}
                      {' · '}
                      {row.duration_ms} ms ·{' '}
                      {TRANSITIONS.find((t) => t.key === row.transition_type)?.label}
                      {row.starts_at || row.ends_at
                        ? ` · ${row.starts_at ? row.starts_at.slice(0, 10) : '…'} → ${row.ends_at ? row.ends_at.slice(0, 10) : '…'}`
                        : ''}
                    </AppText>
                  </View>
                  <View style={styles.rowActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Önizle"
                      onPress={() => setPreview(row)}
                      style={styles.iconBtn}
                    >
                      <Ionicons name="eye-outline" size={17} color={theme.colors.textSecondary} />
                    </Pressable>
                    {row.status !== 'published' ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Düzenle"
                        onPress={() => setEditor(row)}
                        style={styles.iconBtn}
                      >
                        <Ionicons name="create-outline" size={17} color={theme.colors.textSecondary} />
                      </Pressable>
                    ) : null}
                    {row.status === 'draft' || row.status === 'archived' ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Yayına al"
                        onPress={() => setActionTarget({ row, kind: 'publish' })}
                        style={styles.iconBtn}
                      >
                        <Ionicons name="rocket-outline" size={17} color={theme.colors.primaryDeep} />
                      </Pressable>
                    ) : null}
                    {row.status === 'published' ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Yayından kaldır"
                        onPress={() => setActionTarget({ row, kind: 'archive' })}
                        style={styles.iconBtn}
                      >
                        <Ionicons name="pause-circle-outline" size={17} color={theme.colors.warning} />
                      </Pressable>
                    ) : null}
                    {row.status !== 'published' ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Sil"
                        onPress={() => setActionTarget({ row, kind: 'delete' })}
                        style={styles.iconBtn}
                      >
                        <Ionicons name="trash-outline" size={17} color={theme.colors.danger} />
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </AdminSection>
        </>
      )}

      {editor ? (
        <SplashEditor
          row={editor === 'new' ? null : editor}
          picked={picked}
          uploading={uploading}
          onUpload={uploadPicked}
          onClose={() => {
            setEditor(null);
            setPicked(null);
          }}
          onSaved={() => {
            setEditor(null);
            setPicked(null);
            void list.refetch();
          }}
        />
      ) : null}

      {preview ? <PreviewModal row={preview} onClose={() => setPreview(null)} /> : null}

      <ReasonDialog
        visible={actionTarget !== null}
        title={
          actionTarget?.kind === 'publish'
            ? 'Yayına al'
            : actionTarget?.kind === 'archive'
              ? 'Yayından kaldır'
              : 'Taslağı sil'
        }
        description={
          actionTarget?.kind === 'publish'
            ? `"${actionTarget.row.title}" yayına alındığında mevcut açılış ekranının yerini alır. Uygulama güncellemesi gerekmez.`
            : actionTarget?.kind === 'archive'
              ? 'Yayından kaldırılan içerik bir daha gösterilmez; uygulama yerleşik açılışa döner.'
              : 'Taslak kalıcı olarak silinir. Bu işlem geri alınamaz.'
        }
        confirmLabel={
          actionTarget?.kind === 'publish'
            ? 'Yayına al'
            : actionTarget?.kind === 'archive'
              ? 'Kaldır'
              : 'Sil'
        }
        destructive={actionTarget?.kind === 'delete'}
        requireReason={false}
        loading={publish.isPending || archive.isPending || remove.isPending}
        onCancel={() => setActionTarget(null)}
        onConfirm={(input) => void confirmAction(input.reason)}
      />
    </AdminPage>
  );
}

function SplashThumb({ row, small = false }: { row: SplashContentRow; small?: boolean }) {
  const size = small ? 44 : 72;
  const url = splashMediaUrl(row.thumbnail_path ?? row.storage_path);
  if (row.media_type === 'lottie') {
    return (
      <View
        style={[
          styles.thumb,
          { width: size, height: size, backgroundColor: '#0B1020' },
        ]}
      >
        <Ionicons name="musical-notes" size={size * 0.45} color="#8FB8FF" />
      </View>
    );
  }
  return (
    <View style={[styles.thumb, { width: size, height: size, overflow: 'hidden' }]}>
      {url ? (
        row.media_type === 'video' ? (
          <View style={styles.thumbVideo}>
            <Ionicons name="play-circle" size={size * 0.5} color="#FFFFFF" />
          </View>
        ) : (
          <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" />
        )
      ) : (
        <Ionicons name="image-outline" size={size * 0.4} color="#8A94B8" />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Düzenleme modalı
// ---------------------------------------------------------------------------

function SplashEditor({
  row,
  picked,
  uploading,
  onUpload,
  onClose,
  onSaved,
}: {
  row: SplashContentRow | null;
  picked: PickedFile | null;
  uploading: boolean;
  onUpload: () => Promise<string | null>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useAdminToast();
  const { theme } = useTheme();
  const save = useAdminSplashSave();
  const isNew = row === null;

  const [title, setTitle] = useState(row?.title ?? '');
  const [duration, setDuration] = useState(String(row?.duration_ms ?? 1800));
  const [transition, setTransition] = useState<SplashTransition>(
    row?.transition_type ?? 'slide_down',
  );
  const [transitionMs, setTransitionMs] = useState(String(row?.transition_duration_ms ?? 400));
  const [zoom, setZoom] = useState(String(Math.round((row?.zoom_scale ?? 1) * 100)));
  const [startsAt, setStartsAt] = useState(row?.starts_at?.slice(0, 16) ?? '');
  const [endsAt, setEndsAt] = useState(row?.ends_at?.slice(0, 16) ?? '');
  const [focal, setFocal] = useState({ x: row?.focal_x ?? 0.5, y: row?.focal_y ?? 0.5 });
  const [saving, setSaving] = useState(false);

  const focalPreset = FOCAL_PRESETS.find(
    (p) => Math.abs(p.x - focal.x) < 0.01 && Math.abs(p.y - focal.y) < 0.01,
  );

  const submit = async () => {
    const durationMs = Number(duration);
    const transitionMsNum = Number(transitionMs);
    const zoomNum = Number(zoom) / 100;
    if (!title.trim()) {
      toast.error('Başlık gerekli.');
      return;
    }
    if (!Number.isFinite(durationMs) || durationMs < 400 || durationMs > 10000) {
      toast.error('Gösterim süresi 400–10000 ms arasında olmalı.');
      return;
    }
    if (!Number.isFinite(transitionMsNum) || transitionMsNum < 100 || transitionMsNum > 2000) {
      toast.error('Geçiş süresi 100–2000 ms arasında olmalı.');
      return;
    }
    if (!Number.isFinite(zoomNum) || zoomNum < 1 || zoomNum > 3) {
      toast.error('Yakınlaştırma %100–300 arasında olmalı.');
      return;
    }

    setSaving(true);
    try {
      let storagePath = row?.storage_path ?? null;
      let mediaType = row?.media_type ?? null;
      if (isNew) {
        if (!picked) {
          toast.error('Önce bir dosya seçin.');
          return;
        }
        const uploaded = await onUpload();
        if (!uploaded) {
          return;
        }
        storagePath = uploaded;
        mediaType = picked.mediaType;
      }
      if (!storagePath || !mediaType) {
        return;
      }
      await save.mutateAsync({
        id: row?.id ?? null,
        title: title.trim(),
        mediaType,
        storagePath,
        durationMs,
        transitionType: transition,
        transitionDurationMs: transitionMsNum,
        focalX: focal.x,
        focalY: focal.y,
        zoomScale: zoomNum,
        startsAt: startsAt ? new Date(startsAt).toISOString() : null,
        endsAt: endsAt ? new Date(endsAt).toISOString() : null,
      });
      toast.success(isNew ? 'Taslak oluşturuldu. Yayınlamak için listeden öne çıkarın.' : 'Kaydedildi.');
      onSaved();
    } catch (error) {
      toast.error(adminErrorText(error));
    } finally {
      setSaving(false);
    }
  };

  const previewRow: SplashContentRow | null = useMemo(() => {
    if (!isNew && row) {
      return {
        ...row,
        duration_ms: Number(duration) || row.duration_ms,
        transition_type: transition,
        transition_duration_ms: Number(transitionMs) || row.transition_duration_ms,
        focal_x: focal.x,
        focal_y: focal.y,
        zoom_scale: Number(zoom) / 100 || row.zoom_scale,
      };
    }
    if (isNew && picked) {
      return {
        id: 'preview',
        title: title || 'Önizleme',
        media_type: picked.mediaType,
        storage_path: '',
        thumbnail_path: null,
        duration_ms: Number(duration) || 1800,
        transition_type: transition,
        transition_duration_ms: Number(transitionMs) || 400,
        focal_x: focal.x,
        focal_y: focal.y,
        zoom_scale: Number(zoom) / 100 || 1,
        version: 1,
        published_at: null,
        status: 'draft',
        is_active: true,
        starts_at: null,
        ends_at: null,
        created_by: null,
        created_at: '',
        updated_at: '',
      };
    }
    return null;
  }, [isNew, row, picked, title, duration, transition, transitionMs, focal, zoom]);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View
          style={[
            styles.modalCard,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={styles.modalHead}>
            <AppText variant="h3">{isNew ? 'Yeni açılış içeriği' : 'İçeriği düzenle'}</AppText>
            <Pressable accessibilityRole="button" accessibilityLabel="Kapat" onPress={onClose}>
              <Ionicons name="close" size={22} color={theme.colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView style={styles.modalScroll} keyboardShouldPersistTaps="handled">
            {isNew && picked ? (
              <View style={styles.pickedRow}>
                <Ionicons
                  name={picked.mediaType === 'video' ? 'videocam' : picked.mediaType === 'lottie' ? 'musical-notes' : 'image'}
                  size={20}
                  color={theme.colors.primaryDeep}
                />
                <AppText variant="caption" numberOfLines={1} style={{ flex: 1 }}>
                  {picked.name}
                </AppText>
                {picked.size ? (
                  <AppText variant="caption" color="textTertiary">
                    {Math.round(picked.size / 1024)} KB
                  </AppText>
                ) : null}
              </View>
            ) : null}

            {previewRow ? (
              <View style={styles.previewRow}>
                {ASPECTS.map((aspect) => (
                  <View key={aspect.key} style={styles.previewCell}>
                    <SplashPreview
                      row={previewRow}
                      aspect={aspect}
                      localUri={isNew && picked ? picked.uri : null}
                    />
                    <AppText variant="caption" color="textTertiary" align="center">
                      {aspect.label}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : null}

            <TextField
              label="Başlık"
              value={title}
              onChangeText={setTitle}
              placeholder="Örn. Bayram açılışı"
              maxLength={120}
            />

            <View style={styles.fieldRow}>
              <View style={{ flex: 1 }}>
                <TextField
                  label="Gösterim (ms)"
                  value={duration}
                  onChangeText={setDuration}
                  keyboardType="number-pad"
                  placeholder="1800"
                />
              </View>
              <View style={{ flex: 1 }}>
                <TextField
                  label="Geçiş (ms)"
                  value={transitionMs}
                  onChangeText={setTransitionMs}
                  keyboardType="number-pad"
                  placeholder="400"
                />
              </View>
            </View>

            <AppText variant="caption" color="textSecondary">
              Çıkış animasyonu
            </AppText>
            <View style={styles.chipRow}>
              {TRANSITIONS.map((t) => (
                <Pressable
                  key={t.key}
                  accessibilityRole="button"
                  onPress={() => setTransition(t.key)}
                  style={[
                    styles.chip,
                    {
                      borderColor: transition === t.key ? theme.colors.primary : theme.colors.border,
                      backgroundColor:
                        transition === t.key ? theme.colors.primarySoft : theme.colors.surface,
                    },
                  ]}
                >
                  <AppText
                    variant="caption"
                    color={transition === t.key ? 'primaryDeep' : 'textSecondary'}
                  >
                    {t.label}
                  </AppText>
                </Pressable>
              ))}
            </View>

            <AppText variant="caption" color="textSecondary">
              Odak noktası{focalPreset ? ` · ${focalPreset.label}` : ''}
            </AppText>
            <View style={styles.focalGrid}>
              {FOCAL_PRESETS.map((p) => (
                <Pressable
                  key={p.key}
                  accessibilityRole="button"
                  accessibilityLabel={`Odak ${p.key}`}
                  onPress={() => setFocal({ x: p.x, y: p.y })}
                  style={[
                    styles.focalCell,
                    {
                      borderColor:
                        Math.abs(focal.x - p.x) < 0.01 && Math.abs(focal.y - p.y) < 0.01
                          ? theme.colors.primary
                          : theme.colors.border,
                      backgroundColor:
                        Math.abs(focal.x - p.x) < 0.01 && Math.abs(focal.y - p.y) < 0.01
                          ? theme.colors.primarySoft
                          : theme.colors.surfaceMuted,
                    },
                  ]}
                >
                  <AppText variant="body" color="textSecondary">
                    {p.label}
                  </AppText>
                </Pressable>
              ))}
            </View>

            <TextField
              label="Yakınlaştırma (%)"
              value={zoom}
              onChangeText={setZoom}
              keyboardType="number-pad"
              placeholder="100"
            />

            <View style={styles.fieldRow}>
              <View style={{ flex: 1 }}>
                <TextField
                  label="Başlangıç (opsiyonel)"
                  value={startsAt}
                  onChangeText={setStartsAt}
                  placeholder="YYYY-AA-GG SS:DD"
                  autoCapitalize="none"
                />
              </View>
              <View style={{ flex: 1 }}>
                <TextField
                  label="Bitiş (opsiyonel)"
                  value={endsAt}
                  onChangeText={setEndsAt}
                  placeholder="YYYY-AA-GG SS:DD"
                  autoCapitalize="none"
                />
              </View>
            </View>
            <AppText variant="caption" color="textTertiary">
              Tarih aralığı girilirse içerik yalnızca o dönemde gösterilir (bayram, kampanya).
            </AppText>
          </ScrollView>

          <View style={styles.modalActions}>
            <Button label="Vazgeç" variant="outline" onPress={onClose} />
            <Button
              label={isNew ? 'Taslak oluştur' : 'Kaydet'}
              loading={saving || (isNew && uploading)}
              onPress={() => void submit()}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Önizleme modalı
// ---------------------------------------------------------------------------

function PreviewModal({ row, onClose }: { row: SplashContentRow; onClose: () => void }) {
  const [aspectKey, setAspectKey] = useState<(typeof ASPECTS)[number]['key']>('iphone');
  const aspect = ASPECTS.find((a) => a.key === aspectKey) ?? ASPECTS[0];
  const { width } = useWindowDimensions();

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View
          style={[
            styles.modalCard,
            { backgroundColor: '#0B1020', borderColor: '#1B2440' },
          ]}
        >
          <View style={styles.modalHead}>
            <View>
              <AppText variant="h3" color="#FFFFFF">
                {row.title}
              </AppText>
              <AppText variant="caption" color="#8A94B8">
                v{row.version} · {row.duration_ms} ms ·{' '}
                {TRANSITIONS.find((t) => t.key === row.transition_type)?.label}
              </AppText>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Kapat" onPress={onClose}>
              <Ionicons name="close" size={22} color="#8A94B8" />
            </Pressable>
          </View>

          <View style={styles.previewRow}>
            <SplashPreview row={row} aspect={aspect} />
          </View>

          <View style={styles.chipRow}>
            {ASPECTS.map((a) => (
              <Pressable
                key={a.key}
                accessibilityRole="button"
                onPress={() => setAspectKey(a.key)}
                style={[
                  styles.chip,
                  {
                    borderColor: aspectKey === a.key ? '#6284FF' : '#1B2440',
                    backgroundColor: aspectKey === a.key ? '#16204A' : 'transparent',
                  },
                ]}
              >
                <AppText variant="caption" color={aspectKey === a.key ? '#BFD0FF' : '#8A94B8'}>
                  {a.label}
                </AppText>
              </Pressable>
            ))}
          </View>

          <AppText variant="caption" color="#8A94B8" align="center">
            Önizleme {Math.round(width * 0.4)} px genişlikte; odak noktası ve yakınlaştırma
            uygulanmıştır.
          </AppText>

          <View style={styles.modalActions}>
            <Button label="Kapat" variant="outline" onPress={onClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 40 },
  publishedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    flexWrap: 'wrap',
  },
  publishedMeta: { flex: 1, minWidth: 160, gap: 2 },
  list: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  rowMeta: { flex: 1, minWidth: 0, gap: 3 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowActions: { flexDirection: 'row', gap: 4 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumb: {
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0B1020',
    flexShrink: 0,
  },
  thumbVideo: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#10182E',
  },
  previewCenter: { alignItems: 'center', justifyContent: 'center', gap: 8 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4,8,20,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 720,
    maxHeight: '90%',
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    gap: 14,
  },
  modalHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  modalScroll: { flexGrow: 0 },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    paddingTop: 6,
  },
  pickedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(98,132,255,0.08)',
  },
  previewRow: {
    flexDirection: 'row',
    gap: 14,
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  previewCell: { alignItems: 'center', gap: 6, maxWidth: 300 },
  fieldRow: { flexDirection: 'row', gap: 10 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  focalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    maxWidth: 320,
  },
  focalCell: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
