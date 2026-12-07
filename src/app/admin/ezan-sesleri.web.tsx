import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, View } from 'react-native';

import { AppText, Badge, Button, Card, TextField } from '@/components/ui';
import {
  AdminPage,
  AdminSection,
  AdminToolbar,
  FilterChips,
} from '@/features/admin/components/AdminPage';
import { ReasonDialog } from '@/features/admin/components/ReasonDialog';
import { StatCard, StatGrid } from '@/features/admin/components/StatCard';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { useAdminMe } from '@/features/admin/hooks/use-admin';
import {
  usePrayerAudioList,
  usePrayerAudioMutations,
  usePrayerOverview,
} from '@/features/admin/hooks/use-admin-prayer';
import {
  audioMimeForExt,
  extractAudioFromVideo,
  savePrayerAudio,
  extOfName,
  formatBytes,
  formatDuration,
  prayerAudioPublicUrl,
  sniffMediaKind,
  uploadPrayerAudio,
  uploadPrayerVideoArchive,
  type PrayerAdminAudio,
} from '@/features/admin/services/prayer-admin-service';
import { AdminAccessDenied, AdminQueryState } from '@/features/explore/admin/AdminExploreShared';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

type TabKey = 'kutuphane' | 'ayarlar' | 'api';

const RIGHTS_LABEL: Record<PrayerAdminAudio['rights_status'], string> = {
  platform: 'Platform kaydı',
  licensed: 'Lisanslı',
  pending: 'İzin bekliyor',
  restricted: 'Kısıtlı',
};

const RIGHTS_TONE: Record<PrayerAdminAudio['rights_status'], 'success' | 'accent' | 'warning' | 'danger'> = {
  platform: 'success',
  licensed: 'accent',
  pending: 'warning',
  restricted: 'danger',
};

const AUDIO_ACCEPT = '.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac,.mp4,.mov,.m4v,.webm,.mkv';

export default function AdminPrayerScreen() {
  const toast = useAdminToast();
  const me = useAdminMe();
  const permissions = me.data?.permissions ?? [];
  const canView = permissions.includes('prayer.view');
  const canManage = permissions.includes('prayer.manage');
  const [tab, setTab] = useState<TabKey>('kutuphane');

  const overview = usePrayerOverview();
  const audio = usePrayerAudioList();
  const mutations = usePrayerAudioMutations();

  return (
    <AdminPage
      title="Ezan Sesleri"
      subtitle="Namaz vakitleri ses kütüphanesi: yükleme, video→ses çıkarımı, varsayılan seçim ve AlAdhan API sağlığı."
      refreshing={overview.isRefetching || audio.isRefetching}
      onRefresh={() => {
        void overview.refetch();
        void audio.refetch();
      }}
    >
      {me.isLoading ? (
        <View style={{ gap: 10 }}>
          <Skeletonish />
        </View>
      ) : !canView ? (
        <AdminAccessDenied message="Ezan yönetimi için prayer.view izni gerekir." />
      ) : (
        <View style={{ gap: 14 }}>
          {overview.data ? <OverviewStats data={overview.data} /> : null}
          <FilterChips
            options={[
              { key: 'kutuphane', label: 'Ses kütüphanesi' },
              { key: 'ayarlar', label: 'Sistem ayarları' },
              { key: 'api', label: 'API sağlığı' },
            ]}
            value={tab}
            onChange={setTab}
          />
          <AdminQueryState
            loading={audio.isLoading}
            error={audio.isError ? audio.error.message : null}
            onRetry={() => void audio.refetch()}
          >
            {tab === 'kutuphane' ? (
              <LibraryTab
                items={audio.data?.items ?? []}
                canManage={canManage}
                maxMb={overview.data?.settings.max_upload_mb ?? 50}
                allowVideo={overview.data?.settings.allow_video_upload ?? true}
                maxDuration={overview.data?.settings.max_duration_sec ?? 1800}
                mutations={mutations}
                toast={toast}
              />
            ) : null}
            {tab === 'ayarlar' && overview.data ? (
              <SettingsTab
                settings={overview.data.settings}
                canManage={canManage}
                sounds={audio.data?.items ?? []}
                mutations={mutations}
                toast={toast}
              />
            ) : null}
            {tab === 'api' && overview.data ? (
              <ApiTab data={overview.data} />
            ) : null}
          </AdminQueryState>
        </View>
      )}
    </AdminPage>
  );
}

