import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { AppText, Badge, Button, IconButton, TextField } from '@/components/ui';
import { AdminPage, AdminSection } from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { useAdminMe, useSettingSet, useSettings } from '@/features/admin/hooks/use-admin';
import {
  FEED_LAYOUT_SETTING_KEY,
  FEED_RAIL_CATALOG,
  FEED_ZONE_LABELS,
  parseFeedLayout,
  type FeedLayoutRail,
  type FeedZone,
} from '@/features/feed/layout';
import { featureFlagKeys } from '@/features/flags/hooks/use-feature-flags';
import { useTheme } from '@/theme/ThemeProvider';

const ZONES: FeedZone[] = ['above', 'below', 'inline'];

const ZONE_SUBTITLES: Record<FeedZone, string> = {
  above: 'Hikâyelerle paylaşım kartının arasında görünür',
  below: 'Paylaşım kartından hemen sonra, gönderilerden önce',
  inline: 'Belirlenen gönderi sırasının hemen arkasında, akışın içinde',
};

export default function AdminFeedLayoutScreen() {
  const { theme } = useTheme();
  const toast = useAdminToast();
  const queryClient = useQueryClient();
  const me = useAdminMe();
  const canManage = (me.data?.permissions ?? []).includes('settings.manage');
  const settings = useSettings();
  const mutation = useSettingSet();

  const [items, setItems] = useState<FeedLayoutRail[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);

  const serverValue = useMemo(() => {
    const row = (settings.data ?? []).find((item) => item.key === FEED_LAYOUT_SETTING_KEY);
    return row?.value;
  }, [settings.data]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!settings.data || items !== null) return;
    setItems(parseFeedLayout(serverValue));
  }, [settings.data, items, serverValue]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const groups = useMemo(() => {
    const list = items ?? [];
    return ZONES.map((zone) => ({
      zone,
      items: list.filter((item) => item.zone === zone).sort((a, b) => a.order - b.order),
    }));
  }, [items]);

  const patch = (id: string, update: Partial<FeedLayoutRail>) => {
    setItems((current) =>
      (current ?? []).map((item) => (item.id === id ? { ...item, ...update } : item)),
    );
    setDirty(true);
  };

  const move = (item: FeedLayoutRail, direction: -1 | 1) => {
    if (!items) return;
    const zoneItems = groups.find((group) => group.zone === item.zone)?.items ?? [];
    const index = zoneItems.findIndex((entry) => entry.id === item.id);
    const neighbor = zoneItems[index + direction];
    if (!neighbor) return;
    setItems(
      items.map((entry) => {
        if (entry.id === item.id) return { ...entry, order: neighbor.order };
        if (entry.id === neighbor.id) return { ...entry, order: item.order };
        return entry;
      }),
    );
    setDirty(true);
  };

  const changeZone = (item: FeedLayoutRail, zone: FeedZone) => {
    if (zone === item.zone) return;
    const siblings = (items ?? []).filter((entry) => entry.zone === zone);
    const maxOrder = Math.max(0, ...siblings.map((entry) => entry.order)) + 10;
    patch(item.id, { zone, order: maxOrder });
  };

  const resetDefaults = () => {
    setItems(FEED_RAIL_CATALOG.map((meta) => ({ id: meta.id, ...meta.default })));
    setDirty(true);
  };

  const save = async (reason: string) => {
    if (!items) return;
    // Sıraları bölge başına 10'ar artan değerlerle normalize et: araya
    // giren raylar için boşluk kalır.
    const normalized = groups.flatMap((group) =>
      group.items.map((item, index) => ({ ...item, order: (index + 1) * 10 })),
    );
    try {
      await mutation.mutateAsync({
        key: FEED_LAYOUT_SETTING_KEY,
        value: { version: 1, rails: normalized },
        reason,
      });
      setItems(normalized);
      setDirty(false);
      setReasonOpen(false);
      toast.success('Akış düzeni kaydedildi. Değişiklik anlık olarak cihazlara yansır.');
      void queryClient.invalidateQueries({ queryKey: featureFlagKeys.publicSettings });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Düzen kaydedilemedi.');
    }
  };

  const preview = useMemo(() => {
    if (!items) return [];
    const byZone = (zone: FeedZone) =>
      items
        .filter((item) => item.zone === zone && item.enabled)
        .sort((a, b) => a.order - b.order)
        .map((item) => {
          const meta = FEED_RAIL_CATALOG.find((rail) => rail.id === item.id);
          return { id: item.id, title: meta?.title ?? item.id, after: item.after };
        });
    return [
      { kind: 'fixed' as const, label: 'Hikâyeler' },
      ...byZone('above').map((rail) => ({ kind: 'rail' as const, ...rail })),
      { kind: 'fixed' as const, label: 'Paylaşım kartı' },
      ...byZone('below').map((rail) => ({ kind: 'rail' as const, ...rail })),
      ...byZone('inline').map((rail) => ({
        kind: 'rail' as const,
        id: rail.id,
        title: `${rail.title} — ${rail.after ?? 3}. gönderiden sonra`,
      })),
      { kind: 'fixed' as const, label: 'Gönderiler' },
    ];
  }, [items]);

  return (
    <AdminPage
      title="Akış Düzeni"
      subtitle="Akış sayfasında hangi pencere rayının nerede ve hangi sırada görüneceğini buradan yönetirsin. Değişiklikler kaydedildiğinde bütün cihazlara anında yansır."
      refreshing={settings.isRefetching}
      onRefresh={() => void settings.refetch()}
      actions={
        <Badge
          label={!canManage ? 'Salt okunur' : dirty ? 'Kaydedilmemiş değişiklik' : 'Güncel'}
          tone={!canManage ? 'neutral' : dirty ? 'warning' : 'success'}
        />
      }
    >
      <AdminSection
        title="Akış krokisi"
        subtitle="Yukarıdan aşağıya akışın görünümü — renkli satırlar senin rayların, gri satırlar sabit bölümler"
      >
        <View style={styles.preview}>
          {preview.map((entry, index) =>
            entry.kind === 'fixed' ? (
              <View
                key={`fixed-${index}`}
                style={[styles.previewFixed, { backgroundColor: theme.colors.surfaceMuted }]}
              >
                <AppText variant="caption" color="textTertiary">
                  {entry.label}
                </AppText>
              </View>
            ) : (
              <View
                key={entry.id}
                style={[
                  styles.previewRail,
                  { backgroundColor: theme.colors.primarySoft, borderColor: theme.colors.primary },
                ]}
              >
                <Ionicons name="albums-outline" size={12} color={theme.colors.primaryDeep} />
                <AppText variant="caption" color="primaryDeep">
                  {entry.title}
                </AppText>
              </View>
            ),
          )}
        </View>
      </AdminSection>
      {canManage ? (
        <View style={styles.saveBar}>
          <Button
            label="Varsayılanlara dön"
            size="sm"
            variant="outline"
            fullWidth={false}
            leftIcon={<Ionicons name="refresh" size={15} color={theme.colors.primary} />}
            onPress={resetDefaults}
          />
          <Button
            label="Kaydet"
            size="sm"
            fullWidth={false}
            disabled={!dirty || items === null}
            onPress={() => setReasonOpen(true)}
          />
        </View>
      ) : null}

      {settings.isError ? (
        <View style={[styles.errorCard, { backgroundColor: theme.colors.dangerSoft }]}>
          <Ionicons name="alert-circle-outline" size={18} color={theme.colors.danger} />
          <AppText variant="caption" color="danger" style={{ flex: 1 }}>
            Akış düzeni ayarı yüklenemedi. Yenilemeyi deneyin; sorun sürerse hesabınızın bu sayfayı
            görüntüleme yetkisi olmayabilir.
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

      {groups.map((group) =>
        group.items.length > 0 ? (
          <AdminSection
            key={group.zone}
            title={FEED_ZONE_LABELS[group.zone]}
            subtitle={`${ZONE_SUBTITLES[group.zone]} · ${group.items.length} ray`}
          >
            {group.items.map((item, index) => {
              const meta = FEED_RAIL_CATALOG.find((rail) => rail.id === item.id);
              if (!meta) return null;
              return (
                <View key={item.id} style={[styles.itemRow, { borderColor: theme.colors.divider }]}>
                  <View style={styles.orderCol}>
                    <IconButton
                      name="chevron-up"
                      size={14}
                      accessibilityLabel={`${meta.title} yukarı taşı`}
                      disabled={!canManage || index === 0}
                      onPress={() => move(item, -1)}
                    />
                    <IconButton
                      name="chevron-down"
                      size={14}
                      accessibilityLabel={`${meta.title} aşağı taşı`}
                      disabled={!canManage || index === group.items.length - 1}
                      onPress={() => move(item, 1)}
                    />
                  </View>
                  <View
                    style={[
                      styles.railIcon,
                      {
                        backgroundColor: item.enabled
                          ? theme.colors.primarySoft
                          : theme.colors.surfaceMuted,
                      },
                    ]}
                  >
                    <Ionicons
                      name={meta.icon as never}
                      size={16}
                      color={item.enabled ? theme.colors.primaryDeep : theme.colors.textTertiary}
                    />
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.itemTitle}>
                      <AppText variant="bodyStrong">{meta.title}</AppText>
                      {!item.enabled ? <Badge label="Gizli" tone="neutral" /> : null}
                    </View>
                    <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                      {meta.description}
                    </AppText>
                    <View style={styles.zoneChips}>
                      {meta.zones.map((zone) => (
                        <Pressable
                          key={zone}
                          accessibilityRole="button"
                          accessibilityLabel={`${meta.title} → ${FEED_ZONE_LABELS[zone]}`}
                          disabled={!canManage}
                          onPress={() => changeZone(item, zone)}
                          style={[
                            styles.zoneChip,
                            {
                              backgroundColor:
                                item.zone === zone
                                  ? theme.colors.primary
                                  : theme.colors.surfaceMuted,
                            },
                          ]}
                        >
                          <AppText
                            variant="caption"
                            color={item.zone === zone ? 'onPrimary' : 'textSecondary'}
                          >
                            {FEED_ZONE_LABELS[zone]}
                          </AppText>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                  {item.zone === 'inline' ? (
                    <View style={styles.afterCol}>
                      <AppText variant="caption" color="textTertiary">
                        {item.after ?? 3}. gönderiden sonra
                      </AppText>
                      <View style={styles.afterRow}>
                        <IconButton
                          name="remove"
                          size={13}
                          accessibilityLabel="Sırayı azalt"
                          disabled={!canManage || (item.after ?? 1) <= 1}
                          onPress={() => patch(item.id, { after: (item.after ?? 2) - 1 })}
                        />
                        <AppText variant="bodyStrong" style={{ minWidth: 20, textAlign: 'center' }}>
                          {item.after ?? 3}
                        </AppText>
                        <IconButton
                          name="add"
                          size={13}
                          accessibilityLabel="Sırayı artır"
                          disabled={!canManage}
                          onPress={() => patch(item.id, { after: (item.after ?? 3) + 1 })}
                        />
                      </View>
                    </View>
                  ) : null}
                  <IconButton
                    name={item.enabled ? 'eye' : 'eye-off'}
                    size={17}
                    accessibilityLabel={
                      item.enabled ? `${meta.title} gizle` : `${meta.title} göster`
                    }
                    disabled={!canManage}
                    onPress={() => patch(item.id, { enabled: !item.enabled })}
                  />
                </View>
              );
            })}
          </AdminSection>
        ) : null,
      )}

      <ReasonModal
        open={reasonOpen}
        busy={mutation.isPending}
        onClose={() => setReasonOpen(false)}
        onSave={(reason) => void save(reason)}
      />
    </AdminPage>
  );
}

function ReasonModal({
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

  const submit = () => {
    if (reason.trim().length < 3) {
      setError('Gerekçe en az 3 karakter olmalı.');
      return;
    }
    setError(null);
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
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={[styles.panelHead, { borderColor: theme.colors.divider }]}>
            <AppText variant="h3" style={{ flex: 1 }}>
              Akış düzenini kaydet
            </AppText>
            <IconButton accessibilityLabel="Kapat" name="close" size={18} onPress={onClose} />
          </View>
          <View style={{ padding: 14, gap: 10 }}>
            <AppText variant="caption" color="textSecondary">
              Kaydettiğin düzen bütün cihazlarda akışa anında yansır; uygulamanın yeniden açılması
              gerekmez.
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
  preview: { gap: 6 },
  previewFixed: {
    borderRadius: 9,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  previewRail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 9,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 10,
  },
  saveBar: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end' },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  orderCol: { gap: 0 },
  railIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemTitle: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  zoneChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 2 },
  zoneChip: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4 },
  afterCol: { alignItems: 'center', gap: 2 },
  afterRow: { flexDirection: 'row', alignItems: 'center' },
  modalRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 14 },
  panel: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  panelHead: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
