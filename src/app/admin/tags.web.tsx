import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AppText, Badge, Button, TextField } from '@/components/ui';
import { AdminPage, AdminSection, AdminToolbar } from '@/features/admin/components/AdminPage';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { ReasonDialog } from '@/features/admin/components/ReasonDialog';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import {
  useAdminTagCategories,
  useAdminTags,
  useSaveTagCategory,
  useSetTagState,
} from '@/features/admin/hooks/use-admin';
import type { AdminTagCategory, AdminTagRow } from '@/features/admin/types';
import { useTheme } from '@/theme/ThemeProvider';

const TONES: { value: AdminTagCategory['tone']; label: string }[] = [
  { value: 'primary', label: 'Birincil' },
  { value: 'accent', label: 'Vurgu' },
  { value: 'success', label: 'Yeşil' },
  { value: 'warning', label: 'Sarı' },
  { value: 'danger', label: 'Kırmızı' },
  { value: 'info', label: 'Bilgi' },
];

type CategoryDraft = {
  id: string | null;
  slug: string;
  name: string;
  icon: string;
  tone: AdminTagCategory['tone'];
  sort_order: string;
  is_active: boolean;
};

const EMPTY_DRAFT: CategoryDraft = {
  id: null,
  slug: '',
  name: '',
  icon: 'pricetag-outline',
  tone: 'primary',
  sort_order: '0',
  is_active: true,
};