function Skeletonish() {
  return <View style={{ height: 120, borderRadius: 14, backgroundColor: 'rgba(128,128,128,0.12)' }} />;
}

// ---------------------------------------------------------------------------
// Genel bakış kartları
// ---------------------------------------------------------------------------

function OverviewStats({ data }: { data: NonNullable<ReturnType<typeof usePrayerOverview>['data']> }) {
  return (
    <StatGrid>
      <StatCard
        label="Toplam ses"
        value={String(data.audio.total)}
        icon="musical-notes-outline"
        hint={`${data.audio.active} aktif · ${data.audio.pending_rights} izin bekliyor`}
      />
      <StatCard
        label="Varsayılan ses"
        value={data.settings.default_sound?.title ?? '—'}
        icon="checkmark-circle-outline"
        tone="success"
        hint="Yeni ve tercihsiz kullanıcılar bunu kullanır"
      />
      <StatCard
        label="Özel ses seçen"
        value={String(data.audio.users_custom)}
        icon="person-outline"
        hint="Kendi sesini belirleyen kullanıcı"
      />
      <StatCard
        label="AlAdhan istekleri"
        value={String(data.api.requests_24h)}
        icon="cloud-outline"
        tone={data.api.errors_24h > 0 ? 'warning' : 'primary'}
        hint={`${data.api.errors_24h} hata · ${data.api.cache_rows} önbellek kaydı`}
      />
    </StatGrid>
  );
}

// ---------------------------------------------------------------------------
// Kütüphane sekmesi: yükleme + tablo
// ---------------------------------------------------------------------------

type UploadState = {
  file: File | null;
  title: string;
  description: string;
  rights: PrayerAdminAudio['rights_status'];
  licenseNote: string;
};

