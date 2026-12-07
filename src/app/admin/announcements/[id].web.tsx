import Ionicons from '@expo/vector-icons/Ionicons';
import * as DocumentPicker from 'expo-document-picker';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText, Badge, Button, IconButton, TextField } from '@/components/ui';
import {
  AdminPage,
  AdminSection,
  AdminToolbar,
  FilterChips,
  Pager,
} from '@/features/admin/components/AdminPage';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { ReasonDialog } from '@/features/admin/components/ReasonDialog';
import { StatCard, StatGrid } from '@/features/admin/components/StatCard';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import {
  useAdminMe,
  useArchiveRichAnnouncement,
  useDeleteRichAnnouncement,
  usePauseRichAnnouncement,
  usePinRichAnnouncement,
  usePublishRichAnnouncement,
  useRepushRichAnnouncement,
  useResumeRichAnnouncement,
  useRichAnnouncement,
  useRichAnnouncementLinkStats,
  useRichAnnouncementRecipients,
  useRichAudiencePreview,
  useRichAnnouncementRevision,
  useSaveRichAnnouncement,
} from '@/features/admin/hooks/use-admin';
import type {
  AnnouncementDetail,
  AnnouncementRecipient,
} from '@/features/admin/types';
import {
  ANNOUNCEMENT_TYPES,
  type AnnouncementBlock,
} from '@/features/announcements/announcement-types';
import {
  announcementMediaUrl,
  isSafeAnnouncementMediaUrl,
  isSafeAnnouncementUrl,
} from '@/features/announcements/announcement-utils';
import { AnnouncementContent } from '@/features/announcements/components/announcement-content';
import { uploadToR2 } from '@/features/media/r2-service';
import { useSession } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr } from '@/utils/date';
import { useRouter } from '@/utils/router';

const STATUS: Record<string, { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' | 'accent' }> = {
  draft: { label: 'Taslak', tone: 'neutral' },
  scheduled: { label: 'Zamanlandı', tone: 'warning' },
  published: { label: 'Yayında', tone: 'success' },
  paused: { label: 'Duraklatıldı', tone: 'accent' },
  archived: { label: 'Arşiv', tone: 'neutral' },
};

const AUDIENCE_TYPES: {
  key: string;
  label: string;
  needsValue: boolean;
  valueHint?: string;
}[] = [
  { key: 'all', label: 'Tüm kullanıcılar', needsValue: false },
  { key: 'user', label: 'Tek kullanıcı (UUID)', needsValue: true },
  { key: 'users', label: 'Seçili kullanıcılar (UUID listesi)', needsValue: true },
  { key: 'new', label: 'Yeni kayıt olanlar', needsValue: true, valueHint: 'ör. 7 (son N gün)' },
  { key: 'city', label: 'Şehir', needsValue: true, valueHint: 'İstanbul' },
  { key: 'district', label: 'İlçe', needsValue: true, valueHint: 'Kadıköy' },
  { key: 'country', label: 'Ülke kodu', needsValue: true, valueHint: 'TR' },
  { key: 'language', label: 'Dil', needsValue: true, valueHint: 'tr' },
  { key: 'role', label: 'Rol', needsValue: true, valueHint: 'moderator' },
  { key: 'verified', label: 'Doğrulanmış', needsValue: false },
  { key: 'premium', label: 'Premium', needsValue: false },
  { key: 'creators', label: 'İçerik üreticileri', needsValue: false },
  { key: 'sellers', label: 'Satıcılar', needsValue: false },
  { key: 'ios', label: 'iOS', needsValue: false },
  { key: 'android', label: 'Android', needsValue: false },
  { key: 'app_version', label: 'Uygulama sürümü', needsValue: true, valueHint: '1.4.2' },
];

type Tab = 'edit' | 'analytics' | 'recipients' | 'history';

const RECIPIENT_FILTERS = [
  { key: 'all', label: 'Tümü' },
  { key: 'not_opened', label: 'Açmayanlar' },
  { key: 'viewed', label: 'Görüntüleyenler' },
  { key: 'read', label: 'Okuyanlar' },
  { key: 'completed', label: 'Tamamlayanlar' },
  { key: 'clicked', label: 'Bağlantıya tıklayanlar' },
] as const;

function newParagraph(): AnnouncementBlock {
  return { type: 'paragraph', text: '' };
}

