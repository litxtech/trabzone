import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { AppText, Badge, Button, IconButton, TextField } from '@/components/ui';
import { AdminPage, AdminSection } from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { StatCard } from '@/features/admin/components/StatCard';
import {
  useAdminMe,
  useSettingSet,
  useSettings,
} from '@/features/admin/hooks/use-admin';
import { APP_STORE_URL, PLAY_STORE_URL } from '@/features/navigation/drawer-menu';
import type {
  CampaignStatus,
  UpdateCampaign,
  UpdateCampaignInput,
  UserSegment,
} from '@/features/updates/types';
import {
  useAdminDeleteUpdateCampaign,
  useAdminNotifyOutdatedUsers,
  useAdminResetUpdateCampaignInteractions,
  useAdminSaveUpdateCampaign,
  useAdminSetUpdateCampaignStatus,
  useAdminUpdateCampaigns,
  useReleaseNotesDraft,
} from '@/features/updates/use-updates';
import { getCurrentAppVersion } from '@/features/updates/version-utils';
import { errorMessage } from '@/services/errors';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

const RELEASE_SETTING_KEY = 'app.release';

/** `app.release` ayar değerini { version, notes } biçimine indirger. */
function parseReleaseSetting(value: unknown): { version: string; notes: string[] } {
  if (typeof value !== 'object' || value === null) return { version: '', notes: [] };
  const record = value as { version?: unknown; notes?: unknown };
  const version = typeof record.version === 'string' ? record.version.trim() : '';
  const notes = Array.isArray(record.notes)
    ? record.notes.filter((note): note is string => typeof note === 'string')
    : [];
  return { version, notes };
}