function LibraryTab({
  items,
  canManage,
  maxMb,
  allowVideo,
  maxDuration,
  mutations,
  toast,
}: {
  items: PrayerAdminAudio[];
  canManage: boolean;
  maxMb: number;
  allowVideo: boolean;
  maxDuration: number;
  mutations: ReturnType<typeof usePrayerAudioMutations>;
  toast: ReturnType<typeof useAdminToast>;
}) {
  const { theme } = useTheme();
  const fileInput = useRef<HTMLInputElement | null>(null);
  const [upload, setUpload] = useState<UploadState>({
    file: null,
    title: '',
    description: '',
    rights: 'platform',
    licenseNote: '',
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PrayerAdminAudio | null>(null);
  const [defaultTarget, setDefaultTarget] = useState<PrayerAdminAudio | null>(null);
  const [editTarget, setEditTarget] = useState<PrayerAdminAudio | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);

  const pickFile = () => {
    if (Platform.OS !== 'web') return;
    if (!fileInput.current) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = AUDIO_ACCEPT;
      input.onchange = () => {
        const file = input.files?.[0];
        if (file) {
          setUpload((u) => ({
            ...u,
            file,
            title: u.title || file.name.replace(/\.[^.]+$/, ''),
          }));
        }
        input.value = '';
      };
      fileInput.current = input;
    }
    fileInput.current.click();
  };

  const submitUpload = async () => {
    const { file, title, description, rights, licenseNote } = upload;
    if (!file) {
      toast.error('Önce bir ses veya video dosyası seçin.');
      return;
    }
    if (title.trim().length < 2) {
      toast.error('Ses için en az 2 karakterlik bir ad girin.');
      return;
    }
    const ext = extOfName(file.name);
    const kind = await sniffMediaKind(file);
    if (kind === 'unknown') {
      toast.error('Dosya türü tanınamadı. MP3, M4A, WAV, OGG, FLAC veya video (MP4/MOV/WEBM/MKV) yükleyin.');
      return;
    }
    // Video: net video işareti; belirsiz MP4 konteyneri ses-benzeri
    // uzantıdaysa (m4a) özgün dosya korunur, değilse ses çıkarılır.
    const isVideo = kind === 'video' || (kind === 'ambiguous' && !AUDIO_LIKE_EXT.has(ext));
    if (isVideo && !allowVideo) {
      toast.error('Video yükleme sistem ayarlarından kapalı.');
      return;
    }
    if (file.size > maxMb * 1024 * 1024) {
      toast.error(`Dosya ${maxMb} MB sınırını aşıyor (${formatBytes(file.size)}).`);
      return;
    }

    setBusy('upload');
    try {
      let storagePath: string;
      let sourceKind: 'audio' | 'video' = 'audio';
      let sourcePath: string | null = null;
      let durationSec: number | null = null;
      let mime: string;
      let audioBlob: Blob = file;
      let audioExt = ext;

      if (isVideo) {
        // Video (ve belirsiz MP4): ses akışını çıkar → WAV.
        const extracted = await extractAudioFromVideo(file as File);
        if (!extracted.ok) {
          toast.error(extracted.error.message);
          return;
        }
        audioBlob = extracted.data.wav;
        audioExt = 'wav';
        durationSec = extracted.data.durationSec;
        mime = 'audio/wav';
        sourceKind = 'video';
        // Orijinal videoyu arşivle (hata sessiz geçilir).
        const archived = await uploadPrayerVideoArchive(file, ext || 'mp4');
        if (archived.ok) sourcePath = archived.data.path;
      } else {
        mime = audioMimeForExt(ext);
        // Doğrudan ses: süreyi <audio> ile probe et (decodeAudioData bazı
        // codec'leri çözemeyebilir; çalma testi yine de tarayıcıya kalır).
        durationSec = await probeDuration(file).catch(() => null);
      }

      if (durationSec != null && durationSec > maxDuration) {
        toast.error(`Ses ${Math.round(maxDuration / 60)} dakikayı aşıyor (${formatDuration(durationSec)}).`);
        return;
      }

      const uploaded = await uploadPrayerAudio(audioBlob, audioExt);
      if (!uploaded.ok) {
        toast.error(uploaded.error.message);
        return;
      }
      storagePath = uploaded.data.path;

      const saved = await savePrayerAudio({
        title: title.trim(),
        description: description.trim() || null,
        storage_path: storagePath,
        source_kind: sourceKind,
        source_path: sourcePath,
        duration_sec: durationSec != null ? Math.round(durationSec * 100) / 100 : null,
        size_bytes: audioBlob.size,
        mime,
        rights_status: rights,
        license_note: licenseNote.trim() || null,
        is_active: rights !== 'pending',
      });
      if (!saved.ok) {
        toast.error(saved.error.message);
        return;
      }
      toast.success(`"${title.trim()}" kütüphaneye eklendi.`);
      setUpload({ file: null, title: '', description: '', rights: 'platform', licenseNote: '' });
    } finally {
      setBusy(null);
    }
  };

  const preview = async (row: PrayerAdminAudio) => {
    if (Platform.OS !== 'web') return;
    haptics.tap();
    if (previewing === row.id) {
      setPreviewing(null);
      return;
    }
    setPreviewing(row.id);
    try {
      const url = prayerAudioPublicUrl(row.storage_path);
      const audioEl = new Audio(url);
      audioEl.onended = () => setPreviewing(null);
      audioEl.onerror = () => {
        setPreviewing(null);
        toast.error('Ses çalınamadı.');
      };
      await audioEl.play();
    } catch {
      setPreviewing(null);
      toast.error('Tarayıcı sesi oynatamadı.');
    }
  };

  const columns = useMemo<Column<PrayerAdminAudio>[]>(
    () => [
      {
        key: 'title',
        label: 'Ses',
        render: (row) => (
          <View style={{ gap: 2, maxWidth: 260 }}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {row.title}
              {row.is_default ? ' ★' : ''}
              {row.bundled_file ? ' 🔔' : ''}
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {row.source_kind === 'video' ? 'Video→ses · ' : ''}
              {formatDuration(row.duration_sec)} · {formatBytes(row.size_bytes)}
              {row.bundled_file ? ` · bildirim: ${row.bundled_file}` : ''}
            </AppText>
          </View>
        ),
      },
      {
        key: 'rights',
        label: 'Haklar',
        hideOnMobile: true,
        render: (row) => (
          <Badge label={RIGHTS_LABEL[row.rights_status]} tone={RIGHTS_TONE[row.rights_status]} />
        ),
      },
      {
        key: 'users',
        label: 'Kullanıcı',
        align: 'right',
        hideOnMobile: true,
        render: (row) => <AppText variant="body">{row.user_count}</AppText>,
      },
      {
        key: 'active',
        label: 'Durum',
        render: (row) =>
          canManage ? (
            <Switch
              value={row.is_active}
              disabled={busy != null}
              onValueChange={(next) => {
                void mutations.save
                  .mutateAsync({
                    id: row.id,
                    title: row.title,
                    description: row.description,
                    sort_order: row.sort_order,
                    is_active: next,
                    rights_status: row.rights_status,
                    license_note: row.license_note,
                  })
                  .then(() => toast.success(next ? 'Ses etkinleştirildi.' : 'Ses pasifleştirildi.'))
                  .catch((e) => toast.error(e?.message ?? 'Güncellenemedi.'));
              }}
              trackColor={{ true: theme.colors.primary, false: theme.colors.border }}
            />
          ) : (
            <Badge label={row.is_active ? 'Aktif' : 'Pasif'} tone={row.is_active ? 'success' : 'danger'} />
          ),
      },
      {
        key: 'actions',
        label: '',
        align: 'right',
        render: (row) => (
          <View style={{ flexDirection: 'row', gap: 4 }}>
            <IconBtn
              icon={previewing === row.id ? 'stop' : 'play'}
              label="Önizle"
              onPress={() => void preview(row)}
            />
            {canManage ? (
              <>
                <IconBtn icon="create-outline" label="Düzenle" onPress={() => setEditTarget(row)} />
                {!row.is_default ? (
                  <IconBtn
                    icon="star-outline"
                    label="Varsayılan yap"
                    onPress={() => setDefaultTarget(row)}
                  />
                ) : null}
                {!row.is_default ? (
                  <IconBtn
                    icon="trash-outline"
                    label="Sil"
                    danger
                    onPress={() => setDeleteTarget(row)}
                  />
                ) : null}
              </>
            ) : null}
          </View>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canManage, busy, previewing, mutations, theme],
  );

  return (
    <View style={{ gap: 14 }}>
      {canManage ? (
        <AdminSection title="Yeni ses yükle" subtitle="Ses dosyası veya video; video yüklerseniz ses akışı otomatik çıkarılır.">
          <Card style={{ gap: 10 }}>
            <AdminToolbar>
              <Button
                label={upload.file ? upload.file.name : 'Dosya seç'}
                variant="outline"
                size="sm"
                fullWidth={false}
                leftIcon={<Ionicons name="cloud-upload-outline" size={14} color={theme.colors.text} />}
                onPress={pickFile}
              />
              {upload.file ? (
                <AppText variant="caption" color="textTertiary">
                  {formatBytes(upload.file.size)}
                </AppText>
              ) : null}
            </AdminToolbar>
            <TextField
              label="Görünen ad"
              value={upload.title}
              onChangeText={(t) => setUpload((u) => ({ ...u, title: t }))}
              placeholder="Örn. Geleneksel Ezan"
            />
            <TextField
              label="Açıklama (isteğe bağlı)"
              value={upload.description}
              onChangeText={(t) => setUpload((u) => ({ ...u, description: t }))}
              placeholder="Kısa açıklama"
            />
            <AdminToolbar>
              <View style={{ flex: 1, gap: 4 }}>
                <AppText variant="caption" color="textTertiary">Kullanım hakkı</AppText>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  {(['platform', 'licensed', 'pending'] as const).map((r) => (
                    <Pressable
                      key={r}
                      onPress={() => setUpload((u) => ({ ...u, rights: r }))}
                      style={[
                        styles.chip,
                        {
                          borderColor: upload.rights === r ? theme.colors.primary : theme.colors.border,
                          backgroundColor: upload.rights === r ? theme.colors.primarySoft : 'transparent',
                        },
                      ]}
                    >
                      <AppText variant="caption" color={upload.rights === r ? 'primaryDeep' : 'textSecondary'}>
                        {RIGHTS_LABEL[r]}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </View>
            </AdminToolbar>
            {upload.rights === 'licensed' ? (
              <TextField
                label="Lisans notu"
                value={upload.licenseNote}
                onChangeText={(t) => setUpload((u) => ({ ...u, licenseNote: t }))}
                placeholder="Kaynak ve izin bilgisi"
              />
            ) : null}
            <Button
              label={busy === 'upload' ? 'Yükleniyor…' : 'Kütüphaneye ekle'}
              loading={busy === 'upload'}
              disabled={!upload.file}
              onPress={() => void submitUpload()}
            />
            <AppText variant="caption" color="textTertiary">
              Desteklenen sesler: MP3, M4A, AAC, WAV, OGG, OPUS, FLAC. Videolar:{' '}
              MP4, MOV, M4V, WEBM, MKV (ses akışı çıkarılır, orijinal arşivlenir).
              İzin doğrulanmamış kayıtlar kullanıcıya gösterilmez.
            </AppText>
          </Card>
        </AdminSection>
      ) : null}

      <AdminSection
        title="Ses kütüphanesi"
        subtitle={`${items.length} kayıt · varsayılan yalnızca aktif ve hakları doğrulanmış ses olabilir`}
      >
        <DataTable
          columns={columns}
          rows={items}
          keyExtractor={(row) => row.id}
          loading={false}
          empty={
            <View style={{ padding: 24, alignItems: 'center' }}>
              <AppText variant="body" color="textSecondary">
                Henüz ses eklenmedi.
              </AppText>
            </View>
          }
        />
      </AdminSection>

      <ReasonDialog
        visible={deleteTarget != null}
        title="Sesi sil"
        description={`"${deleteTarget?.title ?? ''}" kalıcı olarak silinecek. Kullanıcı tercihlerindeki referanslar temizlenir.`}
        confirmLabel="Sil"
        destructive
        loading={mutations.remove.isPending}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async ({ reason }) => {
          if (!deleteTarget) return;
          try {
            await mutations.remove.mutateAsync({ id: deleteTarget.id, reason });
            toast.success('Ses silindi.');
            setDeleteTarget(null);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Silinemedi.');
          }
        }}
      />

      <ReasonDialog
        visible={defaultTarget != null}
        title="Varsayılan ezan sesi"
        description={`"${defaultTarget?.title ?? ''}" tüm tercihsiz kullanıcılar için varsayılan olur. Kendi sesi olan kullanıcılar etkilenmez.`}
        confirmLabel="Varsayılan yap"
        loading={mutations.setDefault.isPending}
        onCancel={() => setDefaultTarget(null)}
        onConfirm={async ({ reason }) => {
          if (!defaultTarget) return;
          try {
            await mutations.setDefault.mutateAsync({ id: defaultTarget.id, reason });
            toast.success('Varsayılan ses güncellendi.');
            setDefaultTarget(null);
          } catch (e) {
            toast.error(e instanceof Error ? e.message : 'Değiştirilemedi.');
          }
        }}
      />

      {editTarget ? (
        <EditDialog
          row={editTarget}
          canManage={canManage}
          saving={mutations.save.isPending}
          onClose={() => setEditTarget(null)}
          onSave={async (input) => {
            await mutations.save.mutateAsync(input);
            toast.success('Ses güncellendi.');
            setEditTarget(null);
          }}
        />
      ) : null}
    </View>
  );
}

const AUDIO_LIKE_EXT = new Set(['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac']);

async function probeDuration(file: File | Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(audio.duration) ? audio.duration : null);
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    audio.src = url;
  });
}

function IconBtn({
  icon,
  label,
  onPress,
  danger = false,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
  danger?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconBtn,
        {
          backgroundColor: pressed ? theme.colors.surfaceMuted : theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <Ionicons name={icon} size={15} color={danger ? theme.colors.danger : theme.colors.textSecondary} />
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Düzenleme diyaloğu
// ---------------------------------------------------------------------------

function EditDialog({
  row,
  canManage,
  saving,
  onClose,
  onSave,
}: {
  row: PrayerAdminAudio;
  canManage: boolean;
  saving: boolean;
  onClose: () => void;
  onSave: (input: Parameters<typeof savePrayerAudio>[0]) => Promise<void>;
}) {
  const { theme } = useTheme();
  const [title, setTitle] = useState(row.title);
  const [description, setDescription] = useState(row.description ?? '');
  const [sortOrder, setSortOrder] = useState(String(row.sort_order));
  const [active, setActive] = useState(row.is_active);
  const [rights, setRights] = useState<PrayerAdminAudio['rights_status']>(row.rights_status);
  const [licenseNote, setLicenseNote] = useState(row.license_note ?? '');
  const [bundledFile, setBundledFile] = useState(row.bundled_file ?? '');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (title.trim().length < 2) {
      setError('Ad en az 2 karakter olmalı.');
      return;
    }
    const sort = Number(sortOrder);
    if (!Number.isInteger(sort) || sort < 0 || sort > 100000) {
      setError('Sıralama 0-100000 arası tam sayı olmalı.');
      return;
    }
    setError(null);
    try {
      await onSave({
        id: row.id,
        title: title.trim(),
        description: description.trim() || null,
        sort_order: sort,
        is_active: active,
        rights_status: rights,
        license_note: licenseNote.trim() || null,
        bundled_file: bundledFile.trim() || null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Kaydedilemedi.');
    }
  };

  return (
    <View style={[styles.dialogBackdrop, { backgroundColor: theme.colors.overlay }]}>
      <View style={[styles.dialog, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
        <AppText variant="h3">Sesi düzenle</AppText>
        <AppText variant="caption" color="textTertiary">
          {row.source_kind === 'video' ? 'Video kaynağından çıkarılan ses' : 'Ses dosyası'} · {formatDuration(row.duration_sec)}
        </AppText>
        <TextField label="Görünen ad" value={title} onChangeText={setTitle} />
        <TextField label="Açıklama" value={description} onChangeText={setDescription} />
        <TextField label="Sıralama" value={sortOrder} onChangeText={setSortOrder} keyboardType="number-pad" />
        <View style={styles.switchRow}>
          <AppText variant="body" style={{ flex: 1 }}>Aktif</AppText>
          <Switch value={active} onValueChange={setActive} disabled={!canManage} trackColor={{ true: theme.colors.primary, false: theme.colors.border }} />
        </View>
        <View style={{ gap: 4 }}>
          <AppText variant="caption" color="textTertiary">Kullanım hakkı</AppText>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {(['platform', 'licensed', 'pending', 'restricted'] as const).map((r) => (
              <Pressable
                key={r}
                disabled={!canManage}
                onPress={() => setRights(r)}
                style={[
                  styles.chip,
                  {
                    borderColor: rights === r ? theme.colors.primary : theme.colors.border,
                    backgroundColor: rights === r ? theme.colors.primarySoft : 'transparent',
                  },
                ]}
              >
                <AppText variant="caption" color={rights === r ? 'primaryDeep' : 'textSecondary'}>
                  {RIGHTS_LABEL[r]}
                </AppText>
              </Pressable>
            ))}
          </View>
        </View>
        <TextField label="Lisans notu" value={licenseNote} onChangeText={setLicenseNote} />
        <View style={{ gap: 4 }}>
          <TextField
            label="Bildirimde çalacak paket sesi (opsiyonel)"
            value={bundledFile}
            onChangeText={setBundledFile}
            placeholder="örn. ezan_v1.wav"
            autoCapitalize="none"
          />
          <AppText variant="caption" color="textTertiary">
            Yalnızca uygulama paketine eklenen dosya adları bildirim sesi olabilir
            (assets/sounds + app.config sounds dizisi, yeni sürüm gerekir).
            Boşsa ses yalnızca uygulama içinden dinlenir.
          </AppText>
        </View>
        {error ? (
          <AppText variant="caption" color="danger">{error}</AppText>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
          <Button label="Vazgeç" variant="ghost" size="sm" fullWidth={false} onPress={onClose} />
          <Button label="Kaydet" size="sm" fullWidth={false} loading={saving} onPress={() => void submit()} />
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sistem ayarları sekmesi
// ---------------------------------------------------------------------------

function SettingsTab({
  settings,
  canManage,
  sounds,
  mutations,
  toast,
}: {
  settings: NonNullable<ReturnType<typeof usePrayerOverview>['data']>['settings'];
  canManage: boolean;
  sounds: PrayerAdminAudio[];
  mutations: ReturnType<typeof usePrayerAudioMutations>;
  toast: ReturnType<typeof useAdminToast>;
}) {
  const { theme } = useTheme();
  const [method, setMethod] = useState(String(settings.api_method));
  const [maxMb, setMaxMb] = useState(String(settings.max_upload_mb));
  const [maxDur, setMaxDur] = useState(String(settings.max_duration_sec));
  const [allowVideo, setAllowVideo] = useState(settings.allow_video_upload);
  const [notify, setNotify] = useState(settings.notify_enabled);
  const [dialog, setDialog] = useState(false);

  const eligible = sounds.filter((s) => s.is_active && s.rights_status !== 'pending' && s.rights_status !== 'restricted');

  const save = (reason: string) => {
    mutations.setSettings.mutate(
      {
        input: {
          api_method: Number(method) || 13,
          max_upload_mb: Number(maxMb) || 50,
          max_duration_sec: Number(maxDur) || 1800,
          allow_video_upload: allowVideo,
          notify_enabled: notify,
        },
        reason,
      },
      {
        onSuccess: () => {
          toast.success('Ezan ayarları kaydedildi.');
          setDialog(false);
        },
        onError: (e) => toast.error(e?.message ?? 'Kaydedilemedi.'),
      },
    );
  };

  return (
    <View style={{ gap: 14 }}>
      <AdminSection
        title="Genel ayarlar"
        subtitle="AlAdhan hesaplama yöntemi (13 = Diyanet), yükleme sınırları ve sistem bildirim anahtarı."
      >
        <Card style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TextField label="Hesaplama yöntemi" value={method} onChangeText={setMethod} keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <TextField label="Maks. dosya (MB)" value={maxMb} onChangeText={setMaxMb} keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <TextField label="Maks. süre (sn)" value={maxDur} onChangeText={setMaxDur} keyboardType="number-pad" />
            </View>
          </View>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <AppText variant="body">Video yüklemeye izin ver</AppText>
              <AppText variant="caption" color="textTertiary">Kapatılırsa yalnızca ses dosyaları kabul edilir.</AppText>
            </View>
            <Switch value={allowVideo} onValueChange={setAllowVideo} disabled={!canManage} trackColor={{ true: theme.colors.primary, false: theme.colors.border }} />
          </View>
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <AppText variant="body">Ezan bildirimleri (sistem)</AppText>
              <AppText variant="caption" color="textTertiary">
                Kapatılırsa tüm kullanıcıların ezan bildirimleri durur; tercihler silinmez.
              </AppText>
            </View>
            <Switch value={notify} onValueChange={setNotify} disabled={!canManage} trackColor={{ true: theme.colors.primary, false: theme.colors.border }} />
          </View>
          {canManage ? (
            <Button label="Ayarları kaydet" onPress={() => setDialog(true)} fullWidth={false} />
          ) : null}
        </Card>
      </AdminSection>

      <AdminSection
        title="Varsayılan ezan sesi"
        subtitle="Yeni ve tercihsiz kullanıcılar bu sesi kullanır. Değişiklikler kütüphane sekmesindeki ★ eylemiyle de yapılır."
      >
        <Card style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="musical-notes-outline" size={20} color={theme.colors.primaryDeep} />
            <AppText variant="bodyStrong" style={{ flex: 1 }}>
              {settings.default_sound?.title ?? 'Varsayılan seçilmedi'}
            </AppText>
            {settings.default_sound ? <Badge label="Varsayılan" tone="success" /> : null}
          </View>
          <AppText variant="caption" color="textTertiary">
            Uygun ses sayısı: {eligible.length}. Varsayılan yapılamayan (pasif veya izinsiz) sesler
            listede görünmez.
          </AppText>
        </Card>
      </AdminSection>

      <ReasonDialog
        visible={dialog}
        title="Ezan ayarlarını kaydet"
        description="Bu değişiklik tüm kullanıcıları etkiler; lütfen gerekçe yazın."
        confirmLabel="Kaydet"
        loading={mutations.setSettings.isPending}
        onCancel={() => setDialog(false)}
        onConfirm={async ({ reason }) => {
          save(reason);
        }}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// API sağlığı sekmesi
// ---------------------------------------------------------------------------

function ApiTab({ data }: { data: NonNullable<ReturnType<typeof usePrayerOverview>['data']> }) {
  return (
    <View style={{ gap: 14 }}>
      <StatGrid>
        <StatCard label="Önbellek kaydı" value={String(data.api.cache_rows)} icon="albums-outline" />
        <StatCard label="Önbellek isabeti" value={String(data.api.cache_hits)} icon="checkmark-done-outline" tone="success" />
        <StatCard label="Son 24s istek" value={String(data.api.requests_24h)} icon="cloud-outline" />
        <StatCard
          label="Son 24s hata"
          value={String(data.api.errors_24h)}
          icon="alert-circle-outline"
          tone={data.api.errors_24h > 0 ? 'danger' : 'success'}
          hint={data.api.last_error ?? undefined}
        />
      </StatGrid>
      <AdminSection title="Son API kayıtları" subtitle="prayer_api_log — AlAdhan çağrıları ve hatalar">
        <Card padding={0}>
          {data.recent_log.length === 0 ? (
            <View style={{ padding: 20, alignItems: 'center' }}>
              <AppText variant="body" color="textSecondary">Henüz API kaydı yok.</AppText>
            </View>
          ) : (
            data.recent_log.map((log, i) => (
              <View key={log.id}>
                {i > 0 ? <View style={[styles.divider, { backgroundColor: 'rgba(128,128,128,0.15)' }]} /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 9 }}>
                  <Ionicons
                    name={log.ok ? 'checkmark-circle-outline' : 'close-circle-outline'}
                    size={16}
                    color={log.ok ? '#22c55e' : '#ef4444'}
                  />
                  <AppText variant="body" style={{ flex: 1 }} numberOfLines={1}>
                    {log.fn}
                    {log.detail ? ` · ${log.detail}` : ''}
                  </AppText>
                  <AppText variant="caption" color="textTertiary">
                    {log.latency_ms != null ? `${log.latency_ms}ms · ` : ''}
                    {formatDateTimeTr(log.created_at)}
                  </AppText>
                </View>
              </View>
            ))
          )}
        </Card>
      </AdminSection>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  dialogBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    zIndex: 50,
  },
  dialog: {
    width: '100%',
    maxWidth: 460,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 10,
  },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 14 },
});
