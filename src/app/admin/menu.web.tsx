import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Badge, Button, IconButton, TextField } from '@/components/ui';
import { AdminPage, AdminSection } from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { useAdminMe, useSettingSet, useSettings } from '@/features/admin/hooks/use-admin';
import { featureFlagKeys } from '@/features/flags/hooks/use-feature-flags';
import {
  DRAWER_MENU_SETTING_KEY,
  DRAWER_SECTIONS,
  parseDrawerMenuConfig,
  resolveDrawerItems,
  type DrawerItem,
} from '@/features/navigation/drawer-menu';
import { useTheme } from '@/theme/ThemeProvider';

const TYPE_LABELS: Record<DrawerItem['type'], string> = {
  link: 'Bağlantı',
  store: 'Mağaza kartı',
  share: 'Davet kartı',
};

/**
 * Uygulama Menüsü — hamburger menü öğelerinin sırası, görünürlüğü ve
 * içeriği. Tek `drawer.menu` ayarı olarak kaydedilir; uygulama
 * `app_public_settings` üzerinden okur ve değişiklik bir sonraki ayar
 * tazelemesinde (en geç ~30 sn) cihazlara yansır.
 */
export default function AdminMenuScreen() {
  const { theme } = useTheme();
  const me = useAdminMe();
  const canManage = (me.data?.permissions ?? []).includes('settings.manage');
  const settings = useSettings();
  const toast = useAdminToast();
  const mutation = useSettingSet();
  const queryClient = useQueryClient();

  // Sunucudaki değer + yerel taslak: düzenlemeler "Kaydet" ile tek yazımda
  // gider (ayar RPC'si her çağrıda gerekçe ister).
  const [items, setItems] = useState<DrawerItem[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<DrawerItem | null>(null);
  const [reasonOpen, setReasonOpen] = useState(false);

  const serverValue = useMemo(() => {
    const row = (settings.data ?? []).find((item) => item.key === DRAWER_MENU_SETTING_KEY);
    return row?.value;
  }, [settings.data]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!settings.data || items !== null) return;
    setItems(resolveDrawerItems(parseDrawerMenuConfig(serverValue)));
  }, [settings.data, items, serverValue]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const groups = useMemo(() => {
    const list = items ?? [];
    return DRAWER_SECTIONS.map((section) => ({
      section,
      items: list
        .filter((item) => item.section === section.key)
        .sort((a, b) => a.order - b.order),
    }));
  }, [items]);

  const update = (id: string, patch: Partial<DrawerItem>) => {
    setItems((current) =>
      (current ?? []).map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
    setDirty(true);
  };

  const move = (item: DrawerItem, direction: -1 | 1) => {
    if (!items) return;
    const sectionItems = groups
      .find((group) => group.section.key === item.section)
      ?.items ?? [];
    const index = sectionItems.findIndex((entry) => entry.id === item.id);
    const neighbor = sectionItems[index + direction];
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

  const addCustom = () => {
    const id = `custom-${Date.now()}`;
    const maxOrder = Math.max(0, ...(items ?? []).map((item) => item.order)) + 10;
    setEditing({
      id,
      section: 'kesfet',
      type: 'link',
      label: 'Yeni menü öğesi',
      hint: null,
      icon: 'link-outline',
      href: '/feed',
      url: null,
      module: null,
      tone: 'default',
      badge: null,
      hidden: false,
      order: maxOrder,
    });
  };

  const applyEdit = (next: DrawerItem) => {
    setItems((current) => [
      ...(current ?? []).filter((item) => item.id !== next.id),
      next,
    ]);
    setDirty(true);
    setEditing(null);
  };

  const remove = (item: DrawerItem) => {
    setItems((current) => (current ?? []).filter((entry) => entry.id !== item.id));
    setDirty(true);
  };

  const isCustom = (item: DrawerItem) => item.id.startsWith('custom-');

  const save = async (reason: string) => {
    if (!items) return;
    // Kaydetmeden önce sıraları bölüm başına 10'ar artan değerlerle
    // normalize et: araya giren öğeler için boşluk kalır.
    const normalized = groups.flatMap((group) =>
      group.items.map((item, index) => ({ ...item, order: (index + 1) * 10 })),
    );
    try {
      await mutation.mutateAsync({
        key: DRAWER_MENU_SETTING_KEY,
        value: { version: 1, items: normalized },
        reason,
      });
      setItems(normalized);
      setDirty(false);
      setReasonOpen(false);
      toast.success('Menü kaydedildi. Değişiklik kısa süre içinde cihazlara yansır.');
      // Aynı oturumdaki istemci önbelleğini de tazele.
      void queryClient.invalidateQueries({ queryKey: featureFlagKeys.publicSettings });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Menü kaydedilemedi.');
    }
  };

  return (
    <AdminPage
      title="Uygulama Menüsü"
      subtitle="Hamburger menüdeki butonlar ve mağaza/davet kartları: sıralama, görünürlük ve bağlantı düzenleme."
      refreshing={settings.isRefetching}
      onRefresh={() => void settings.refetch()}
      actions={
        <Badge
          label={
            !canManage ? 'Salt okunur' : dirty ? 'Kaydedilmemiş değişiklik' : 'Güncel'
          }
          tone={!canManage ? 'neutral' : dirty ? 'warning' : 'success'}
        />
      }
    >
      {canManage ? (
        <View style={styles.saveBar}>
          <Button
            label="Yeni öğe ekle"
            size="sm"
            variant="outline"
            fullWidth={false}
            leftIcon={<Ionicons name="add" size={16} color={theme.colors.primary} />}
            onPress={addCustom}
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
            Menü ayarı yüklenemedi. `settings.view` yetkinizi kontrol edin.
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
            key={group.section.key}
            title={group.section.title}
            subtitle={`${group.items.length} öğe`}
          >
            {group.items.map((item, index) => (
              <View
                key={item.id}
                style={[styles.itemRow, { borderColor: theme.colors.divider }]}
              >
                <View style={styles.orderCol}>
                  <IconButton
                    name="chevron-up"
                    size={16}
                    accessibilityLabel={`${item.label ?? item.id} yukarı taşı`}
                    disabled={!canManage || index === 0}
                    onPress={() => move(item, -1)}
                  />
                  <IconButton
                    name="chevron-down"
                    size={16}
                    accessibilityLabel={`${item.label ?? item.id} aşağı taşı`}
                    disabled={!canManage || index === group.items.length - 1}
                    onPress={() => move(item, 1)}
                  />
                </View>
                <Ionicons
                  name={(item.icon ?? 'ellipse-outline') as never}
                  size={17}
                  color={item.hidden ? theme.colors.textTertiary : theme.colors.textSecondary}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <View style={styles.itemTitle}>
                    <AppText
                      variant="caption"
                      style={{ fontWeight: '700', opacity: item.hidden ? 0.5 : 1 }}
                      numberOfLines={1}
                    >
                      {item.label ?? item.id}
                    </AppText>
                    <Badge label={TYPE_LABELS[item.type]} tone="neutral" />
                    {item.module ? <Badge label={`module.${item.module}`} tone="accent" /> : null}
                    {item.hidden ? <Badge label="gizli" tone="danger" /> : null}
                    {isCustom(item) ? <Badge label="özel" tone="primary" /> : null}
                  </View>
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    {item.hint ?? item.href ?? item.url ?? ''}
                  </AppText>
                </View>
                {canManage ? (
                  <View style={styles.itemActions}>
                    <IconButton
                      name={item.hidden ? 'eye-off-outline' : 'eye-outline'}
                      size={16}
                      accessibilityLabel={item.hidden ? 'Göster' : 'Gizle'}
                      onPress={() => update(item.id, { hidden: !item.hidden })}
                    />
                    <IconButton
                      name="create-outline"
                      size={16}
                      accessibilityLabel="Düzenle"
                      onPress={() => setEditing(item)}
                    />
                    {isCustom(item) ? (
                      <IconButton
                        name="trash-outline"
                        size={16}
                        color={theme.colors.danger}
                        accessibilityLabel="Sil"
                        onPress={() => remove(item)}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            ))}
          </AdminSection>
        ) : null,
      )}

      <ItemEditor
        item={editing}
        sections={DRAWER_SECTIONS}
        onClose={() => setEditing(null)}
        onSave={applyEdit}
      />
      <SaveDialog
        open={reasonOpen}
        busy={mutation.isPending}
        onClose={() => setReasonOpen(false)}
        onSave={(reason) => void save(reason)}
      />
    </AdminPage>
  );
}

function ItemEditor({
  item,
  sections,
  onClose,
  onSave,
}: {
  item: DrawerItem | null;
  sections: typeof DRAWER_SECTIONS;
  onClose: () => void;
  onSave: (item: DrawerItem) => void;
}) {
  const { theme } = useTheme();
  const [draft, setDraft] = useState<DrawerItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setError(null);
    setDraft(item ? { ...item } : null);
  }, [item]);
  /* eslint-enable react-hooks/set-state-in-effect */

  if (!item || !draft) return null;
  const patch = (next: Partial<DrawerItem>) => setDraft((current) => ({ ...current!, ...next }));

  const submit = () => {
    // Konsey etiketi boş bırakılırsa `konsey.display_name` ayarı kullanılır.
    if (!(draft.label ?? '').trim() && draft.id !== 'konsey') {
      setError('Etiket boş olamaz.');
      return;
    }
    if (draft.type === 'link' && !(draft.href ?? '').trim().startsWith('/')) {
      setError("Bağlantı hedefi '/' ile başlamalı (ör. /map).");
      return;
    }
    onSave({
      ...draft,
      label: draft.label?.trim() ?? draft.label,
      hint: draft.hint?.trim() || null,
      icon: draft.icon?.trim() || null,
      href: draft.href?.trim() || null,
      url: draft.url?.trim() || null,
      module: draft.module?.trim() || null,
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
            <View style={{ flex: 1 }}>
              <AppText variant="h3">Menü öğesini düzenle</AppText>
              <AppText variant="caption" color="textTertiary" style={{ fontFamily: 'monospace' }}>
                {item.id}
              </AppText>
            </View>
            <IconButton accessibilityLabel="Kapat" name="close" size={18} onPress={onClose} />
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 14, gap: 10 }}
          >
            <TextField
              label="Etiket"
              value={draft.label ?? ''}
              onChangeText={(label) => patch({ label })}
              maxLength={60}
              hint={
                draft.id === 'konsey'
                  ? 'Boş bırakılırsa topluluk adı ayarı kullanılır.'
                  : undefined
              }
            />
            <TextField
              label="İpucu (alt satır)"
              value={draft.hint ?? ''}
              onChangeText={(hint) => patch({ hint })}
              maxLength={120}
            />
            {draft.type === 'link' ? (
              <>
                <TextField
                  label="Simge (Ionicons adı)"
                  value={draft.icon ?? ''}
                  onChangeText={(icon) => patch({ icon })}
                  placeholder="map-outline"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TextField
                  label="Hedef rota"
                  value={draft.href ?? ''}
                  onChangeText={(href) => patch({ href })}
                  placeholder="/map"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TextField
                  label="Modül bayrağı (isteğe bağlı)"
                  value={draft.module ?? ''}
                  onChangeText={(module) => patch({ module })}
                  placeholder="map"
                  hint="Doluysa module.<ad> bayrağı kapalıyken öğe gizlenir."
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </>
            ) : (
              <TextField
                label="Bağlantı (URL)"
                value={draft.url ?? ''}
                onChangeText={(url) => patch({ url })}
                placeholder="https://…"
                hint={
                  draft.type === 'share'
                    ? 'Boş bırakılırsa platforma uygun varsayılan kullanılır.'
                    : undefined
                }
                autoCapitalize="none"
                autoCorrect={false}
              />
            )}
            <AppText variant="caption" color="textSecondary">
              Bölüm
            </AppText>
            <View style={styles.sectionChips}>
              {sections.map((section) => {
                const active = draft.section === section.key;
                return (
                  <Pressable
                    key={section.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => patch({ section: section.key })}
                    style={[
                      styles.sectionChip,
                      {
                        backgroundColor: active
                          ? theme.colors.primary
                          : theme.colors.surfaceMuted,
                        borderColor: active ? theme.colors.primary : theme.colors.border,
                      },
                    ]}
                  >
                    <AppText
                      variant="caption"
                      color={active ? 'onPrimary' : 'textSecondary'}
                    >
                      {section.title}
                    </AppText>
                  </Pressable>
                );
              })}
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
              <Button
                label="Uygula"
                size="sm"
                fullWidth={false}
                onPress={submit}
              />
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
              Menüyü kaydet
            </AppText>
            <IconButton accessibilityLabel="Kapat" name="close" size={18} onPress={onClose} />
          </View>
          <View style={{ padding: 14, gap: 10 }}>
            <AppText variant="caption" color="textSecondary">
              Değişiklik tek `drawer.menu` ayarı olarak yazılır ve tüm
              cihazlara kısa süre içinde yansır.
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
              <Button
                label="Kaydet"
                size="sm"
                fullWidth={false}
                loading={busy}
                onPress={submit}
              />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  orderCol: { gap: 0 },
  itemTitle: { flexDirection: 'row', alignItems: 'center', gap: 5, flexWrap: 'wrap' },
  itemActions: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  sectionChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  sectionChip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  modalRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 14 },
  panel: {
    width: '100%',
    maxWidth: 560,
    maxHeight: '88%',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  smallPanel: { maxWidth: 420 },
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