export default function AdminUpdatesScreen() {
  const { theme } = useTheme();
  const toast = useAdminToast();
  const campaignsQuery = useAdminUpdateCampaigns();
  const saveMutation = useAdminSaveUpdateCampaign();
  const setStatusMutation = useAdminSetUpdateCampaignStatus();
  const deleteMutation = useAdminDeleteUpdateCampaign();
  const resetInteractionsMutation = useAdminResetUpdateCampaignInteractions();
  const notifyOutdatedMutation = useAdminNotifyOutdatedUsers();

  const me = useAdminMe();
  const canManageSettings = (me.data?.permissions ?? []).includes('settings.manage');
  const settingsQuery = useSettings();
  const settingSetMutation = useSettingSet();

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<UpdateCampaign | null>(null);

  // Form State
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [targetVersion, setTargetVersion] = useState('');
  const [minVersion, setMinVersion] = useState('');
  const [platform, setPlatform] = useState<'all' | 'ios' | 'android'>('all');
  const [userSegment, setUserSegment] = useState<UserSegment>('all');
  const [isForced, setIsForced] = useState(false);
  const [actionLabel, setActionLabel] = useState('Güncelle');
  const [postponeHours, setPostponeHours] = useState('24');
  const [iosUrl, setIosUrl] = useState(APP_STORE_URL);
  const [androidUrl, setAndroidUrl] = useState(PLAY_STORE_URL);
  const [status, setStatus] = useState<CampaignStatus>('published');

  // Sürüm kartı (app.release) düzenleyici durumu
  const [releaseEditorOpen, setReleaseEditorOpen] = useState(false);
  const [releaseVersion, setReleaseVersion] = useState('');
  const [releaseNotes, setReleaseNotes] = useState<string[]>([]);
  const [releaseReason, setReleaseReason] = useState('');
  const [releaseError, setReleaseError] = useState<string | null>(null);

  const rawCampaigns = campaignsQuery.data;
  const campaigns = useMemo(() => rawCampaigns ?? [], [rawCampaigns]);
  const currentAppVer = getCurrentAppVersion();

  const releaseSetting = settingsQuery.data?.find((item) => item.key === RELEASE_SETTING_KEY);
  const releaseInfo = useMemo(
    () => parseReleaseSetting(releaseSetting?.value),
    [releaseSetting?.value],
  );
  // `app.release` değeri {version, notes} dışında üretim izi de taşıyabilir
  // (commit_sha, generated_at, generator) — AI taslağı için aralık buradan gelir.
  const releaseRaw = useMemo<Record<string, unknown>>(() => {
    const value = releaseSetting?.value;
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  }, [releaseSetting?.value]);
  const releaseSinceSha = typeof releaseRaw.commit_sha === 'string' ? releaseRaw.commit_sha : null;
  const releaseGeneratedAt =
    typeof releaseRaw.generated_at === 'string' ? releaseRaw.generated_at : null;

  const draftMutation = useReleaseNotesDraft();

  const stats = useMemo(() => {
    const published = campaigns.filter((c) => c.status === 'published');
    const totalDismissed = campaigns.reduce((acc, c) => acc + (c.dismissed_count ?? 0), 0);
    const totalPostponed = campaigns.reduce((acc, c) => acc + (c.postponed_count ?? 0), 0);
    return {
      total: campaigns.length,
      publishedCount: published.length,
      totalDismissed,
      totalPostponed,
    };
  }, [campaigns]);

  const openNewCampaign = () => {
    setEditingCampaign(null);
    setTitle('Yeni Güncelleme Mevcut!');
    setDescription('Performans iyileştirmeleri ve yeni özellikler için uygulamanızı güncelleyin.');
    setImageUrl('');
    setTargetVersion(currentAppVer);
    setMinVersion('');
    setPlatform('all');
    setUserSegment('all');
    setIsForced(false);
    setActionLabel('Güncelle');
    setPostponeHours('24');
    setIosUrl(APP_STORE_URL);
    setAndroidUrl(PLAY_STORE_URL);
    setStatus('published');
    setEditorOpen(true);
  };

  const openEditCampaign = (campaign: UpdateCampaign) => {
    setEditingCampaign(campaign);
    setTitle(campaign.title);
    setDescription(campaign.description);
    setImageUrl(campaign.image_url ?? '');
    setTargetVersion(campaign.target_version);
    setMinVersion(campaign.min_version ?? '');
    setPlatform(campaign.platform);
    setUserSegment(campaign.user_segment ?? 'all');
    setIsForced(campaign.is_forced);
    setActionLabel(campaign.action_label || 'Güncelle');
    setPostponeHours(String(campaign.postpone_hours || 24));
    setIosUrl(campaign.ios_url || APP_STORE_URL);
    setAndroidUrl(campaign.android_url || PLAY_STORE_URL);
    setStatus(campaign.status ?? 'published');
    setEditorOpen(true);
  };

  const handleSave = async () => {
    if (!title.trim() || !description.trim() || !targetVersion.trim()) {
      toast.error('Başlık, açıklama ve hedef sürüm zorunludur.');
      return;
    }

    const payload: UpdateCampaignInput = {
      ...(editingCampaign ? { id: editingCampaign.id } : {}),
      title: title.trim(),
      description: description.trim(),
      image_url: imageUrl.trim() || null,
      target_version: targetVersion.trim(),
      min_version: minVersion.trim() || null,
      platform,
      user_segment: userSegment,
      is_forced: isForced,
      status,
      action_label: actionLabel.trim() || 'Güncelle',
      postpone_hours: parseInt(postponeHours, 10) || 24,
      ios_url: iosUrl.trim() || null,
      android_url: androidUrl.trim() || null,
    };

    try {
      await saveMutation.mutateAsync(payload);
      toast.success(editingCampaign ? 'Kampanya güncellendi.' : 'Yeni kampanya oluşturuldu.');
      setEditorOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kaydedilemedi.');
    }
  };

  const handleToggleStatus = async (campaign: UpdateCampaign) => {
    const nextStatus: CampaignStatus = campaign.status === 'published' ? 'paused' : 'published';
    try {
      await setStatusMutation.mutateAsync({ campaignId: campaign.id, status: nextStatus });
      toast.success(
        nextStatus === 'published'
          ? 'Kampanya yayına alındı.'
          : 'Kampanya durduruldu (kullanıcılardan anında gizlendi).',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Durum değiştirilemedi.');
    }
  };

  const handleDelete = (campaign: UpdateCampaign) => {
    Alert.alert(
      'Kampanyayı Sil',
      `"${campaign.title}" güncelleme kampanyasını kalıcı olarak silmek istiyor musunuz?`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteMutation.mutateAsync(campaign.id);
              toast.success('Kampanya silindi.');
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Silinemedi.');
            }
          },
        },
      ],
    );
  };

  const handleNotifyOutdated = (campaign: UpdateCampaign) => {
    const outdated = campaign.outdated_count ?? 0;
    Alert.alert(
      'Güncellemeyenlere Bildir',
      outdated > 0
        ? `v${campaign.target_version} sürümüne geçmemiş ${outdated} hesaba "${campaign.title}" bildirimi gönderilecek. Emin misiniz?`
        : 'Şu an eski sürümde görünen hesap yok. Yine de gönderilsin mi?',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Gönder',
          onPress: async () => {
            try {
              const result = await notifyOutdatedMutation.mutateAsync(campaign.id);
              toast.success(`${result.notified} hesaba bildirim gönderildi.`);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Bildirim gönderilemedi.');
            }
          },
        },
      ],
    );
  };

  const handleResetInteractions = (campaign: UpdateCampaign) => {
    Alert.alert(
      'Gizleme Tercihlerini Sıfırla',
      'Bu kampanyayı daha önce kapatmış veya ertelemiş tüm kullanıcıların tercihleri sıfırlanacak ve kart yeniden görünebilir olacak. Emin misiniz?',
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sıfırla',
          style: 'destructive',
          onPress: async () => {
            try {
              await resetInteractionsMutation.mutateAsync(campaign.id);
              toast.success('Kullanıcı tercihleri sıfırlandı.');
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Sıfırlanamadı.');
            }
          },
        },
      ],
    );
  };

  // ---------------------------------------------------------------------
  // Sürüm kartı (app.release) — hamburger menüdeki "yenilikler" listesi
  // ---------------------------------------------------------------------

  const openReleaseEditor = () => {
    setReleaseVersion(releaseInfo.version || currentAppVer);
    setReleaseNotes(releaseInfo.notes.length > 0 ? [...releaseInfo.notes] : ['']);
    setReleaseReason('');
    setReleaseError(null);
    setReleaseEditorOpen(true);
  };

  const updateReleaseNote = (index: number, text: string) => {
    setReleaseNotes((prev) => prev.map((note, i) => (i === index ? text : note)));
  };

  const removeReleaseNote = (index: number) => {
    setReleaseNotes((prev) => prev.filter((_, i) => i !== index));
  };

  const moveReleaseNote = (index: number, direction: -1 | 1) => {
    setReleaseNotes((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item ?? '');
      return next;
    });
  };

  const addReleaseNote = () => {
    setReleaseNotes((prev) => [...prev, '']);
  };

  const handleSaveRelease = async () => {
    const version = releaseVersion.trim();
    if (!version) {
      setReleaseError('Sürüm numarası zorunludur (örn. 1.1.3).');
      return;
    }
    if (releaseReason.trim().length < 3) {
      setReleaseError('İşlem gerekçesi en az 3 karakter olmalı.');
      return;
    }
    const notes = releaseNotes.map((note) => note.trim()).filter((note) => note.length > 0);
    try {
      await settingSetMutation.mutateAsync({
        key: RELEASE_SETTING_KEY,
        // Üretim izi alanları (commit_sha, generated_at, generator) korunur —
        // bir sonraki AI taslağı doğru commit aralığını kullanır.
        value: { ...releaseRaw, version, notes },
        reason: releaseReason.trim(),
      });
      toast.success('Sürüm kartı güncellendi — değişiklik kullanıcılara anında yansıdı.');
      setReleaseEditorOpen(false);
    } catch (err) {
      setReleaseError(err instanceof Error ? err.message : 'Kaydedilemedi.');
    }
  };

  /**
   * GitHub commit geçmişinden AI yenilik notu taslağı üretir ve formu doldurur.
   * Taslak kaydedilmeden önce serbestçe düzenlenebilir.
   */
  const handleGenerateReleaseDraft = async () => {
    setReleaseError(null);
    try {
      const draft = await draftMutation.mutateAsync({
        sinceSha: releaseSinceSha,
        sinceDate: releaseSetting?.updated_at ?? null,
      });
      if (draft.version) setReleaseVersion(draft.version);
      if (draft.notes.length > 0) setReleaseNotes(draft.notes);
      toast.success(
        `AI taslağı hazır — ${draft.commitsCount} çalışma incelendi. Kontrol edip kaydedebilirsin.`,
      );
    } catch (err) {
      setReleaseError(errorMessage(err, 'Taslak oluşturulamadı.'));
    }
  };

  return (
    <AdminPage
      title="Güncelleme Yönetimi"
      subtitle="Kullanıcılara gösterilen merkezi güncelleme duyuruları, şeffaf kartlar ve mağaza yönlendirmeleri"
      actions={
        <Button
          label="Yeni Kampanya Oluştur"
          variant="primary"
          onPress={() => {
            haptics.selection();
            openNewCampaign();
          }}
        />
      }
    >
      {/* Sürüm Kartı — hamburger menüdeki yenilik notları */}
      <AdminSection
        title="Sürüm Kartı — Yenilik Notları"
        subtitle="Hamburger menünün altındaki kart: dokununca açılan sürüm notları listesi. Kaydedilen değişiklik anında kullanıcılara yansır."
        action={
          canManageSettings ? (
            <Button
              size="sm"
              variant="outline"
              fullWidth={false}
              label={releaseInfo.version ? 'Düzenle' : 'İlk kez ayarla'}
              onPress={openReleaseEditor}
            />
          ) : undefined
        }
      >
        {settingsQuery.isLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={theme.colors.primary} />
          </View>
        ) : !releaseSetting ? (
          <AppText variant="caption" color="danger">
            `app.release` ayarı bulunamadı — veritabanında 0398_app_release_setting
            migration dosyası uygulanmamış olabilir.
          </AppText>
        ) : (
          <View style={styles.releaseBox}>
            <View style={styles.releaseHeader}>
              <View style={styles.releaseTitleRow}>
                <Badge
                  tone={releaseInfo.version ? 'primary' : 'warning'}
                  label={releaseInfo.version ? `v${releaseInfo.version}` : 'Sürüm yok'}
                />
                <AppText variant="caption" color="textTertiary">
                  {releaseInfo.notes.length} not
                  {releaseSetting.updated_at
                    ? ` · ${formatDateTimeTr(releaseSetting.updated_at)}`
                    : ''}
                  {releaseGeneratedAt ? ` · otomatik ${formatDateTimeTr(releaseGeneratedAt)}` : ''}
                </AppText>
              </View>
              {!canManageSettings ? (
                <Badge label="Salt okunur" tone="neutral" />
              ) : null}
            </View>
            {releaseInfo.notes.length > 0 ? (
              <View style={styles.releaseNotesPreview}>
                {releaseInfo.notes.slice(0, 4).map((note, index) => (
                  <AppText key={index} variant="caption" color="textSecondary" numberOfLines={2}>
                    • {note}
                  </AppText>
                ))}
                {releaseInfo.notes.length > 4 ? (
                  <AppText variant="caption" color="textTertiary">
                    +{releaseInfo.notes.length - 4} not daha
                  </AppText>
                ) : null}
              </View>
            ) : (
              <AppText variant="caption" color="textTertiary">
                Henüz yenilik notu girilmedi — kart bu durumda boş durum mesajı gösterir.
              </AppText>
            )}
          </View>
        )}
      </AdminSection>

      {/* İstatistikler */}
      <AdminSection title="Genel Durum">
        <View style={styles.statsRow}>
          <StatCard
            label="Toplam Kampanya"
            value={String(stats.total)}
            icon="layers-outline"
            tone="primary"
          />
          <StatCard
            label="Yayındaki Kartlar"
            value={String(stats.publishedCount)}
            icon="radio-outline"
            tone={stats.publishedCount > 0 ? 'success' : 'primary'}
          />
          <StatCard
            label="Toplam Gizleme"
            value={String(stats.totalDismissed)}
            icon="close-circle-outline"
            tone="warning"
          />
          <StatCard
            label="Toplam Erteleme"
            value={String(stats.totalPostponed)}
            icon="time-outline"
            tone="primary"
          />
        </View>
      </AdminSection>

      {/* Kampanyalar Listesi */}
      <AdminSection
        title="Güncelleme Kampanyaları"
        subtitle="Aktif, durdurulmuş ve taslak güncelleme bildirimleri"
      >
        {campaignsQuery.isLoading ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="small" color={theme.colors.primary} />
            <AppText variant="caption" color="textTertiary">
              Kampanyalar yükleniyor...
            </AppText>
          </View>
        ) : campaigns.length === 0 ? (
          <View style={[styles.emptyBox, { borderColor: theme.colors.border }]}>
            <Ionicons name="cloud-upload-outline" size={40} color={theme.colors.textTertiary} />
            <AppText variant="bodyStrong">Henüz bir güncelleme kampanyası yok</AppText>
            <AppText variant="caption" color="textTertiary">
              Yeni bir sürüm yayınladığınızda kullanıcıları mağazaya yönlendirmek için kampanya
              ekleyin.
            </AppText>
          </View>
        ) : (
          <View style={styles.campaignsList}>
            {campaigns.map((c) => {
              const isPublished = c.status === 'published';
              const isPaused = c.status === 'paused';

              return (
                <View
                  key={c.id}
                  style={[
                    styles.campaignCard,
                    {
                      backgroundColor: theme.colors.surface,
                      borderColor: isPublished
                        ? theme.colors.primary
                        : theme.colors.border,
                    },
                  ]}
                >
                  <View style={styles.cardHeader}>
                    <View style={styles.cardTitleArea}>
                      <View style={styles.badgeRow}>
                        <Badge
                          tone={
                            isPublished
                              ? 'success'
                              : isPaused
                                ? 'warning'
                                : 'neutral'
                          }
                          label={
                            isPublished
                              ? 'YAYINDA'
                              : isPaused
                                ? 'DURDURULDU'
                                : (c.status ?? 'TASLAK').toUpperCase()
                          }
                        />
                        {c.is_forced ? (
                          <Badge tone="danger" label="ZORUNLU GÜNCELLEME" />
                        ) : (
                          <Badge tone="neutral" label="Normal Duyuru" />
                        )}
                        <Badge tone="neutral" label={`Hedef: v${c.target_version}`} />
                        <Badge tone="neutral" label={`Platform: ${c.platform.toUpperCase()}`} />
                      </View>
                      <AppText variant="h3">{c.title}</AppText>
                      <AppText variant="body" color="textSecondary" numberOfLines={2}>
                        {c.description}
                      </AppText>
                    </View>
                  </View>

                  {/* İstatistik ve Metrik Şeridi */}
                  <View
                    style={[
                      styles.cardMetrics,
                      {
                        backgroundColor: theme.colors.surfaceMuted,
                        borderColor: theme.colors.border,
                      },
                    ]}
                  >
                    <View style={styles.metricItem}>
                      <Ionicons name="eye-outline" size={14} color={theme.colors.textSecondary} />
                      <AppText variant="caption" color="textSecondary">
                        Erteleme süresi: {c.postpone_hours} saat
                      </AppText>
                    </View>
                    <View style={styles.metricItem}>
                      <Ionicons
                        name="close-circle-outline"
                        size={14}
                        color={theme.colors.textSecondary}
                      />
                      <AppText variant="caption" color="textSecondary">
                        Gizleyenler: {c.dismissed_count ?? 0}
                      </AppText>
                    </View>
                    <View style={styles.metricItem}>
                      <Ionicons name="time-outline" size={14} color={theme.colors.textSecondary} />
                      <AppText variant="caption" color="textSecondary">
                        Erteleyenler: {c.postponed_count ?? 0}
                      </AppText>
                    </View>
                    <View style={styles.metricItem}>
                      <Ionicons
                        name="phone-portrait-outline"
                        size={14}
                        color={theme.colors.textSecondary}
                      />
                      <AppText variant="caption" color="textSecondary">
                        Eski sürümde: {c.outdated_count ?? 0} hesap
                      </AppText>
                    </View>
                    <View style={styles.metricItem}>
                      <Ionicons
                        name="notifications-outline"
                        size={14}
                        color={theme.colors.textSecondary}
                      />
                      <AppText variant="caption" color="textSecondary">
                        {c.bulk_notified_at
                          ? `Son bildirim: ${new Date(c.bulk_notified_at).toLocaleString('tr-TR')} · toplam ${c.bulk_notified_count ?? 0}`
                          : 'Toplu bildirim gönderilmedi'}
                      </AppText>
                    </View>
                  </View>

                  {/* Aksiyon Butonları */}
                  <View style={styles.cardActions}>
                    <Button
                      size="sm"
                      variant={isPublished ? 'danger' : 'primary'}
                      label={isPublished ? 'Kartı Durdur (Gizle)' : 'Kartı Yayına Al'}
                      onPress={() => handleToggleStatus(c)}
                      loading={setStatusMutation.isPending}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      label="Düzenle"
                      onPress={() => openEditCampaign(c)}
                    />
                    {(isPublished || isPaused) ? (
                      <Button
                        size="sm"
                        variant="outline"
                        label="Güncellemeyenlere Bildir"
                        onPress={() => handleNotifyOutdated(c)}
                        loading={notifyOutdatedMutation.isPending}
                      />
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      label="Tercihleri Sıfırla"
                      onPress={() => handleResetInteractions(c)}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      label="Sil"
                      onPress={() => handleDelete(c)}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </AdminSection>

      {/* Düzenleme / Oluşturma Modalı */}
      <Modal
        visible={editorOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setEditorOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalContainer,
              { backgroundColor: theme.colors.background, borderColor: theme.colors.border },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.divider }]}>
              <View>
                <AppText variant="h2">
                  {editingCampaign ? 'Kampanyayı Düzenle' : 'Yeni Güncelleme Kampanyası'}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  Şeffaf kart ayarlarını ve mağaza bağlantılarını yapılandırın
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kapat"
                onPress={() => setEditorOpen(false)}
                style={styles.modalClose}
              >
                <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView contentContainerStyle={styles.modalScroll}>
              <TextField
                label="Kampanya Başlığı *"
                value={title}
                onChangeText={setTitle}
                placeholder="Örn: Yeni Sürüm Yayında!"
              />

              <TextField
                label="Açıklama / Yenilikler *"
                value={description}
                onChangeText={setDescription}
                placeholder="Örn: Akış performansı artırıldı, yeni özellikler eklendi."
                multiline
                numberOfLines={3}
              />

              <View style={styles.formRow}>
                <View style={styles.formCol}>
                  <TextField
                    label="Hedef Sürüm (En Son) *"
                    value={targetVersion}
                    onChangeText={setTargetVersion}
                    placeholder="Örn: 1.1.3"
                  />
                </View>
                <View style={styles.formCol}>
                  <TextField
                    label="Minimum Sürüm (Opsiyonel)"
                    value={minVersion}
                    onChangeText={setMinVersion}
                    placeholder="Örn: 1.0.0"
                  />
                </View>
              </View>

              <TextField
                label="İsteğe Bağlı Banner Görseli URL'si"
                value={imageUrl}
                onChangeText={setImageUrl}
                placeholder="https://... / kart üst görseli"
              />

              {/* Güncelleme Türü: Normal vs Zorunlu */}
              <View style={styles.optionGroup}>
                <AppText variant="bodyStrong">Güncelleme Türü</AppText>
                <View style={styles.pillsRow}>
                  <Pressable
                    style={[
                      styles.pillButton,
                      !isForced && {
                        backgroundColor: theme.colors.primary,
                        borderColor: theme.colors.primary,
                      },
                      isForced && { borderColor: theme.colors.border },
                    ]}
                    onPress={() => setIsForced(false)}
                  >
                    <AppText variant="caption" color={!isForced ? 'onPrimary' : 'text'}>
                      Normal Güncelleme (Kapatılabilir)
                    </AppText>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.pillButton,
                      isForced && {
                        backgroundColor: theme.colors.danger,
                        borderColor: theme.colors.danger,
                      },
                      !isForced && { borderColor: theme.colors.border },
                    ]}
                    onPress={() => setIsForced(true)}
                  >
                    <AppText variant="caption" color={isForced ? 'onPrimary' : 'text'}>
                      Zorunlu Güncelleme (Kapatılamaz)
                    </AppText>
                  </Pressable>
                </View>
              </View>

              {/* Platform Seçimi */}
              <View style={styles.optionGroup}>
                <AppText variant="bodyStrong">Hedef Platform</AppText>
                <View style={styles.pillsRow}>
                  {(['all', 'ios', 'android'] as const).map((p) => (
                    <Pressable
                      key={p}
                      style={[
                        styles.pillButton,
                        platform === p && {
                          backgroundColor: theme.colors.primary,
                          borderColor: theme.colors.primary,
                        },
                        platform !== p && { borderColor: theme.colors.border },
                      ]}
                      onPress={() => setPlatform(p)}
                    >
                      <AppText variant="caption" color={platform === p ? 'onPrimary' : 'text'}>
                        {p === 'all' ? 'Tüm Platformlar' : p === 'ios' ? 'Sadece iOS' : 'Sadece Android'}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Kullanıcı Segmenti */}
              <View style={styles.optionGroup}>
                <AppText variant="bodyStrong">Kullanıcı Segmenti</AppText>
                <View style={styles.pillsRow}>
                  {(['all', 'staff', 'founders', 'supporters'] as const).map((s) => (
                    <Pressable
                      key={s}
                      style={[
                        styles.pillButton,
                        userSegment === s && {
                          backgroundColor: theme.colors.primary,
                          borderColor: theme.colors.primary,
                        },
                        userSegment !== s && { borderColor: theme.colors.border },
                      ]}
                      onPress={() => setUserSegment(s)}
                    >
                      <AppText variant="caption" color={userSegment === s ? 'onPrimary' : 'text'}>
                        {s === 'all'
                          ? 'Tüm Kullanıcılar'
                          : s === 'staff'
                            ? 'Yetkililer'
                            : s === 'founders'
                              ? 'Kurucular'
                              : 'Destekçiler'}
                      </AppText>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Mağaza Bağlantıları */}
              <TextField
                label="iOS App Store Doğrudan Bağlantısı"
                value={iosUrl}
                onChangeText={setIosUrl}
                placeholder="https://apps.apple.com/..."
              />

              <TextField
                label="Android Google Play Doğrudan Bağlantısı"
                value={androidUrl}
                onChangeText={setAndroidUrl}
                placeholder="https://play.google.com/store/apps/details?id=..."
              />

              <View style={styles.formRow}>
                <View style={styles.formCol}>
                  <TextField
                    label="Buton Metni"
                    value={actionLabel}
                    onChangeText={setActionLabel}
                    placeholder="Güncelle"
                  />
                </View>
                <View style={styles.formCol}>
                  <TextField
                    label="Erteleme Süresi (Saat)"
                    value={postponeHours}
                    onChangeText={setPostponeHours}
                    placeholder="24"
                    keyboardType="numeric"
                  />
                </View>
              </View>
            </ScrollView>

            <View style={[styles.modalFooter, { borderTopColor: theme.colors.divider }]}>
              <Button
                variant="ghost"
                label="İptal"
                onPress={() => setEditorOpen(false)}
              />
              <Button
                variant="primary"
                label={editingCampaign ? 'Kaydet' : 'Kampanyayı Oluştur'}
                loading={saveMutation.isPending}
                onPress={handleSave}
              />
            </View>
          </View>
        </View>
      </Modal>

      {/* Sürüm Kartı Düzenleme Modalı */}
      <Modal
        visible={releaseEditorOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setReleaseEditorOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalContainer,
              { backgroundColor: theme.colors.background, borderColor: theme.colors.border },
            ]}
          >
            <View style={[styles.modalHeader, { borderBottomColor: theme.colors.divider }]}>
              <View>
                <AppText variant="h2">Sürüm Kartını Düzenle</AppText>
                <AppText variant="caption" color="textTertiary">
                  Hamburger menüdeki kartta görünen sürüm ve yenilik notları
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kapat"
                onPress={() => setReleaseEditorOpen(false)}
                style={styles.modalClose}
              >
                <Ionicons name="close" size={20} color={theme.colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.modalScroll}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.draftRow}>
                <Button
                  size="sm"
                  variant="secondary"
                  fullWidth={false}
                  label="AI ile Taslak Oluştur"
                  loading={draftMutation.isPending}
                  onPress={() => void handleGenerateReleaseDraft()}
                />
                <AppText variant="caption" color="textTertiary" style={styles.draftHint}>
                  Son sürümden bu yana GitHub çalışmalarından not üretir; kaydetmeden önce
                  düzenleyebilirsin.
                </AppText>
              </View>

              <TextField
                label="Sürüm Numarası *"
                value={releaseVersion}
                onChangeText={setReleaseVersion}
                placeholder="Örn: 1.1.3"
                hint="Kullanıcının kurulu sürümü bundan küçükse kartta 'Yeni sürüm var' rozeti çıkar."
              />

              <View style={styles.optionGroup}>
                <View style={styles.releaseNotesHead}>
                  <AppText variant="bodyStrong">Yenilik Notları</AppText>
                  <Badge tone="neutral" label={`${releaseNotes.filter((n) => n.trim()).length} not`} />
                </View>
                <AppText variant="caption" color="textTertiary">
                  Kartta dokunulduğunda bu liste yukarıdan aşağıya gösterilir.
                </AppText>
                {releaseNotes.map((note, index) => (
                  <View key={index} style={styles.releaseNoteRow}>
                    <AppText variant="caption" color="textTertiary" style={styles.releaseNoteIndex}>
                      {index + 1}
                    </AppText>
                    <View style={styles.releaseNoteField}>
                      <TextField
                        value={note}
                        onChangeText={(text) => updateReleaseNote(index, text)}
                        placeholder="Örn: Akış performansı iyileştirildi."
                        accessibilityLabel={`${index + 1}. yenilik notu`}
                      />
                    </View>
                    <IconButton
                      accessibilityLabel="Yukarı taşı"
                      name="chevron-up"
                      size={16}
                      variant="plain"
                      disabled={index === 0}
                      onPress={() => moveReleaseNote(index, -1)}
                    />
                    <IconButton
                      accessibilityLabel="Aşağı taşı"
                      name="chevron-down"
                      size={16}
                      variant="plain"
                      disabled={index === releaseNotes.length - 1}
                      onPress={() => moveReleaseNote(index, 1)}
                    />
                    <IconButton
                      accessibilityLabel="Notu sil"
                      name="trash-outline"
                      size={16}
                      variant="plain"
                      onPress={() => removeReleaseNote(index)}
                    />
                  </View>
                ))}
                <Button
                  size="sm"
                  variant="outline"
                  fullWidth={false}
                  label="Yeni Not Ekle"
                  onPress={addReleaseNote}
                />
              </View>

              <TextField
                label="İşlem gerekçesi *"
                value={releaseReason}
                onChangeText={setReleaseReason}
                placeholder="Neden değiştiriliyor?"
                maxLength={400}
                hint="Denetim kaydına yazılır; kişisel veri girmeyin."
              />
              {releaseError ? (
                <AppText variant="caption" color="danger">
                  {releaseError}
                </AppText>
              ) : null}
            </ScrollView>

            <View style={[styles.modalFooter, { borderTopColor: theme.colors.divider }]}>
              <Button
                variant="ghost"
                label="Vazgeç"
                onPress={() => setReleaseEditorOpen(false)}
              />
              <Button
                variant="primary"
                label="Kaydet ve Yayınla"
                loading={settingSetMutation.isPending}
                onPress={() => void handleSaveRelease()}
              />
            </View>
          </View>
        </View>
      </Modal>
    </AdminPage>
  );
}

const styles = StyleSheet.create({
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  loadingBox: {
    padding: 32,
    alignItems: 'center',
    gap: 12,
  },
  emptyBox: {
    padding: 36,
    borderWidth: 1,
    borderRadius: 16,
    borderStyle: 'dashed',
    alignItems: 'center',
    gap: 8,
  },
  campaignsList: {
    gap: 16,
  },
  campaignCard: {
    padding: 18,
    borderRadius: 16,
    borderWidth: 1.5,
    gap: 14,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  cardTitleArea: {
    flex: 1,
    gap: 6,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 4,
  },
  cardMetrics: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 18,
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  metricItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContainer: {
    width: '100%',
    maxWidth: 640,
    maxHeight: '90%',
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalClose: {
    padding: 4,
  },
  modalScroll: {
    padding: 20,
    gap: 16,
  },
  formRow: {
    flexDirection: 'row',
    gap: 12,
  },
  formCol: {
    flex: 1,
  },
  optionGroup: {
    gap: 8,
  },
  pillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pillButton: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  modalFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
    padding: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  releaseBox: {
    gap: 10,
  },
  releaseHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  releaseTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  releaseNotesPreview: {
    gap: 4,
  },
  releaseNotesHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  releaseNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  releaseNoteIndex: {
    width: 18,
    textAlign: 'center',
  },
  releaseNoteField: {
    flex: 1,
    minWidth: 0,
  },
  draftRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  draftHint: {
    flex: 1,
    minWidth: 200,
  },
});