export default function AdminAnnouncementEditScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id ?? '';
  const isNew = id === 'new';

  const me = useAdminMe();
  const canManage = (me.data?.permissions ?? []).includes('announce.manage');
  const detail = useRichAnnouncement(isNew ? null : id);
  const announcement = detail.data;

  const [tab, setTab] = useState<Tab>('edit');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [type, setType] = useState('general');
  const [blocks, setBlocks] = useState<AnnouncementBlock[]>([newParagraph()]);
  const [coverImage, setCoverImage] = useState('');
  const [coverAlt, setCoverAlt] = useState('');
  const [audienceType, setAudienceType] = useState('all');
  const [audienceValue, setAudienceValue] = useState('');
  const [publishAt, setPublishAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [pinned, setPinned] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(true);
  const [pushTitle, setPushTitle] = useState('');
  const [pushBody, setPushBody] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionTarget, setActionTarget] = useState<{
    kind: 'pause' | 'resume' | 'archive' | 'delete' | 'repush' | 'pin';
    pinned?: boolean;
  } | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleAt, setScheduleAt] = useState('');

  const save = useSaveRichAnnouncement();
  const publish = usePublishRichAnnouncement();
  const pause = usePauseRichAnnouncement();
  const resume = useResumeRichAnnouncement();
  const archive = useArchiveRichAnnouncement();
  const remove = useDeleteRichAnnouncement();
  const pin = usePinRichAnnouncement();
  const repush = useRepushRichAnnouncement();
  const toast = useAdminToast();
  const session = useSession();
  const uid = session?.user?.id ?? null;

  const hydrated = useMemo(() => announcement?.id ?? null, [announcement?.id]);

  // Taslağı sunucudaki hâlden forma yükle (yalnızca detay geldikten sonra).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!announcement) return;
    setTitle(announcement.title ?? '');
    setSubtitle(announcement.subtitle ?? '');
    setType(announcement.type ?? 'general');
    setBlocks(
      Array.isArray(announcement.content) && announcement.content.length > 0
        ? (announcement.content as AnnouncementBlock[])
        : [newParagraph()],
    );
    setCoverImage(announcement.cover_image ?? '');
    setCoverAlt(announcement.cover_alt ?? '');
    setAudienceType(announcement.audience?.type ?? 'all');
    setAudienceValue(announcement.audience?.value ?? '');
    setPublishAt('');
    setExpiresAt(
      announcement.expires_at
        ? announcement.expires_at.slice(0, 16).replace('T', ' ')
        : '',
    );
    setPinned(announcement.pinned);
    setPushEnabled(announcement.push_enabled);
    setPushTitle(announcement.push_title ?? '');
    setPushBody(announcement.push_body ?? '');
    setReason('');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const audience = useMemo(
    () => ({
      type: audienceType,
      ...(audienceValue.trim() ? { value: audienceValue.trim() } : {}),
    }),
    [audienceType, audienceValue],
  );
  const audiencePreview = useRichAudiencePreview(audience);

  const updateBlock = (index: number, patch: Partial<AnnouncementBlock>) => {
    setBlocks((prev) => prev.map((b, i) => (i === index ? ({ ...b, ...patch } as AnnouncementBlock) : b)));
  };
  const removeBlock = (index: number) =>
    setBlocks((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));
  const moveBlock = (index: number, dir: -1 | 1) =>
    setBlocks((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  const addBlock = (type: AnnouncementBlock['type']) => {
    const block: AnnouncementBlock =
      type === 'heading'
        ? { type: 'heading', text: '', level: 2 }
        : type === 'quote'
          ? { type: 'quote', text: '' }
          : type === 'list'
            ? { type: 'list', ordered: false, items: [{ text: '' }] }
            : type === 'image'
              ? { type: 'image', src: '', size: 'medium' }
              : type === 'button'
                ? { type: 'button', label: '', url: '', style: 'primary' }
                : type === 'divider'
                  ? { type: 'divider' }
                  : newParagraph();
    setBlocks((prev) => [...prev, block]);
  };

  const [uploading, setUploading] = useState(false);
  const pickAnnouncementImage = async (forCover: boolean) => {
    if (!uid) {
      toast.error('Oturum bulunamadı.');
      return;
    }
    const result = await DocumentPicker.getDocumentAsync({
      type: ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'],
      copyToCacheDirectory: true,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    const ext = (asset.name?.split('.').pop() ?? 'jpg').toLowerCase();
    if (!['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
      toast.error('Yalnızca JPG, PNG, WebP veya GIF yükleyin.');
      return;
    }
    if ((asset.size ?? 0) > 8 * 1024 * 1024) {
      toast.error('Görsel 8 MB sınırını aşıyor.');
      return;
    }
    setUploading(true);
    try {
      const random = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const path = `${uid}/r2/ann-${random}.${ext === 'jpeg' ? 'jpg' : ext}`;
      const upload = await uploadToR2({
        bucket: 'announcement-media',
        path,
        uri: asset.uri,
        contentType: asset.mimeType ?? `image/${ext === 'jpg' ? 'jpeg' : ext}`,
      });
      if (!upload.ok) {
        toast.error('Görsel yüklenemedi.');
        return;
      }
      if (forCover) {
        setCoverImage(path);
        if (!coverAlt.trim()) setCoverAlt(asset.name ?? '');
      } else {
        // Son görsel bloğuna ekle ya da yeni blok aç.
        setBlocks((prev) => {
          const imageBlock: AnnouncementBlock = {
            type: 'image',
            src: path,
            size: 'medium',
          };
          const last = prev[prev.length - 1];
          if (last?.type === 'image' && !last.src) {
            return prev.map((b, i) => (i === prev.length - 1 ? imageBlock : b));
          }
          return [...prev, imageBlock];
        });
      }
    } finally {
      setUploading(false);
    }
  };

  const parseLocalDate = (value: string): string | null => {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const d = new Date(trimmed.replace(' ', 'T'));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };

  const payload = () => ({
    id: isNew ? null : id,
    title: title.trim(),
    subtitle: subtitle.trim() || null,
    type,
    content: blocks,
    coverImage: coverImage.trim() || null,
    coverAlt: coverAlt.trim() || null,
    audience,
    publishAt: parseLocalDate(publishAt),
    expiresAt: parseLocalDate(expiresAt),
    pinned,
    pushEnabled,
    pushTitle: pushTitle.trim() || null,
    pushBody: pushBody.trim() || null,
    reason: reason.trim() || null,
  });

  const validate = (): string | null => {
    if (title.trim().length < 3) return 'Başlık en az 3 karakter olmalı.';
    if (blocks.every((b) => b.type === 'divider')) return 'En az bir içerik bloğu ekleyin.';
    if (coverImage.trim() && !isSafeAnnouncementMediaUrl(coverImage.trim())) {
      return 'Kapak görseli geçerli bir adres veya depo yolu olmalı.';
    }
    if (audienceType !== 'all' && !audienceValue.trim() && audienceType !== 'verified' && audienceType !== 'premium' && audienceType !== 'creators' && audienceType !== 'sellers' && audienceType !== 'ios' && audienceType !== 'android') {
      return 'Bu hedef kitle için bir değer girin.';
    }
    return null;
  };

  const doSave = async (): Promise<AnnouncementDetail | null> => {
    const err = validate();
    if (err) {
      setError(err);
      return null;
    }
    setError(null);
    try {
      const saved = await save.mutateAsync(payload());
      toast.success(isNew ? 'Taslak oluşturuldu.' : 'Duyuru kaydedildi.');
      if (isNew && saved?.id) {
        router.replace(`/admin/announcements/${saved.id}` as never);
      }
      return saved ?? null;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Kaydedilemedi.');
      return null;
    }
  };

  const doPublish = async (at: string | null) => {
    setError(null);
    let targetId = isNew ? null : id;
    if (isNew || announcement?.status === 'draft') {
      const saved = await doSave();
      targetId = saved?.id ?? targetId;
    }
    if (!targetId) return;
    try {
      await publish.mutateAsync({ id: targetId, at, reason: reason.trim() || null });
      toast.success(at ? 'Yayın planlandı.' : 'Duyuru yayınlandı.');
      if (isNew) router.replace(`/admin/announcements/${targetId}` as never);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Yayınlanamadı.');
    }
  };

  const doAction = async (dialogReason: string) => {
    if (!actionTarget || isNew) return;
    const r = dialogReason.trim() || null;
    try {
      if (actionTarget.kind === 'pause') await pause.mutateAsync({ id, reason: r });
      else if (actionTarget.kind === 'resume') await resume.mutateAsync({ id, reason: r });
      else if (actionTarget.kind === 'archive') await archive.mutateAsync({ id, reason: dialogReason.trim() });
      else if (actionTarget.kind === 'delete') {
        await remove.mutateAsync({ id, reason: r });
        toast.success('Taslak silindi.');
        router.replace('/admin/announcements' as never);
        return;
      } else if (actionTarget.kind === 'repush') await repush.mutateAsync({ id, reason: dialogReason.trim() });
      else if (actionTarget.kind === 'pin')
        await pin.mutateAsync({ id, pinned: Boolean(actionTarget.pinned), reason: r });
      toast.success('İşlem tamamlandı.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'İşlem başarısız.');
    } finally {
      setActionTarget(null);
    }
  };

  const status = announcement?.status ?? 'draft';
  const editable = isNew || ['draft', 'scheduled'].includes(status) || status === 'published' || status === 'paused';
  const busy = save.isPending || publish.isPending;

  const subtitleText = isNew
    ? 'Yeni duyuru taslağı'
    : `${STATUS[status]?.label ?? status} · v${announcement?.version ?? 1}`;

  return (
    <AdminPage
      title={isNew ? 'Yeni Duyuru' : announcement?.title ?? 'Duyuru'}
      subtitle={subtitleText}
      refreshing={detail.isRefetching}
      onRefresh={() => void detail.refetch()}
      actions={
        <View style={styles.headerActions}>
          {!isNew ? (
            <FilterChips
              options={[
                { key: 'edit', label: 'Editör' },
                { key: 'analytics', label: 'Analitik' },
                { key: 'recipients', label: 'Alıcılar' },
                { key: 'history', label: 'Geçmiş' },
              ]}
              value={tab}
              onChange={setTab}
            />
          ) : null}
        </View>
      }
    >
      {isNew || tab === 'edit' ? (
        <>
          <View style={styles.editGrid}>
            <View style={styles.editMain}>
              <AdminSection title="İçerik" subtitle="Blok tabanlı zengin metin. `**kalın**`, `*italik*`, `[ad](url)` desteklenir.">
                <View style={{ gap: 10 }}>
                  <TextField
                    label="Başlık"
                    value={title}
                    onChangeText={setTitle}
                    placeholder="Duyuru başlığı"
                    maxLength={160}
                    editable={editable && canManage}
                  />
                  <TextField
                    label="Alt başlık (opsiyonel)"
                    value={subtitle}
                    onChangeText={setSubtitle}
                    placeholder="Kısa özet"
                    maxLength={300}
                    editable={editable && canManage}
                  />
                  <View style={{ gap: 5 }}>
                    <AppText variant="caption" color="textTertiary">Duyuru türü</AppText>
                    <View style={styles.chips}>
                      {ANNOUNCEMENT_TYPES.map((t) => {
                        const selected = t.key === type;
                        return (
                          <Pressable
                            key={t.key}
                            accessibilityRole="button"
                            disabled={!canManage}
                            onPress={() => setType(t.key)}
                            style={[
                              styles.chip,
                              {
                                borderColor: selected ? theme.colors.primary : theme.colors.border,
                                backgroundColor: selected ? theme.colors.primarySoft : 'transparent',
                              },
                            ]}
                          >
                            <AppText variant="caption" color={selected ? 'primaryDeep' : 'textSecondary'}>
                              {t.label}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {blocks.map((block, index) => (
                    <BlockEditor
                      key={index}
                      block={block}
                      index={index}
                      total={blocks.length}
                      disabled={!editable || !canManage}
                      onChange={(patch) => updateBlock(index, patch)}
                      onRemove={() => removeBlock(index)}
                      onMove={(dir) => moveBlock(index, dir)}
                      onPickImage={() => void pickAnnouncementImage(false)}
                      uploading={uploading}
                    />
                  ))}

                  <View style={styles.chips}>
                    {(
                      [
                        ['paragraph', 'Paragraf'],
                        ['heading', 'Başlık'],
                        ['list', 'Liste'],
                        ['quote', 'Alıntı'],
                        ['image', 'Görsel'],
                        ['button', 'Buton'],
                        ['divider', 'Ayraç'],
                      ] as const
                    ).map(([key, label]) => (
                      <Pressable
                        key={key}
                        accessibilityRole="button"
                        disabled={!editable || !canManage}
                        onPress={() => addBlock(key)}
                        style={[styles.chip, { borderColor: theme.colors.border }]}
                      >
                        <Ionicons name="add" size={13} color={theme.colors.textSecondary} />
                        <AppText variant="caption" color="textSecondary">{label}</AppText>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </AdminSection>

              <AdminSection title="Kapak görseli" subtitle="İsteğe bağlı; kartlarda küçük önizleme olarak kullanılır.">
                <View style={{ gap: 10 }}>
                  {coverImage ? (
                    <View style={[styles.coverPreview, { borderColor: theme.colors.border }]}>
                      <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                        {coverImage}
                      </AppText>
                      <Button
                        label="Kaldır"
                        size="sm"
                        variant="ghost"
                        fullWidth={false}
                        disabled={!canManage}
                        onPress={() => setCoverImage('')}
                      />
                    </View>
                  ) : null}
                  <View style={styles.rowGap}>
                    <Button
                      label={uploading ? 'Yükleniyor…' : 'Görsel yükle'}
                      size="sm"
                      variant="secondary"
                      fullWidth={false}
                      disabled={!canManage || uploading}
                      leftIcon={<Ionicons name="cloud-upload-outline" size={15} color={theme.colors.primaryDeep} />}
                      onPress={() => void pickAnnouncementImage(true)}
                    />
                    <View style={styles.flex}>
                      <TextField
                        label="veya URL / depo yolu"
                        value={coverImage}
                        onChangeText={setCoverImage}
                        placeholder="https://… veya <uid>/r2/dosya"
                        autoCapitalize="none"
                        editable={editable && canManage}
                      />
                    </View>
                  </View>
                  <TextField
                    label="Kapak açıklaması (erişilebilirlik)"
                    value={coverAlt}
                    onChangeText={setCoverAlt}
                    placeholder="Görseli açıklayan kısa metin"
                    maxLength={300}
                    editable={editable && canManage}
                  />
                </View>
              </AdminSection>
            </View>

            <View style={styles.editSide}>
              <AdminSection title="Hedef kitle" subtitle="Sunucu tarafında çözülür; alıcılar yayın anında materialize edilir.">
                <View style={{ gap: 8 }}>
                  <View style={styles.chips}>
                    {AUDIENCE_TYPES.map((item) => {
                      const selected = item.key === audienceType;
                      return (
                        <Pressable
                          key={item.key}
                          accessibilityRole="button"
                          disabled={!canManage}
                          onPress={() => {
                            setAudienceType(item.key);
                            setAudienceValue('');
                          }}
                          style={[
                            styles.chip,
                            {
                              borderColor: selected ? theme.colors.primary : theme.colors.border,
                              backgroundColor: selected ? theme.colors.primarySoft : 'transparent',
                            },
                          ]}
                        >
                          <AppText variant="caption" color={selected ? 'primaryDeep' : 'textSecondary'}>
                            {item.label}
                          </AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                  {AUDIENCE_TYPES.find((i) => i.key === audienceType)?.needsValue ? (
                    <TextField
                      label="Hedef değer"
                      value={audienceValue}
                      onChangeText={setAudienceValue}
                      placeholder={
                        AUDIENCE_TYPES.find((i) => i.key === audienceType)?.valueHint ?? ''
                      }
                      autoCapitalize="none"
                      editable={canManage}
                    />
                  ) : null}
                  <View style={[styles.previewBox, { backgroundColor: theme.colors.surfaceMuted }]}>
                    <Ionicons name="people-outline" size={15} color={theme.colors.primary} />
                    <AppText variant="caption" color="textSecondary">
                      {audiencePreview.isLoading
                        ? 'Hedef kitle hesaplanıyor…'
                        : audiencePreview.data
                          ? `${audiencePreview.data.count.toLocaleString('tr-TR')} kullanıcı${audiencePreview.data.capped ? ' (üst sınır)' : ''}`
                          : 'Hedef kitle seçin'}
                    </AppText>
                  </View>
                  {announcement && ['published', 'paused'].includes(status) ? (
                    <AppText variant="caption" color="textTertiary">
                      Yayınlanmış duyuruda hedef kitle değiştirilemez.
                    </AppText>
                  ) : null}
                </View>
              </AdminSection>

              <AdminSection title="Yayın ve bildirim" subtitle="Push isteğe bağlıdır; duyuru kaydı her durumda oluşturulur.">
                <View style={{ gap: 10 }}>
                  <View style={styles.chips}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setPinned((v) => !v)}
                      disabled={!canManage}
                      style={[
                        styles.chip,
                        {
                          borderColor: pinned ? theme.colors.primary : theme.colors.border,
                          backgroundColor: pinned ? theme.colors.primarySoft : 'transparent',
                        },
                      ]}
                    >
                      <Ionicons name="pin" size={13} color={pinned ? theme.colors.primaryDeep : theme.colors.textSecondary} />
                      <AppText variant="caption" color={pinned ? 'primaryDeep' : 'textSecondary'}>
                        Sabitle
                      </AppText>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setPushEnabled((v) => !v)}
                      disabled={!canManage}
                      style={[
                        styles.chip,
                        {
                          borderColor: pushEnabled ? theme.colors.primary : theme.colors.border,
                          backgroundColor: pushEnabled ? theme.colors.primarySoft : 'transparent',
                        },
                      ]}
                    >
                      <Ionicons
                        name={pushEnabled ? 'notifications' : 'notifications-off-outline'}
                        size={13}
                        color={pushEnabled ? theme.colors.primaryDeep : theme.colors.textSecondary}
                      />
                      <AppText variant="caption" color={pushEnabled ? 'primaryDeep' : 'textSecondary'}>
                        Push bildirimi
                      </AppText>
                    </Pressable>
                  </View>
                  {pushEnabled ? (
                    <>
                      <TextField
                        label="Push başlığı (boşsa duyuru başlığı)"
                        value={pushTitle}
                        onChangeText={setPushTitle}
                        placeholder={title || 'Bildirim başlığı'}
                        maxLength={160}
                        editable={canManage}
                      />
                      <TextField
                        label="Push metni (boşsa alt başlık/özet)"
                        value={pushBody}
                        onChangeText={setPushBody}
                        placeholder="Kısa bildirim metni"
                        maxLength={400}
                        multiline
                        editable={canManage}
                      />
                    </>
                  ) : null}
                  <TextField
                    label="Bitiş tarihi (opsiyonel)"
                    value={expiresAt}
                    onChangeText={setExpiresAt}
                    placeholder="YYYY-MM-DD HH:MM"
                    hint="Bu tarihten sonra duyuru listeden düşer."
                    autoCapitalize="none"
                    editable={canManage}
                  />
                  <TextField
                    label="İşlem gerekçesi (opsiyonel)"
                    value={reason}
                    onChangeText={setReason}
                    placeholder="Değişiklik nedeni"
                    maxLength={400}
                    editable={canManage}
                  />
                </View>
              </AdminSection>

              {error ? (
                <View style={[styles.errorBar, { backgroundColor: theme.colors.dangerSoft }]}>
                  <Ionicons name="alert-circle-outline" size={16} color={theme.colors.danger} />
                  <AppText variant="caption" color="danger" style={styles.flex}>
                    {error}
                  </AppText>
                </View>
              ) : null}

              <View style={styles.actionBar}>
                <Button
                  label={save.isPending ? 'Kaydediliyor…' : 'Taslak olarak kaydet'}
                  size="sm"
                  variant="secondary"
                  fullWidth={false}
                  disabled={!canManage || busy || (!editable && !isNew)}
                  onPress={() => void doSave()}
                />
                <Button
                  label={publish.isPending ? 'Yayınlanıyor…' : 'Hemen yayınla'}
                  size="sm"
                  variant="primary"
                  fullWidth={false}
                  disabled={!canManage || busy || !editable}
                  leftIcon={<Ionicons name="megaphone-outline" size={15} color={theme.colors.onPrimary} />}
                  onPress={() => void doPublish(null)}
                />
                <Button
                  label="Zamanla"
                  size="sm"
                  variant="outline"
                  fullWidth={false}
                  disabled={!canManage || busy || !editable}
                  onPress={() => {
                    setScheduleAt(
                      publishAt ||
                        new Date(Date.now() + 3600_000).toISOString().slice(0, 16).replace('T', ' '),
                    );
                    setScheduleOpen(true);
                  }}
                />
                <Button
                  label={preview ? 'Önizlemeyi kapat' : 'Mobil önizleme'}
                  size="sm"
                  variant="ghost"
                  fullWidth={false}
                  onPress={() => setPreview((v) => !v)}
                />
              </View>
            </View>
          </View>

          {preview ? (
            <AdminSection title="Mobil önizleme" subtitle="Duyuru detay ekranının yaklaşık görünümü.">
              <View style={[styles.phone, { backgroundColor: theme.colors.background, borderColor: theme.colors.border }]}>
                <View style={{ gap: 4, paddingBottom: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.divider }}>
                  <AppText variant="overline" color="textTertiary">
                    {TYPE_LABELS[type] ?? type} · {announcement?.created_by_name ?? 'Siz'}
                  </AppText>
                  <AppText variant="h3">{title || 'Başlık'}</AppText>
                  {subtitle ? (
                    <AppText variant="body" color="textSecondary">{subtitle}</AppText>
                  ) : null}
                </View>
                {coverImage ? (
                  <AppText variant="caption" color="textTertiary">
                    [Kapak: {announcementMediaUrl(coverImage) ?? coverImage}]
                  </AppText>
                ) : null}
                <AnnouncementContent
                  blocks={blocks}
                  onLinkPress={(url) => {
                    if (url.startsWith('/')) {
                      toast.info?.('Uygulama içi bağlantı mobilde açılır.');
                    } else {
                      window.open(url, '_blank', 'noopener,noreferrer');
                    }
                  }}
                />
              </View>
            </AdminSection>
          ) : null}
        </>
      ) : null}

      {!isNew && tab === 'analytics' && announcement ? (
        <AnalyticsTab announcement={announcement} />
      ) : null}
      {!isNew && tab === 'recipients' ? (
        <RecipientsTab id={id} />
      ) : null}
      {!isNew && tab === 'history' ? (
        <HistoryTab id={id} announcement={announcement} />
      ) : null}

      {!isNew ? (
        <View style={styles.statusBar}>
          <Badge label={STATUS[status]?.label ?? status} tone={STATUS[status]?.tone ?? 'neutral'} />
          {announcement?.published_at ? (
            <AppText variant="caption" color="textTertiary">
              Yayın: {formatDateTimeTr(announcement.published_at)}
            </AppText>
          ) : null}
          {status === 'published' ? (
            <Button
              label={announcement?.pinned ? 'Sabitlemeyi kaldır' : 'Sabitle'}
              size="sm"
              variant="ghost"
              fullWidth={false}
              disabled={!canManage}
              onPress={() =>
                setActionTarget({ kind: 'pin', pinned: !announcement?.pinned })
              }
            />
          ) : null}
          {status === 'published' ? (
            <Button
              label="Duraklat"
              size="sm"
              variant="outline"
              fullWidth={false}
              disabled={!canManage}
              onPress={() => setActionTarget({ kind: 'pause' })}
            />
          ) : null}
          {status === 'paused' ? (
            <Button
              label="Yeniden yayınla"
              size="sm"
              variant="outline"
              fullWidth={false}
              disabled={!canManage}
              onPress={() => setActionTarget({ kind: 'resume' })}
            />
          ) : null}
          {status === 'published' ? (
            <Button
              label="Tekrar push gönder"
              size="sm"
              variant="outline"
              fullWidth={false}
              disabled={!canManage}
              onPress={() => setActionTarget({ kind: 'repush' })}
            />
          ) : null}
          {status !== 'archived' ? (
            <Button
              label="Arşivle"
              size="sm"
              variant="outline"
              fullWidth={false}
              disabled={!canManage}
              onPress={() => setActionTarget({ kind: 'archive' })}
            />
          ) : null}
          {['draft', 'scheduled'].includes(status) ? (
            <Button
              label="Sil"
              size="sm"
              variant="ghost"
              fullWidth={false}
              disabled={!canManage}
              onPress={() => setActionTarget({ kind: 'delete' })}
            />
          ) : null}
        </View>
      ) : null}

      <ReasonDialog
        visible={Boolean(actionTarget)}
        title={
          actionTarget?.kind === 'archive'
            ? 'Duyuruyu arşivle'
            : actionTarget?.kind === 'delete'
              ? 'Taslağı sil'
              : actionTarget?.kind === 'repush'
                ? 'Tekrar bildirim gönder'
                : 'İşlem gerekçesi'
        }
        description={
          actionTarget?.kind === 'archive'
            ? 'Duyuru kullanıcılardan kaldırılır; kayıt ve istatistikler korunur.'
            : actionTarget?.kind === 'repush'
              ? 'Tüm alıcılara (gizleyenler hariç) yeni bir push bildirimi kuyruğa alınır.'
              : actionTarget?.kind === 'delete'
                ? 'Yalnızca taslak ve zamanlanmış duyurular silinebilir.'
                : 'İşlem denetim kaydına yazılır.'
        }
        confirmLabel="Onayla"
        destructive={actionTarget?.kind === 'archive' || actionTarget?.kind === 'delete'}
        requireReason={actionTarget?.kind === 'archive' || actionTarget?.kind === 'repush'}
        loading={pause.isPending || resume.isPending || archive.isPending || remove.isPending || pin.isPending || repush.isPending}
        onCancel={() => setActionTarget(null)}
        onConfirm={(input) => void doAction(input.reason)}
      />

      {scheduleOpen ? (
        <ScheduleDialog
          value={scheduleAt}
          onChange={setScheduleAt}
          loading={publish.isPending || save.isPending}
          onCancel={() => setScheduleOpen(false)}
          onConfirm={() => {
            setScheduleOpen(false);
            void doPublish(parseLocalDate(scheduleAt));
          }}
        />
      ) : null}
    </AdminPage>
  );
}

// ---------------------------------------------------------------------------
// Blok editörü
// ---------------------------------------------------------------------------

function BlockEditor({
  block,
  index,
  total,
  disabled,
  onChange,
  onRemove,
  onMove,
  onPickImage,
  uploading,
}: {
  block: AnnouncementBlock;
  index: number;
  total: number;
  disabled: boolean;
  onChange: (patch: Partial<AnnouncementBlock>) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onPickImage: () => void;
  uploading: boolean;
}) {
  const { theme } = useTheme();
  const title =
    block.type === 'heading'
      ? `Başlık (${block.level ?? 2})`
      : block.type === 'paragraph'
        ? 'Paragraf'
        : block.type === 'quote'
          ? 'Alıntı'
          : block.type === 'list'
            ? block.ordered
              ? 'Numaralı liste'
              : 'Madde listesi'
            : block.type === 'image'
              ? 'Görsel'
              : block.type === 'button'
                ? 'Buton'
                : 'Ayraç';

  return (
    <View
      style={[
        styles.blockCard,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <View style={[styles.blockHead, { borderColor: theme.colors.divider }]}>
        <AppText variant="overline" color="textTertiary">
          {index + 1} · {title}
        </AppText>
        <View style={styles.rowGap}>
          <IconButton accessibilityLabel="Yukarı taşı" name="chevron-up" size={15} disabled={disabled || index === 0} onPress={() => onMove(-1)} />
          <IconButton accessibilityLabel="Aşağı taşı" name="chevron-down" size={15} disabled={disabled || index === total - 1} onPress={() => onMove(1)} />
          <IconButton accessibilityLabel="Bloğu sil" name="trash-outline" size={15} disabled={disabled} onPress={onRemove} />
        </View>
      </View>
      <View style={{ gap: 8 }}>
        {block.type === 'paragraph' || block.type === 'quote' || block.type === 'heading' ? (
          <>
            {block.type === 'heading' ? (
              <View style={styles.chips}>
                {([2, 3] as const).map((level) => (
                  <Pressable
                    key={level}
                    accessibilityRole="button"
                    disabled={disabled}
                    onPress={() => onChange({ level } as Partial<AnnouncementBlock>)}
                    style={[
                      styles.chip,
                      {
                        borderColor: (block.level ?? 2) === level ? theme.colors.primary : theme.colors.border,
                        backgroundColor: (block.level ?? 2) === level ? theme.colors.primarySoft : 'transparent',
                      },
                    ]}
                  >
                    <AppText variant="caption" color={(block.level ?? 2) === level ? 'primaryDeep' : 'textSecondary'}>
                      H{level}
                    </AppText>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <TextField
              value={block.text}
              onChangeText={(text) => onChange({ text } as Partial<AnnouncementBlock>)}
              placeholder={
                block.type === 'heading'
                  ? 'Bölüm başlığı'
                  : block.type === 'quote'
                    ? 'Alıntı metni'
                    : 'Paragraf metni — **kalın**, *italik*, [ad](url)'
              }
              multiline
              editable={!disabled}
            />
          </>
        ) : null}

        {block.type === 'list' ? (
          <View style={{ gap: 8 }}>
            <View style={styles.chips}>
              <Pressable
                accessibilityRole="button"
                disabled={disabled}
                onPress={() => onChange({ ordered: !block.ordered } as Partial<AnnouncementBlock>)}
                style={[styles.chip, { borderColor: theme.colors.border }]}
              >
                <AppText variant="caption" color="textSecondary">
                  {block.ordered ? 'Numaralı' : 'Madde'}
                </AppText>
              </Pressable>
            </View>
            {block.items.map((item, itemIndex) => (
              <View key={itemIndex} style={styles.rowGap}>
                <View style={styles.flex}>
                  <TextField
                    value={item.text}
                    onChangeText={(text) =>
                      onChange({
                        items: block.items.map((it, i) => (i === itemIndex ? { text } : it)),
                      } as Partial<AnnouncementBlock>)
                    }
                    placeholder={`Madde ${itemIndex + 1}`}
                    editable={!disabled}
                  />
                </View>
                <IconButton
                  accessibilityLabel="Maddeyi sil"
                  name="close"
                  size={15}
                  disabled={disabled || block.items.length <= 1}
                  onPress={() =>
                    onChange({
                      items: block.items.filter((_, i) => i !== itemIndex),
                    } as Partial<AnnouncementBlock>)
                  }
                />
              </View>
            ))}
            <Button
              label="Madde ekle"
              size="sm"
              variant="ghost"
              fullWidth={false}
              disabled={disabled || block.items.length >= 50}
              onPress={() =>
                onChange({
                  items: [...block.items, { text: '' }],
                } as Partial<AnnouncementBlock>)
              }
            />
          </View>
        ) : null}

        {block.type === 'image' ? (
          <View style={{ gap: 8 }}>
            <View style={styles.rowGap}>
              <Button
                label={uploading ? 'Yükleniyor…' : 'Görsel yükle'}
                size="sm"
                variant="secondary"
                fullWidth={false}
                disabled={disabled || uploading}
                onPress={onPickImage}
              />
              <View style={styles.flex}>
                <TextField
                  value={block.src}
                  onChangeText={(src) => onChange({ src } as Partial<AnnouncementBlock>)}
                  placeholder="veya <uid>/r2/dosya / https://…"
                  autoCapitalize="none"
                  editable={!disabled}
                />
              </View>
            </View>
            {block.src ? (
              <AppText
                variant="caption"
                color={isSafeAnnouncementMediaUrl(block.src) ? 'success' : 'danger'}
              >
                {isSafeAnnouncementMediaUrl(block.src) ? 'Geçerli medya adresi' : 'Geçersiz adres — https:// veya <uid>/r2/ biçimi bekleniyor'}
              </AppText>
            ) : null}
            <View style={styles.rowGap}>
              <View style={styles.flex}>
                <TextField
                  value={block.alt ?? ''}
                  onChangeText={(alt) => onChange({ alt } as Partial<AnnouncementBlock>)}
                  placeholder="Açıklama (opsiyonel)"
                  maxLength={300}
                  editable={!disabled}
                />
              </View>
              <View style={styles.flex}>
                <TextField
                  value={block.caption ?? ''}
                  onChangeText={(caption) => onChange({ caption } as Partial<AnnouncementBlock>)}
                  placeholder="Başlık (opsiyonel)"
                  maxLength={500}
                  editable={!disabled}
                />
              </View>
            </View>
            <View style={styles.chips}>
              {(['small', 'medium', 'large'] as const).map((size) => (
                <Pressable
                  key={size}
                  accessibilityRole="button"
                  disabled={disabled}
                  onPress={() => onChange({ size } as Partial<AnnouncementBlock>)}
                  style={[
                    styles.chip,
                    {
                      borderColor: (block.size ?? 'medium') === size ? theme.colors.primary : theme.colors.border,
                      backgroundColor: (block.size ?? 'medium') === size ? theme.colors.primarySoft : 'transparent',
                    },
                  ]}
                >
                  <AppText variant="caption" color={(block.size ?? 'medium') === size ? 'primaryDeep' : 'textSecondary'}>
                    {size === 'small' ? 'Küçük' : size === 'medium' ? 'Orta' : 'Büyük'}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {block.type === 'button' ? (
          <View style={{ gap: 8 }}>
            <View style={styles.rowGap}>
              <View style={styles.flex}>
                <TextField
                  value={block.label}
                  onChangeText={(label) => onChange({ label } as Partial<AnnouncementBlock>)}
                  placeholder="Buton etiketi"
                  maxLength={120}
                  editable={!disabled}
                />
              </View>
              <View style={styles.flex}>
                <TextField
                  value={block.url}
                  onChangeText={(url) => onChange({ url } as Partial<AnnouncementBlock>)}
                  placeholder="https://… veya /route"
                  autoCapitalize="none"
                  editable={!disabled}
                />
              </View>
            </View>
            {block.url ? (
              <AppText
                variant="caption"
                color={isSafeAnnouncementUrl(block.url) ? 'success' : 'danger'}
              >
                {isSafeAnnouncementUrl(block.url)
                  ? 'Geçerli bağlantı'
                  : 'Geçersiz — https://, mailto: veya / ile başlayan uygulama içi yol bekleniyor'}
              </AppText>
            ) : null}
            <View style={styles.chips}>
              {(['primary', 'secondary', 'outline'] as const).map((style) => (
                <Pressable
                  key={style}
                  accessibilityRole="button"
                  disabled={disabled}
                  onPress={() => onChange({ style } as Partial<AnnouncementBlock>)}
                  style={[
                    styles.chip,
                    {
                      borderColor: (block.style ?? 'primary') === style ? theme.colors.primary : theme.colors.border,
                      backgroundColor: (block.style ?? 'primary') === style ? theme.colors.primarySoft : 'transparent',
                    },
                  ]}
                >
                  <AppText variant="caption" color={(block.style ?? 'primary') === style ? 'primaryDeep' : 'textSecondary'}>
                    {style === 'primary' ? 'Birincil' : style === 'secondary' ? 'İkincil' : 'Çerçeveli'}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {block.type === 'divider' ? (
          <AppText variant="caption" color="textTertiary">
            Metinleri ayıran yatay çizgi.
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Zamanlama iletişim kutusu
// ---------------------------------------------------------------------------

function ScheduleDialog({
  value,
  onChange,
  loading,
  onCancel,
  onConfirm,
}: {
  value: string;
  onChange: (v: string) => void;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.modalRoot}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]} onPress={onCancel} />
      <View style={[styles.panel, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
        <View style={{ padding: 16, gap: 10 }}>
          <AppText variant="h3">Yayın zamanını planla</AppText>
          <AppText variant="caption" color="textSecondary">
            Duyuru bu tarihte otomatik yayınlanır; hedef kitle ve push o anda işlenir.
          </AppText>
          <TextField
            label="Yayın zamanı"
            value={value}
            onChangeText={onChange}
            placeholder="YYYY-MM-DD HH:MM"
            autoCapitalize="none"
          />
          <View style={styles.rowGap}>
            <Button label="Vazgeç" size="sm" variant="ghost" fullWidth={false} onPress={onCancel} />
            <Button label={loading ? 'Planlanıyor…' : 'Planla'} size="sm" variant="primary" fullWidth={false} loading={loading} onPress={onConfirm} />
          </View>
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Analitik sekmesi
// ---------------------------------------------------------------------------

function AnalyticsTab({ announcement }: { announcement: AnnouncementDetail }) {
  const { theme } = useTheme();
  const links = useRichAnnouncementLinkStats(announcement.id);
  const stats = announcement.stats;
  const push = announcement.push;

  const pct = (part: number) =>
    stats.recipients > 0 ? `%${Math.round((part / stats.recipients) * 100)}` : '—';

  return (
    <>
      <StatGrid>
        <StatCard label="Hedeflenen" value={stats.recipients.toLocaleString('tr-TR')} icon="people-outline" />
        <StatCard label="Görüntüleyen" value={`${stats.viewed.toLocaleString('tr-TR')} (${pct(stats.viewed)})`} icon="eye-outline" tone="primary" />
        <StatCard label="Okuyan" value={`${stats.read.toLocaleString('tr-TR')} (${pct(stats.read)})`} icon="checkmark-done-outline" tone="success" />
        <StatCard label="Tamamlayan" value={`${stats.completed.toLocaleString('tr-TR')} (${pct(stats.completed)})`} icon="flag-outline" tone="accent" />
        <StatCard label="Bağlantıya tıklayan" value={`${stats.clicked_users.toLocaleString('tr-TR')} kullanıcı · ${stats.click_events} tıklama`} icon="link-outline" tone="warning" />
        <StatCard label="Favorilere ekleyen" value={String(stats.favorites)} icon="bookmark-outline" />
      </StatGrid>

      <AdminSection title="Push teslimatı" subtitle="Bildirim kuyruğu ve cihaz teslimat durumları.">
        <View style={styles.chips}>
          <Badge label={`${push.notifications} bildirim`} tone="neutral" />
          <Badge label={`${push.pending} bekliyor`} tone="warning" />
          <Badge label={`${push.sent} gönderildi`} tone="accent" />
          <Badge label={`${push.delivered} teslim`} tone="success" />
          <Badge label={`${push.failed} başarısız`} tone={push.failed > 0 ? 'danger' : 'neutral'} />
          <Badge label={`${push.suppressed} bastırıldı`} tone="neutral" />
        </View>
      </AdminSection>

      <AdminSection title="Bağlantı istatistikleri" subtitle="Tıklanan her bağlantının toplam ve tekil kullanıcı sayısı.">
        {links.isLoading ? (
          <ActivityIndicator color={theme.colors.primary} />
        ) : (links.data?.items ?? []).length === 0 ? (
          <AppText variant="body" color="textSecondary">
            Henüz bağlantı tıklaması yok.
          </AppText>
        ) : (
          <View style={{ gap: 8 }}>
            {(links.data?.items ?? []).map((item) => (
              <View
                key={item.url}
                style={[styles.linkRow, { borderColor: theme.colors.divider }]}
              >
                <AppText variant="caption" style={{ flex: 1 }} numberOfLines={1}>
                  {item.url}
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  {item.clicks} tıklama · {item.users} kullanıcı
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {formatDateTimeTr(item.last_click)}
                </AppText>
              </View>
            ))}
          </View>
        )}
      </AdminSection>
    </>
  );
}

// ---------------------------------------------------------------------------
// Alıcılar sekmesi
// ---------------------------------------------------------------------------

function RecipientsTab({ id }: { id: string }) {
  const { theme } = useTheme();
  const [filter, setFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const recipients = useRichAnnouncementRecipients({
    id,
    filter,
    query,
    limit: 50,
    offset,
  });

  const columns: Column<AnnouncementRecipient>[] = [
    {
      key: 'user',
      label: 'Kullanıcı',
      width: 1.8,
      render: (row) => (
        <View style={{ gap: 1, minWidth: 0 }}>
          <AppText variant="caption" style={{ fontWeight: '700' }} numberOfLines={1}>
            {row.display_name ||
              [row.first_name, row.last_name].filter(Boolean).join(' ') ||
              row.username ||
              'Kullanıcı'}
          </AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {row.username ? `@${row.username}` : row.user_id.slice(0, 8)}
          </AppText>
        </View>
      ),
    },
    {
      key: 'viewed',
      label: 'Görüntüleme',
      width: 1,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {row.viewed_at ? formatDateTimeTr(row.viewed_at) : '—'}
        </AppText>
      ),
    },
    {
      key: 'read',
      label: 'Okuma',
      width: 1,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {row.read_at ? formatDateTimeTr(row.read_at) : '—'}
        </AppText>
      ),
    },
    {
      key: 'completed',
      label: 'Tamamlama',
      width: 1,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {row.completed_at ? formatDateTimeTr(row.completed_at) : '—'}
        </AppText>
      ),
    },
    {
      key: 'links',
      label: 'Tıklanan bağlantılar',
      width: 1.6,
      hideOnMobile: true,
      render: (row) =>
        row.clicked_links.length === 0 ? (
          <AppText variant="caption" color="textTertiary">—</AppText>
        ) : (
          <View style={{ gap: 2 }}>
            {row.clicked_links.slice(0, 3).map((url) => (
              <AppText key={url} variant="caption" color="primaryDeep" numberOfLines={1}>
                {url}
              </AppText>
            ))}
            {row.clicked_links.length > 3 ? (
              <AppText variant="caption" color="textTertiary">
                +{row.clicked_links.length - 3} bağlantı
              </AppText>
            ) : null}
          </View>
        ),
    },
    {
      key: 'push',
      label: 'Push',
      width: 0.8,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {row.push_status ?? '—'}
        </AppText>
      ),
    },
  ];

  return (
    <>
      <AdminToolbar>
        <View
          style={[
            styles.searchWrap,
            { borderColor: theme.colors.border, backgroundColor: theme.colors.inputBackground },
          ]}
        >
          <Ionicons name="search" size={15} color={theme.colors.textTertiary} />
          <TextInput
            value={query}
            onChangeText={(value) => {
              setQuery(value);
              setOffset(0);
            }}
            placeholder="Kullanıcı adı veya ad ara…"
            placeholderTextColor={theme.colors.textTertiary}
            style={[styles.searchInput, { color: theme.colors.text }]}
          />
        </View>
      </AdminToolbar>
      <FilterChips
        options={RECIPIENT_FILTERS.map((f) => ({ key: f.key, label: f.label }))}
        value={filter}
        onChange={(value) => {
          setFilter(value);
          setOffset(0);
        }}
      />
      <DataTable
        columns={columns}
        rows={recipients.data?.items ?? []}
        keyExtractor={(row) => row.user_id}
        loading={recipients.isLoading}
        empty={
          <View style={[styles.empty, { borderColor: theme.colors.border }]}>
            <AppText variant="body" color="textSecondary">
              Bu filtreye uyan alıcı yok.
            </AppText>
          </View>
        }
      />
      {recipients.data ? (
        <Pager
          total={recipients.data.total}
          limit={recipients.data.limit}
          offset={recipients.data.offset}
          onChange={setOffset}
        />
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Geçmiş sekmesi
// ---------------------------------------------------------------------------

function HistoryTab({
  id,
  announcement,
}: {
  id: string;
  announcement: AnnouncementDetail | undefined;
}) {
  const { theme } = useTheme();
  const revisions = announcement?.revisions ?? [];
  const [selected, setSelected] = useState<number | null>(null);
  const revision = useRichAnnouncementRevision(id, selected);

  return (
    <>
      <AdminSection
        title="Sürüm geçmişi"
        subtitle="Yayınlanmış duyurudaki her düzenleme, değişiklik öncesi hâlin anlık görüntüsünü saklar."
      >
        {revisions.length === 0 ? (
          <AppText variant="body" color="textSecondary">
            Henüz sürüm kaydı yok. Yayınlanmış duyuru düzenlendiğinde burada listelenir.
          </AppText>
        ) : (
          <View style={{ gap: 8 }}>
            {revisions.map((rev) => (
              <Pressable
                key={rev.version}
                accessibilityRole="button"
                onPress={() => setSelected(selected === rev.version ? null : rev.version)}
                style={[styles.revRow, { borderColor: theme.colors.divider }]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="caption" style={{ fontWeight: '700' }}>
                    v{rev.version} → v{rev.version + 1}
                  </AppText>
                  <AppText variant="caption" color="textTertiary">
                    {formatDateTimeTr(rev.created_at)}
                    {rev.created_by_name ? ` · ${rev.created_by_name}` : ''}
                  </AppText>
                  {rev.change_note ? (
                    <AppText variant="caption" color="textSecondary">
                      {rev.change_note}
                    </AppText>
                  ) : null}
                </View>
                <Ionicons
                  name={selected === rev.version ? 'chevron-up' : 'chevron-down'}
                  size={15}
                  color={theme.colors.textTertiary}
                />
              </Pressable>
            ))}
          </View>
        )}
        {selected !== null ? (
          <View style={[styles.snapshot, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted }]}>
            {revision.isLoading ? (
              <ActivityIndicator color={theme.colors.primary} />
            ) : revision.data ? (
              <>
                <AppText variant="overline" color="textTertiary">
                  v{revision.data.version} anlık görüntüsü
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  Başlık: {String(revision.data.snapshot.title ?? '—')}
                </AppText>
                <AppText variant="caption" color="textSecondary" numberOfLines={3}>
                  Alt başlık: {String(revision.data.snapshot.subtitle ?? '—')}
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  Blok sayısı: {Array.isArray(revision.data.snapshot.content) ? revision.data.snapshot.content.length : 0}
                </AppText>
                {revision.data.change_note ? (
                  <AppText variant="caption" color="textTertiary">
                    Not: {revision.data.change_note}
                  </AppText>
                ) : null}
              </>
            ) : (
              <AppText variant="caption" color="textTertiary">
                Sürüm yüklenemedi.
              </AppText>
            )}
          </View>
        ) : null}
      </AdminSection>
    </>
  );
}

const TYPE_LABELS = Object.fromEntries(ANNOUNCEMENT_TYPES.map((t) => [t.key, t.label]));

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  editGrid: { flexDirection: 'row', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap' },
  editMain: { flex: 2, minWidth: 320, gap: 14 },
  editSide: { flex: 1, minWidth: 280, maxWidth: 420, gap: 14 },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
  },
  coverPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  blockCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  blockHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  errorBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  actionBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  phone: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    padding: 18,
    maxWidth: 420,
    gap: 14,
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    paddingVertical: 10,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    flex: 1,
  },
  searchInput: { flex: 1, paddingVertical: 9, fontSize: 14 },
  empty: {
    alignItems: 'center',
    gap: 8,
    paddingVertical: 36,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  revRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  snapshot: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 12,
    gap: 6,
  },
  modalRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 50,
  },
  panel: {
    width: '92%',
    maxWidth: 460,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
});