export default function AdminTagsScreen() {
  const { theme } = useTheme();
  const toast = useAdminToast();

  const [tab, setTab] = useState<'categories' | 'tags'>('categories');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<CategoryDraft | null>(null);
  const [banTarget, setBanTarget] = useState<AdminTagRow | null>(null);

  const categories = useAdminTagCategories();
  const tags = useAdminTags(query.trim());
  const saveCategory = useSaveTagCategory();
  const setTagState = useSetTagState();

  const submitDraft = () => {
    if (!draft) {
      return;
    }
    saveCategory.mutate(
      {
        id: draft.id,
        slug: draft.slug.trim() || null,
        name: draft.name.trim() || null,
        icon: draft.icon.trim() || null,
        tone: draft.tone,
        sort_order: Number(draft.sort_order) || 0,
        is_active: draft.is_active,
      },
      {
        onSuccess: () => {
          toast.success(draft.id ? 'Kategori güncellendi.' : 'Kategori oluşturuldu.');
          setDraft(null);
        },
        onError: (error) =>
          toast.error(error instanceof Error ? error.message : 'Kaydedilemedi.'),
      },
    );
  };

  const tagColumns: Column<AdminTagRow>[] = [
    {
      key: 'tag',
      label: 'Etiket',
      width: 2,
      render: (row) => (
        <View>
          <AppText variant="bodyStrong" numberOfLines={1}>
            #{row.display}
          </AppText>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {row.slug}
            {row.ban_reason ? ` · ${row.ban_reason}` : ''}
          </AppText>
        </View>
      ),
    },
    {
      key: 'usage',
      label: 'Kullanım',
      width: 0.9,
      align: 'right',
      render: (row) => (
        <AppText variant="bodyStrong">{row.usage_count}</AppText>
      ),
    },
    {
      key: 'followers',
      label: 'Bağlantı',
      width: 0.9,
      align: 'right',
      hideOnMobile: true,
      render: (row) => <AppText variant="caption">{row.follower_count}</AppText>,
    },
    {
      key: 'state',
      label: 'Durum',
      width: 1.4,
      render: (row) => (
        <View style={styles.badges}>
          {row.is_banned ? <Badge label="Yasaklı" tone="danger" /> : null}
          {row.is_hidden ? <Badge label="Gizli" tone="warning" /> : null}
          {!row.is_banned && !row.is_hidden ? <Badge label="Aktif" tone="success" /> : null}
        </View>
      ),
    },
    {
      key: 'actions',
      label: 'İşlem',
      width: 1.6,
      render: (row) => (
        <View style={styles.rowActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={row.is_hidden ? 'Etiketi görünür yap' : 'Etiketi gizle'}
            onPress={() =>
              setTagState.mutate(
                { tagId: row.id, is_hidden: !row.is_hidden },
                { onError: (e) => toast.error(e instanceof Error ? e.message : 'Hata') },
              )
            }
            style={({ pressed }) => [styles.actionBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons
              name={row.is_hidden ? 'eye-outline' : 'eye-off-outline'}
              size={16}
              color={theme.colors.textSecondary}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={row.is_banned ? 'Yasağı kaldır' : 'Etiketi yasakla'}
            onPress={() => {
              if (row.is_banned) {
                setTagState.mutate(
                  { tagId: row.id, is_banned: false },
                  { onError: (e) => toast.error(e instanceof Error ? e.message : 'Hata') },
                );
              } else {
                setBanTarget(row);
              }
            }}
            style={({ pressed }) => [styles.actionBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons
              name={row.is_banned ? 'checkmark-circle-outline' : 'ban-outline'}
              size={16}
              color={row.is_banned ? theme.colors.success : theme.colors.danger}
            />
          </Pressable>
        </View>
      ),
    },
  ];

  const categoryColumns: Column<AdminTagCategory>[] = [
    {
      key: 'cat',
      label: 'Kategori',
      width: 2,
      render: (row) => (
        <View style={styles.catCell}>
          <View style={[styles.catIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons name={row.icon as never} size={16} color={theme.colors.primaryDeep} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {row.name}
            </AppText>
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {row.slug} · {row.icon} · {row.tone}
            </AppText>
          </View>
        </View>
      ),
    },
    {
      key: 'order',
      label: 'Sıra',
      width: 0.7,
      align: 'right',
      render: (row) => <AppText variant="caption">{row.sort_order}</AppText>,
    },
    {
      key: 'content',
      label: 'İçerik',
      width: 0.8,
      align: 'right',
      render: (row) => <AppText variant="bodyStrong">{row.content_count}</AppText>,
    },
    {
      key: 'active',
      label: 'Durum',
      width: 0.9,
      render: (row) =>
        row.is_active ? <Badge label="Aktif" tone="success" /> : <Badge label="Kapalı" tone="neutral" />,
    },
    {
      key: 'actions',
      label: 'İşlem',
      width: 1.4,
      render: (row) => (
        <View style={styles.rowActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kategoriyi düzenle"
            onPress={() =>
              setDraft({
                id: row.id,
                slug: row.slug,
                name: row.name,
                icon: row.icon,
                tone: row.tone,
                sort_order: String(row.sort_order),
                is_active: row.is_active,
              })
            }
            style={({ pressed }) => [styles.actionBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="create-outline" size={16} color={theme.colors.primaryDeep} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={row.is_active ? 'Kategoriyi devre dışı bırak' : 'Kategoriyi etkinleştir'}
            onPress={() =>
              saveCategory.mutate(
                { id: row.id, is_active: !row.is_active },
                {
                  onSuccess: () =>
                    toast.success(row.is_active ? 'Kategori devre dışı.' : 'Kategori etkin.'),
                  onError: (e) => toast.error(e instanceof Error ? e.message : 'Hata'),
                },
              )
            }
            style={({ pressed }) => [styles.actionBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons
              name={row.is_active ? 'pause-circle-outline' : 'play-circle-outline'}
              size={17}
              color={row.is_active ? theme.colors.warning : theme.colors.success}
            />
          </Pressable>
        </View>
      ),
    },
  ];

  return (
    <AdminPage
      title="Etiket Yönetimi"
      subtitle="Konu kategorileri, etiket moderasyonu ve trend kontrolü"
      actions={
        <Button
          label="Yeni kategori"
          size="sm"
          fullWidth={false}
          onPress={() => setDraft(EMPTY_DRAFT)}
        />
      }
    >
      <AdminToolbar>
        <View style={[styles.tabs, { backgroundColor: theme.colors.surfaceMuted }]}>
          {(
            [
              { key: 'categories', label: 'Konu kategorileri' },
              { key: 'tags', label: 'Etiketler' },
            ] as const
          ).map((item) => {
            const active = tab === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                onPress={() => setTab(item.key)}
                style={[
                  styles.tabChip,
                  { backgroundColor: active ? theme.colors.surface : 'transparent' },
                ]}
              >
                <AppText variant="label" color={active ? 'text' : 'textTertiary'}>
                  {item.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        {tab === 'tags' ? (
          <View style={[styles.search, { backgroundColor: theme.colors.surfaceMuted }]}>
            <Ionicons name="search-outline" size={15} color={theme.colors.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Etiket ara (#trabzon)"
              placeholderTextColor={theme.colors.textTertiary}
              autoCapitalize="none"
              style={[styles.searchInput, { color: theme.colors.text }]}
            />
          </View>
        ) : null}
      </AdminToolbar>

      {tab === 'categories' ? (
        <AdminSection
          title="Konu kategorileri"
          subtitle="İçerik oluştururken kullanıcıya sunulan merkezi konu listesi"
        >
          <DataTable
            columns={categoryColumns}
            rows={categories.data?.items ?? []}
            keyExtractor={(row) => row.id}
            loading={categories.isLoading}
            empty="Kategori yok"
          />
        </AdminSection>
      ) : (
        <AdminSection
          title="Etiketler"
          subtitle="Kullanım sayısına göre sıralı; yasaklama içerik bağlarını koparır (içerik silinmez)"
        >
          <DataTable
            columns={tagColumns}
            rows={tags.data?.items ?? []}
            keyExtractor={(row) => row.id}
            loading={tags.isLoading}
            empty="Etiket bulunamadı"
          />
        </AdminSection>
      )}

      {draft ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setDraft(null)}>
          <View style={[styles.backdrop, { backgroundColor: theme.colors.overlay }]}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setDraft(null)}
              accessibilityLabel="Kapat"
            />
            <View
              style={[
                styles.sheet,
                { backgroundColor: theme.colors.surfaceElevated, borderColor: theme.colors.border },
              ]}
            >
              <AppText variant="h3">{draft.id ? 'Kategoriyi düzenle' : 'Yeni kategori'}</AppText>
              <TextField
                label="Slug"
                placeholder="ornegin: kultur-sanat"
                value={draft.slug}
                onChangeText={(value) =>
                  setDraft((d) => (d ? { ...d, slug: value.toLowerCase().replace(/\s+/g, '-') } : d))
                }
                editable={!draft.id}
                hint="Küçük harf, rakam ve tire; 2-48 karakter. Oluşturulduktan sonra değişmez."
              />
              <TextField
                label="Ad"
                placeholder="Kültür Sanat"
                value={draft.name}
                onChangeText={(value) => setDraft((d) => (d ? { ...d, name: value } : d))}
              />
              <View style={styles.twoCol}>
                <TextField
                  label="İkon (Ionicons)"
                  placeholder="pricetag-outline"
                  value={draft.icon}
                  onChangeText={(value) => setDraft((d) => (d ? { ...d, icon: value } : d))}
                  containerStyle={styles.flex}
                />
                <TextField
                  label="Sıra"
                  placeholder="0"
                  value={draft.sort_order}
                  onChangeText={(value) =>
                    setDraft((d) => (d ? { ...d, sort_order: value.replace(/[^\d-]/g, '') } : d))
                  }
                  keyboardType="number-pad"
                  containerStyle={styles.flex}
                />
              </View>
              <View>
                <AppText variant="caption" color="textTertiary" style={styles.toneLabel}>
                  Ton
                </AppText>
                <View style={styles.toneRow}>
                  {TONES.map((tone) => {
                    const active = draft.tone === tone.value;
                    return (
                      <Pressable
                        key={tone.value}
                        accessibilityRole="button"
                        onPress={() => setDraft((d) => (d ? { ...d, tone: tone.value } : d))}
                        style={[
                          styles.toneChip,
                          {
                            backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
                            borderColor: active ? theme.colors.primary : theme.colors.border,
                          },
                        ]}
                      >
                        <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
                          {tone.label}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <View style={styles.sheetActions}>
                <Button
                  label="Vazgeç"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => setDraft(null)}
                  style={styles.flex}
                />
                <Button
                  label={draft.id ? 'Kaydet' : 'Oluştur'}
                  size="sm"
                  fullWidth={false}
                  loading={saveCategory.isPending}
                  onPress={submitDraft}
                  style={styles.flex}
                />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}

      <ReasonDialog
        visible={banTarget !== null}
        title={`#${banTarget?.display ?? ''} etiketini yasakla`}
        description="Etiket arama ve trendlerden düşer; içerik bağları koparılır ama gönderiler silinmez."
        confirmLabel="Yasakla"
        destructive
        loading={setTagState.isPending}
        onCancel={() => setBanTarget(null)}
        onConfirm={({ reason }) => {
          if (!banTarget) {
            return;
          }
          setTagState.mutate(
            { tagId: banTarget.id, is_banned: true, reason },
            {
              onSuccess: () => {
                toast.success('Etiket yasaklandı.');
                setBanTarget(null);
              },
              onError: (e) => toast.error(e instanceof Error ? e.message : 'Hata'),
            },
          );
        }}
      />
    </AdminPage>
  );
}

const styles = StyleSheet.create({
  tabs: { borderRadius: 10, flexDirection: 'row', padding: 3, alignSelf: 'flex-start' },
  tabChip: { borderRadius: 8, paddingHorizontal: 14, paddingVertical: 7 },
  search: {
    alignItems: 'center',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minWidth: 220,
  },
  searchInput: { flex: 1, fontSize: 14, padding: 0 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  rowActions: { flexDirection: 'row', gap: 8 },
  actionBtn: { padding: 6 },
  catCell: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  catIcon: {
    alignItems: 'center',
    borderRadius: 10,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  backdrop: { alignItems: 'center', flex: 1, justifyContent: 'center', padding: 18 },
  sheet: {
    borderRadius: 18,
    borderWidth: 1,
    gap: 12,
    maxWidth: 460,
    padding: 18,
    width: '100%',
  },
  twoCol: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  toneLabel: { marginBottom: 6 },
  toneRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  toneChip: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  sheetActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
});
