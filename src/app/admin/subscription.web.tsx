import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';

import { AppText, Badge, Button, IconButton, TextField } from '@/components/ui';
import { AdminPage, AdminSection } from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import {
  useAdminMe,
  useFeatureFlags,
  useFeatureFlagSet,
  useSettingSet,
  useSettings,
} from '@/features/admin/hooks/use-admin';
import { featureFlagKeys } from '@/features/flags/hooks/use-feature-flags';
import {
  DEFAULT_CONTENT,
  type SubscriptionBenefit,
} from '@/features/subscription/subscription-content';
import { useTheme } from '@/theme/ThemeProvider';

const FLAG_KEY = 'subscription.enabled';

const TEXT_FIELDS: {
  draftKey: keyof Omit<Draft, 'benefits'>;
  settingKey: string;
  label: string;
  hint?: string;
  multiline?: boolean;
}[] = [
  {
    draftKey: 'priceLabel',
    settingKey: 'subscription.price_label',
    label: 'Fiyat etiketi',
    hint: 'Ekranda görünen aylık fiyat (ör. 109,99 TL). Gerçek tahsilat mağaza ürün fiyatıdır; burası yalnızca gösterimi değiştirir.',
  },
  {
    draftKey: 'heroTitle',
    settingKey: 'subscription.hero_title',
    label: 'Kart başlığı',
    hint: 'Abonelik kartının üstteki büyük başlığı.',
  },
  {
    draftKey: 'heroText',
    settingKey: 'subscription.hero_text',
    label: 'Kart alt metni',
    hint: 'Başlığın altındaki açıklama paragrafı.',
    multiline: true,
  },
  {
    draftKey: 'heroExpiredTitle',
    settingKey: 'subscription.hero_expired_title',
    label: 'Süresi dolmuş — başlık',
    hint: 'Kullanım hakkı/abonelik bitmiş kullanıcıya gösterilen başlık.',
  },
  {
    draftKey: 'heroExpiredText',
    settingKey: 'subscription.hero_expired_text',
    label: 'Süresi dolmuş — alt metin',
    multiline: true,
  },
  {
    draftKey: 'usageNote',
    settingKey: 'subscription.usage_note',
    label: 'Kullanım hakkı notu',
    hint: '{date} yazdığınız yere bitiş tarihi otomatik eklenir.',
    multiline: true,
  },
];

const ICON_PRESETS: SubscriptionBenefit['icon'][] = [
  'chatbubbles',
  'call',
  'location',
  'people',
  'mic',
  'heart',
  'star',
  'gift',
  'flash',
  'shield-checkmark',
  'infinite',
  'diamond',
];

const TINT_PRESETS = ['#4169F5', '#0EA5E9', '#16A34A', '#F59E0B', '#E5484D', '#8057F4'];

type Draft = {
  priceLabel: string;
  heroTitle: string;
  heroText: string;
  heroExpiredTitle: string;
  heroExpiredText: string;
  usageNote: string;
  benefits: SubscriptionBenefit[];
};

function textOf(settings: { key: string; value: unknown }[] | undefined, key: string): string | null {
  const row = (settings ?? []).find((item) => item.key === key);
  return typeof row?.value === 'string' ? row.value : null;
}

function benefitsOf(settings: { key: string; value: unknown }[] | undefined): SubscriptionBenefit[] {
  const row = (settings ?? []).find((item) => item.key === 'subscription.benefits');
  if (!Array.isArray(row?.value)) {
    return DEFAULT_CONTENT.benefits;
  }
  const items = row.value
    .map((item) => {
      if (typeof item !== 'object' || item === null) return null;
      const r = item as Record<string, unknown>;
      if (typeof r.title !== 'string' || !r.title.trim()) return null;
      return {
        icon: (typeof r.icon === 'string' && r.icon ? r.icon : 'sparkles') as SubscriptionBenefit['icon'],
        title: r.title,
        text: typeof r.text === 'string' ? r.text : '',
        tint: typeof r.tint === 'string' && r.tint ? r.tint : '#4169F5',
      };
    })
    .filter((item): item is SubscriptionBenefit => item !== null);
  return items.length ? items : DEFAULT_CONTENT.benefits;
}

/**
 * Abonelik Yönetimi — kart metinleri, fiyat etiketi ve hak listesi.
 * Değerler public `subscription.*` app_settings anahtarlarına yazılır;
 * uygulama `app_public_settings` ile okur (en geç ~30 sn içinde yansır).
 * `subscription.enabled` bayrağı sistemi komple açar/kapatır.
 */
export default function AdminSubscriptionScreen() {
  const { theme } = useTheme();
  const me = useAdminMe();
  const permissions = me.data?.permissions ?? [];
  const canManage = permissions.includes('settings.manage');
  const canManageFlag = permissions.includes('feature.manage');
  const settings = useSettings();
  const flags = useFeatureFlags();
  const toast = useAdminToast();
  const setSetting = useSettingSet();
  const setFlag = useFeatureFlagSet();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState<Draft | null>(null);
  const [flagOn, setFlagOn] = useState<boolean | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<{ index: number; benefit: SubscriptionBenefit } | null>(
    null,
  );
  const [reasonOpen, setReasonOpen] = useState(false);

  const serverFlag = useMemo(
    () => (flags.data?.items ?? []).find((item) => item.key === FLAG_KEY)?.enabled ?? true,
    [flags.data],
  );

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!settings.data || draft !== null) return;
    const read = (key: string, fallback: string) => textOf(settings.data, key) ?? fallback;
    setDraft({
      priceLabel: read('subscription.price_label', DEFAULT_CONTENT.priceLabel),
      heroTitle: read('subscription.hero_title', DEFAULT_CONTENT.heroTitle),
      heroText: read('subscription.hero_text', DEFAULT_CONTENT.heroText),
      heroExpiredTitle: read(
        'subscription.hero_expired_title',
        DEFAULT_CONTENT.heroExpiredTitle,
      ),
      heroExpiredText: read('subscription.hero_expired_text', DEFAULT_CONTENT.heroExpiredText),
      usageNote: read('subscription.usage_note', DEFAULT_CONTENT.usageNote),
      benefits: benefitsOf(settings.data),
    });
  }, [settings.data, draft]);

  useEffect(() => {
    if (flags.data && flagOn === null) {
      setFlagOn(serverFlag);
    }
  }, [flags.data, flagOn, serverFlag]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const patchDraft = (patch: Partial<Draft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
  };

  const moveBenefit = (index: number, direction: -1 | 1) => {
    if (!draft) return;
    const next = [...draft.benefits];
    const swap = index + direction;
    if (swap < 0 || swap >= next.length) return;
    [next[index], next[swap]] = [next[swap]!, next[index]!];
    patchDraft({ benefits: next });
  };

  const save = async (reason: string) => {
    if (!draft) return;
    try {
      if (canManageFlag && flagOn !== null && flagOn !== serverFlag) {
        await setFlag.mutateAsync({ key: FLAG_KEY, enabled: flagOn, reason });
      }
      for (const field of TEXT_FIELDS) {
        const current = textOf(settings.data, field.settingKey);
        const next = draft[field.draftKey] as string;
        if (next !== current) {
          await setSetting.mutateAsync({ key: field.settingKey, value: next, reason });
        }
      }
      const benefitsChanged =
        JSON.stringify(draft.benefits) !== JSON.stringify(benefitsOf(settings.data));
      if (benefitsChanged) {
        await setSetting.mutateAsync({
          key: 'subscription.benefits',
          value: draft.benefits,
          reason,
        });
      }
      setDirty(false);
      setReasonOpen(false);
      toast.success('Abonelik ayarları kaydedildi; cihazlara kısa süre içinde yansır.');
      void queryClient.invalidateQueries({ queryKey: featureFlagKeys.publicSettings });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kaydedilemedi.');
    }
  };

  const saving = setSetting.isPending || setFlag.isPending;

  return (
    <AdminPage
      title="Abonelik Yönetimi"
      subtitle="Destekçi aboneliği kartının metinleri, fiyat etiketi ve hak listesi; sistemi tek anahtarla açıp kapatabilirsiniz."
      refreshing={settings.isRefetching}
      onRefresh={() => {
        void settings.refetch();
        void flags.refetch();
      }}
      actions={
        <Badge
          label={!canManage ? 'Salt okunur' : dirty ? 'Kaydedilmemiş değişiklik' : 'Güncel'}
          tone={!canManage ? 'neutral' : dirty ? 'warning' : 'success'}
        />
      }
    >
      {canManage ? (
        <View style={styles.saveBar}>
          <Button
            label="Kaydet"
            size="sm"
            fullWidth={false}
            disabled={!dirty || draft === null}
            loading={saving}
            onPress={() => setReasonOpen(true)}
          />
          <AppText variant="caption" color="textTertiary" style={{ flex: 1 }}>
            Değişiklikler tek işlemde kaydedilir ve tüm cihazlara ~30 saniye içinde yansır.
          </AppText>
        </View>
      ) : null}

      {settings.isError ? (
        <View style={[styles.errorCard, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="alert-circle-outline" size={18} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={{ flex: 1 }}>
            Abonelik ayarları yüklenemedi. `settings.view` yetkinizi kontrol edin.
          </AppText>
          <Button
            label="Yenile"
            size="sm"
            variant="outline"
            fullWidth={false}
            onPress={() => void settings.refetch()}
          />
        </View>
      ) : null}

      {/* Sistem anahtarı */}
      <AdminSection title="Abonelik sistemi" subtitle="Kapalıyken uygulama tamamen ücretsiz çalışır">
        <View style={styles.flagRow}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="bodyStrong">
              {flagOn ?? serverFlag ? 'Sistem açık' : 'Sistem kapalı'}
            </AppText>
            <AppText variant="caption" color="textSecondary">
              Kapalıyken tüm ücretli özellikler herkese açılır; abonelik ekranları, rozetler
              ve mesaj limiti gizlenir. Kullanım hakkı süreleri arka planda işlemeye devam
              eder; yeniden açınca her şey kaldığı yerden döner.
            </AppText>
            {!canManageFlag ? (
              <AppText variant="caption" color="textTertiary">
                Bu anahtar `feature.manage` yetkisi ister; Özellik Kontrolü ekranından da
                değiştirilebilir.
              </AppText>
            ) : null}
          </View>
          <Switch
            value={flagOn ?? serverFlag}
            disabled={!canManageFlag}
            onValueChange={(value) => {
              setFlagOn(value);
              setDirty(true);
            }}
            trackColor={{ true: theme.colors.primary }}
          />
        </View>
      </AdminSection>

      {/* Kart metinleri + fiyat */}
      <AdminSection
        title="Kart metinleri ve fiyat"
        subtitle="Abonelik ekranındaki başlık, açıklamalar ve fiyat etiketi"
      >
        {draft ? (
          <View style={styles.fieldGrid}>
            {TEXT_FIELDS.map((field) => (
              <TextField
                key={field.settingKey}
                label={field.label}
                value={draft[field.draftKey] as string}
                onChangeText={(value) => patchDraft({ [field.draftKey]: value })}
                hint={field.hint}
                multiline={field.multiline}
                editable={canManage}
                maxLength={400}
              />
            ))}
          </View>
        ) : (
          <AppText variant="caption" color="textTertiary">
            Ayarlar yükleniyor…
          </AppText>
        )}
      </AdminSection>

      {/* Haklar listesi */}
      <AdminSection
        title="Haklar listesi"
        subtitle={
          draft
            ? `${draft.benefits.length} hak — "Neler dahil" ve ayrıcalıklar bölümünde gösterilir`
            : undefined
        }
        action={
          canManage ? (
            <Button
              label="Hak ekle"
              size="sm"
              variant="outline"
              fullWidth={false}
              leftIcon={<Ionicons name="add" size={15} color={theme.colors.primary} />}
              onPress={() =>
                setEditing({
                  index: -1,
                  benefit: { icon: 'sparkles', title: '', text: '', tint: '#4169F5' },
                })
              }
            />
          ) : null
        }
      >
        {draft?.benefits.map((benefit, index) => (
          <View
            key={`${benefit.title}-${index}`}
            style={[styles.benefitRow, { borderColor: theme.colors.divider }]}
          >
            <View style={styles.orderCol}>
              <IconButton
                name="chevron-up"
                size={15}
                accessibilityLabel="Yukarı taşı"
                disabled={!canManage || index === 0}
                onPress={() => moveBenefit(index, -1)}
              />
              <IconButton
                name="chevron-down"
                size={15}
                accessibilityLabel="Aşağı taşı"
                disabled={!canManage || index === draft.benefits.length - 1}
                onPress={() => moveBenefit(index, 1)}
              />
            </View>
            <View style={[styles.benefitIcon, { backgroundColor: `${benefit.tint}1F` }]}>
              <Ionicons name={benefit.icon} size={16} color={benefit.tint} />
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <AppText variant="caption" style={{ fontWeight: '700' }} numberOfLines={1}>
                {benefit.title}
              </AppText>
              <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                {benefit.text}
              </AppText>
            </View>
            {canManage ? (
              <View style={styles.itemActions}>
                <IconButton
                  name="create-outline"
                  size={16}
                  accessibilityLabel="Düzenle"
                  onPress={() => setEditing({ index, benefit })}
                />
                <IconButton
                  name="trash-outline"
                  size={16}
                  color={theme.colors.danger}
                  accessibilityLabel="Sil"
                  onPress={() =>
                    patchDraft({ benefits: draft.benefits.filter((_, i) => i !== index) })
                  }
                />
              </View>
            ) : null}
          </View>
        ))}
      </AdminSection>

      {/* Canlı önizleme */}
      {draft ? (
        <AdminSection title="Önizleme" subtitle="Kullanıcının göreceği kartın özeti">
          <View style={[styles.previewCard, { borderColor: theme.colors.border }]}>
            <View style={styles.previewHead}>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="bodyStrong">Destekçi</AppText>
                <AppText variant="caption" color="textSecondary">
                  Aylık abonelik
                </AppText>
              </View>
              <AppText variant="h3" color="primaryDeep">
                {draft.priceLabel}
                <AppText variant="caption" color="textTertiary">
                  {' / ay'}
                </AppText>
              </AppText>
            </View>
            <AppText variant="label" style={{ marginTop: 4 }}>
              Neler dahil
            </AppText>
            {draft.benefits.map((benefit) => (
              <View key={benefit.title} style={styles.previewRow}>
                <View style={[styles.benefitIcon, { backgroundColor: `${benefit.tint}1F` }]}>
                  <Ionicons name={benefit.icon} size={15} color={benefit.tint} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <AppText variant="caption" style={{ fontWeight: '700' }} numberOfLines={1}>
                    {benefit.title}
                  </AppText>
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    {benefit.text}
                  </AppText>
                </View>
              </View>
            ))}
          </View>
        </AdminSection>
      ) : null}

      <BenefitEditor
        editing={editing}
        onClose={() => setEditing(null)}
        onSave={(index, benefit) => {
          if (!draft) return;
          const next = [...draft.benefits];
          if (index < 0) {
            next.push(benefit);
          } else {
            next[index] = benefit;
          }
          patchDraft({ benefits: next });
          setEditing(null);
        }}
      />
      <SaveDialog
        open={reasonOpen}
        busy={saving}
        onClose={() => setReasonOpen(false)}
        onSave={(reason) => void save(reason)}
      />
    </AdminPage>
  );
}

function BenefitEditor({
  editing,
  onClose,
  onSave,
}: {
  editing: { index: number; benefit: SubscriptionBenefit } | null;
  onClose: () => void;
  onSave: (index: number, benefit: SubscriptionBenefit) => void;
}) {
  const { theme } = useTheme();
  const [draft, setDraft] = useState<SubscriptionBenefit | null>(null);
  const [error, setError] = useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setError(null);
    setDraft(editing ? { ...editing.benefit } : null);
  }, [editing]);
  /* eslint-enable react-hooks/set-state-in-effect */

  if (!editing || !draft) return null;
  const patch = (next: Partial<SubscriptionBenefit>) =>
    setDraft((current) => ({ ...current!, ...next }));

  const submit = () => {
    if (!draft.title.trim()) {
      setError('Başlık boş olamaz.');
      return;
    }
    if (!draft.icon.trim()) {
      setError('Simge boş olamaz.');
      return;
    }
    onSave(editing.index, {
      icon: draft.icon.trim() as SubscriptionBenefit['icon'],
      title: draft.title.trim(),
      text: draft.text.trim(),
      tint: draft.tint.trim() || '#4169F5',
    });
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Pressable
          accessibilityLabel="Kapat"
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.panel,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={[styles.panelHead, { borderColor: theme.colors.divider }]}>
            <AppText variant="h3" style={{ flex: 1 }}>
              {editing.index < 0 ? 'Yeni hak' : 'Hakkı düzenle'}
            </AppText>
            <IconButton accessibilityLabel="Kapat" name="close" size={18} onPress={onClose} />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 14, gap: 10 }}
          >
            <TextField
              label="Başlık"
              value={draft.title}
              onChangeText={(title) => patch({ title })}
              placeholder="Sınırsız mesajlaşma"
              maxLength={60}
            />
            <TextField
              label="Açıklama (alt satır)"
              value={draft.text}
              onChangeText={(text) => patch({ text })}
              placeholder="Destekçi sınırsız yazar"
              maxLength={120}
            />
            <TextField
              label="Simge (Ionicons adı)"
              value={draft.icon}
              onChangeText={(icon) => patch({ icon: icon as SubscriptionBenefit['icon'] })}
              placeholder="chatbubbles"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <View style={styles.chipRow}>
              {ICON_PRESETS.map((icon) => {
                const active = draft.icon === icon;
                return (
                  <Pressable
                    key={icon}
                    accessibilityRole="button"
                    accessibilityLabel={`Simge ${icon}`}
                    onPress={() => patch({ icon })}
                    style={[
                      styles.iconChip,
                      {
                        backgroundColor: active
                          ? theme.colors.primarySoft
                          : theme.colors.surfaceMuted,
                        borderColor: active ? theme.colors.primary : theme.colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={icon}
                      size={16}
                      color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
                    />
                  </Pressable>
                );
              })}
            </View>
            <AppText variant="caption" color="textSecondary">
              Renk
            </AppText>
            <View style={styles.chipRow}>
              {TINT_PRESETS.map((tint) => {
                const active = draft.tint === tint;
                return (
                  <Pressable
                    key={tint}
                    accessibilityRole="button"
                    accessibilityLabel={`Renk ${tint}`}
                    onPress={() => patch({ tint })}
                    style={[
                      styles.tintChip,
                      {
                        backgroundColor: tint,
                        borderColor: active ? theme.colors.text : 'transparent',
                      },
                    ]}
                  >
                    {active ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
                  </Pressable>
                );
              })}
              <TextField
                value={draft.tint}
                onChangeText={(tint) => patch({ tint })}
                placeholder="#4169F5"
                autoCapitalize="none"
                autoCorrect={false}
                containerStyle={{ flex: 1, minWidth: 90 }}
              />
            </View>
            {error ? (
              <AppText variant="caption" color="danger">
                {error}
              </AppText>
            ) : null}
            <View style={styles.formActions}>
              <Button
                label="Vazgeç"
                size="sm"
                variant="secondary"
                fullWidth={false}
                onPress={onClose}
              />
              <Button label="Uygula" size="sm" fullWidth={false} onPress={submit} />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function SaveDialog({
  open,
  busy,
  onClose,
  onSave,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (reason: string) => void;
}) {
  const { theme } = useTheme();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (open) {
      setReason('');
      setError(null);
    }
  }, [open]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const submit = () => {
    if (reason.trim().length < 3) {
      setError('Gerekçe en az 3 karakter olmalı.');
      return;
    }
    onSave(reason.trim());
  };

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Pressable
          accessibilityLabel="Kapat"
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.colors.overlay }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.panel,
            styles.smallPanel,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={[styles.panelHead, { borderColor: theme.colors.divider }]}>
            <AppText variant="h3" style={{ flex: 1 }}>
              Abonelik ayarlarını kaydet
            </AppText>
            <IconButton accessibilityLabel="Kapat" name="close" size={18} onPress={onClose} />
          </View>
          <View style={{ padding: 14, gap: 10 }}>
            <AppText variant="caption" color="textSecondary">
              Değişen her ayar işlem kaydıyla yazılır; değişiklik tüm cihazlara kısa süre
              içinde yansır.
            </AppText>
            <TextField
              label="İşlem gerekçesi"
              value={reason}
              onChangeText={setReason}
              placeholder="Neden değiştiriliyor?"
              maxLength={400}
            />
            {error ? (
              <AppText variant="caption" color="danger">
                {error}
              </AppText>
            ) : null}
            <View style={styles.formActions}>
              <Button
                label="Vazgeç"
                size="sm"
                variant="secondary"
                fullWidth={false}
                onPress={onClose}
              />
              <Button label="Kaydet" size="sm" fullWidth={false} loading={busy} onPress={submit} />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  saveBar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
  },
  flagRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  fieldGrid: { gap: 10 },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  orderCol: { gap: 2 },
  benefitIcon: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemActions: { flexDirection: 'row', gap: 2 },
  previewCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    gap: 8,
    maxWidth: 420,
  },
  previewHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  iconChip: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  tintChip: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
  },
  modalRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  panel: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '86%',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  smallPanel: { maxWidth: 420 },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingTop: 4 },
});
