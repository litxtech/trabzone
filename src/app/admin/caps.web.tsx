import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { AppText, Badge, Button } from '@/components/ui';
import {
  AdminPage,
  AdminSection,
  AdminToolbar,
  FilterChips,
} from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { MediaThumb, PersonCell } from '@/features/admin/components/Media';
import { StatCard, StatGrid } from '@/features/admin/components/StatCard';
import { useSession } from '@/stores/auth-store';
import {
  useAdminCapsPosts,
  useAdminCapsTemplates,
  useCapsAdminMutations,
  useCapsAdminStats,
  useCapsCategories,
} from '@/features/caps/hooks/use-caps';
import type { CapsPost, CapsTemplate, CapsZone } from '@/features/caps/types';
import { publicMediaUrl, uploadMedia } from '@/features/media/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { toMessage } from '@/utils/error-message';
import { formatDateTr } from '@/utils/date';

const number = (value: number | undefined) =>
  new Intl.NumberFormat('tr-TR').format(value ?? 0);

const statusLabel = (status: string) =>
  status === 'active' ? 'Yayında' : status === 'removed' ? 'Kaldırıldı' : 'Silindi';
const statusTone = (status: string): 'success' | 'danger' | 'warning' =>
  status === 'active' ? 'success' : status === 'removed' ? 'warning' : 'danger';

export default function AdminCapsScreen() {
  const { theme } = useTheme();
  const toast = useAdminToast();
  const session = useSession();
  const myId = session?.user?.id ?? '';

  const stats = useCapsAdminStats();
  const categories = useCapsCategories();
  const templates = useAdminCapsTemplates();
  const [postStatus, setPostStatus] = useState<'active' | 'removed' | 'all'>('active');
  const posts = useAdminCapsPosts(postStatus === 'all' ? null : postStatus);
  const mutations = useCapsAdminMutations();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CapsTemplate | null>(null);
  const [form, setForm] = useState({
    title: '',
    category: '',
    featured: false,
    active: true,
    topY: 0.04,
    bottomY: 0.78,
  });
  const [imageFile, setImageFile] = useState<{ uri: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const openCreate = () => {
    setEditing(null);
    setForm({ title: '', category: categories.data?.[0]?.key ?? '', featured: false, active: true, topY: 0.04, bottomY: 0.78 });
    setImageFile(null);
    setFormOpen(true);
  };

  const openEdit = (tpl: CapsTemplate) => {
    setEditing(tpl);
    const top = tpl.zones.find((z) => z.key === 'top');
    const bottom = tpl.zones.find((z) => z.key === 'bottom');
    setForm({
      title: tpl.title,
      category: tpl.category_key,
      featured: tpl.is_featured,
      active: tpl.is_active,
      topY: top?.y ?? 0.04,
      bottomY: bottom?.y ?? 0.78,
    });
    setImageFile(null);
    setFormOpen(true);
  };

  const pickImage = () => {
    if (!fileInput.current) {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/png,image/jpeg,image/webp';
      input.onchange = () => {
        const file = input.files?.[0];
        if (file) {
          setImageFile({ uri: URL.createObjectURL(file), name: file.name });
        }
        input.value = '';
      };
      fileInput.current = input;
    }
    fileInput.current.click();
  };

  const saveTemplate = async () => {
    if (!form.title.trim() || !form.category) {
      toast.error('Başlık ve kategori zorunlu.');
      return;
    }
    if (!editing && !imageFile) {
      toast.error('Şablon görseli seçilmedi.');
      return;
    }
    setSaving(true);
    try {
      let imagePath: string | undefined;
      if (imageFile) {
        const uploaded = await uploadMedia({
          bucket: 'caps',
          folder: myId,
          uri: imageFile.uri,
          mime: 'image/png',
          fileName: imageFile.name,
          compressImages: false,
        });
        if (!uploaded.ok) {
          toast.error(uploaded.error.message);
          return;
        }
        imagePath = uploaded.data.path;
      }
      const zones: CapsZone[] = [
        { key: 'top', x: 0.05, y: form.topY, w: 0.9, h: 0.18 },
        { key: 'bottom', x: 0.05, y: form.bottomY, w: 0.9, h: 0.18 },
      ];
      const result = await mutations.upsertTemplate.mutateAsync({
        id: editing?.id ?? null,
        title: form.title.trim(),
        category: form.category,
        imagePath,
        zones,
        active: form.active,
        featured: form.featured,
      });
      if (!result.id) {
        toast.error('Şablon kaydedilemedi.');
        return;
      }
      toast.success(editing ? 'Şablon güncellendi.' : 'Şablon yayına alındı.');
      setFormOpen(false);
    } catch (error) {
      toast.error(toMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const templateColumns: Column<CapsTemplate>[] = [
    {
      key: 'template',
      label: 'Şablon',
      width: 2.6,
      render: (row) => (
        <View style={styles.cellRow}>
          <MediaThumb bucket="caps" path={row.image_path} icon="happy-outline" size={48} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="label" numberOfLines={1}>
              {row.title}
            </AppText>
            <View style={styles.badgeRow}>
              <Badge label={row.category_key} tone="neutral" />
              {row.is_featured ? <Badge label="Öne çıkan" tone="accent" /> : null}
              <Badge
                label={row.is_active ? 'Yayında' : 'Pasif'}
                tone={row.is_active ? 'success' : 'warning'}
              />
            </View>
          </View>
        </View>
      ),
    },
    {
      key: 'usage',
      label: 'Kullanım',
      width: 0.7,
      align: 'right',
      render: (row) => (
        <AppText variant="caption" color="textSecondary">
          {number(row.usage_count)}
        </AppText>
      ),
    },
    {
      key: 'actions',
      label: 'İşlem',
      width: 2,
      render: (row) => (
        <View style={styles.actionRow}>
          
          <Button
            label="Düzenle"
            variant="secondary"
            size="sm"
            onPress={() => openEdit(row)}
          />
          
          <Button
            label={row.is_featured ? 'Öne çıkarma' : 'Öne çıkar'}
            variant="ghost"
            size="sm"
            onPress={() =>
              mutations.upsertTemplate.mutate(
                { id: row.id, featured: !row.is_featured },
                {
                  onSuccess: () => toast.success('Güncellendi.'),
                  onError: (e) => toast.error(toMessage(e)),
                },
              )
            }
          />
          
          <Button
            label={row.is_active ? 'Yayından kaldır' : 'Yayına al'}
            variant="ghost"
            size="sm"
            onPress={() =>
              mutations.upsertTemplate.mutate(
                { id: row.id, active: !row.is_active },
                {
                  onSuccess: () =>
                    toast.success(row.is_active ? 'Şablon yayından kaldırıldı.' : 'Şablon yayında.'),
                  onError: (e) => toast.error(toMessage(e)),
                },
              )
            }
          />
          
          <Button
            label="Sil"
            variant="ghost"
            size="sm"
            onPress={() => {
              if (!globalThis.confirm?.(`"${row.title}" şablonu silinsin mi?`)) {
                return;
              }
              mutations.deleteTemplate.mutate(row.id, {
                onSuccess: () => toast.success('Şablon silindi.'),
                onError: (e) => toast.error(toMessage(e)),
              });
            }}
          />
        </View>
      ),
    },
  ];

  const postColumns: Column<CapsPost>[] = [
    {
      key: 'caps',
      label: 'Caps',
      width: 2.6,
      render: (row) => (
        <View style={styles.cellRow}>
          <MediaThumb bucket="caps" path={row.thumb_path || row.image_path} icon="happy-outline" size={48} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText variant="caption" numberOfLines={2}>
              {row.caption || row.top_text || '(açıklamasız)'}
            </AppText>
            <View style={styles.badgeRow}>
              <Badge label={statusLabel(row.status)} tone={statusTone(row.status)} />
              {row.repost_of ? <Badge label="Repost" tone="neutral" /> : null}
            </View>
          </View>
        </View>
      ),
    },
    {
      key: 'author',
      label: 'Üretici',
      width: 1.4,
      render: (row) => (
        <PersonCell
          name={`${row.author_first_name ?? ''} ${row.author_last_name ?? ''}`.trim() || `@${row.author_username}`}
          username={row.author_username}
          avatar={row.author_avatar_path}
        />
      ),
    },
    {
      key: 'engagement',
      label: 'Etkileşim',
      width: 1.2,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {number(row.like_count)} beğeni · {number(row.comment_count)} yorum · {number(row.view_count)} görüntülenme
        </AppText>
      ),
    },
    {
      key: 'date',
      label: 'Tarih',
      width: 0.9,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {formatDateTr(row.created_at)}
        </AppText>
      ),
    },
    {
      key: 'actions',
      label: 'İşlem',
      width: 1.6,
      render: (row) => (
        <View style={styles.actionRow}>
          {row.status === 'active' ? (
            
          <Button
              label="Kaldır"
              variant="secondary"
              size="sm"
              onPress={() =>
                mutations.postAction.mutate(
                  { id: row.id, action: 'remove' },
                  {
                    onSuccess: () => toast.success('Caps yayından kaldırıldı.'),
                    onError: (e) => toast.error(toMessage(e)),
                  },
                )
              }
            />
          ) : row.status === 'removed' ? (
            
          <Button
              label="Geri al"
              variant="secondary"
              size="sm"
              onPress={() =>
                mutations.postAction.mutate(
                  { id: row.id, action: 'restore' },
                  {
                    onSuccess: () => toast.success('Caps tekrar yayında.'),
                    onError: (e) => toast.error(toMessage(e)),
                  },
                )
              }
            />
          ) : null}
          {row.status !== 'deleted' ? (
            
          <Button
              label="Sil"
              variant="ghost"
              size="sm"
              onPress={() => {
                if (!globalThis.confirm?.('Bu caps kalıcı olarak silinsin mi?')) {
                  return;
                }
                mutations.postAction.mutate(
                  { id: row.id, action: 'delete' },
                  {
                    onSuccess: () => toast.success('Caps silindi.'),
                    onError: (e) => toast.error(toMessage(e)),
                  },
                );
              }}
            />
          ) : null}
        </View>
      ),
    },
  ];

  const s = stats.data;
  const templateRows = useMemo(() => templates.data ?? [], [templates.data]);
  const postRows = useMemo(() => posts.data?.items ?? [], [posts.data]);

  return (
    <AdminPage
      title="Caps Yönetimi"
      subtitle="Şablon kütüphanesi, yayınlanan caps'ler ve kullanım istatistikleri."
      refreshing={stats.isRefetching || posts.isRefetching}
      onRefresh={() => {
        void stats.refetch();
        void posts.refetch();
        void templates.refetch();
      }}
      actions={
        <Button label="Yeni şablon" variant="primary" size="sm" onPress={openCreate} />
      }
    >
      <StatGrid>
        <StatCard label="Toplam caps" value={number(s?.total_posts)} icon="happy-outline" hint={`Bugün ${number(s?.today_posts)}`} />
        <StatCard label="Aktif üretici" value={number(s?.active_creators)} icon="people-outline" tone="primary" />
        <StatCard label="Şablon" value={number(s?.active_templates)} icon="albums-outline" hint={`Toplam ${number(s?.templates)}`} />
        <StatCard label="Beğeni" value={number(s?.likes)} icon="heart-outline" tone="success" />
        <StatCard label="Yorum" value={number(s?.comments)} icon="chatbubble-outline" />
        <StatCard label="Paylaşım" value={number(s?.shares)} icon="paper-plane-outline" />
        <StatCard label="Görüntülenme" value={number(s?.views)} icon="eye-outline" />
      </StatGrid>

      {(s?.top_templates?.length ?? 0) > 0 ? (
        <AdminSection title="En çok kullanılan şablonlar">
          <View style={styles.topList}>
            {s!.top_templates.slice(0, 5).map((item, index) => (
              <View key={item.id} style={styles.topRow}>
                <AppText variant="caption" color="textTertiary" style={{ width: 18 }}>
                  {index + 1}.
                </AppText>
                <AppText variant="label" style={{ flex: 1 }} numberOfLines={1}>
                  {item.title}
                </AppText>
                <AppText variant="caption" color="textSecondary">
                  {number(item.usage_count)} kullanım
                </AppText>
              </View>
            ))}
          </View>
        </AdminSection>
      ) : null}

      <AdminSection
        title="Şablon kütüphanesi"
        subtitle="Kullanıcıların caps ürettiği hazır görseller. Yeni şablon eklemek uygulama güncellemesi gerektirmez."
      >
        <DataTable
          columns={templateColumns}
          rows={templateRows}
          keyExtractor={(row) => row.id}
          loading={templates.isLoading}
          empty={
            <AppText variant="body" color="textSecondary" align="center">
              Henüz şablon yok — “Yeni şablon” ile ilk görseli ekle.
            </AppText>
          }
        />
      </AdminSection>

      <AdminSection title="Yayınlanan caps'ler" subtitle="İçerik moderasyonu: kaldır, geri al veya sil.">
        <AdminToolbar>
          <FilterChips
            options={[
              { key: 'active' as const, label: 'Yayında' },
              { key: 'removed' as const, label: 'Kaldırılan' },
              { key: 'all' as const, label: 'Tümü' },
            ]}
            value={postStatus}
            onChange={setPostStatus}
          />
        </AdminToolbar>
        <DataTable
          columns={postColumns}
          rows={postRows}
          keyExtractor={(row) => row.id}
          loading={posts.isLoading}
          empty={
            <AppText variant="body" color="textSecondary" align="center">
              Bu durumda caps yok.
            </AppText>
          }
        />
      </AdminSection>

      {/* Şablon formu */}
      <Modal visible={formOpen} transparent animationType="fade" onRequestClose={() => setFormOpen(false)}>
        <View style={[styles.modalBackdrop, { backgroundColor: 'rgba(4,8,18,0.55)' }]}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <AppText variant="h3">{editing ? 'Şablonu düzenle' : 'Yeni caps şablonu'}</AppText>

            <Pressable
              accessibilityRole="button"
              onPress={pickImage}
              style={[styles.imagePick, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted }]}
            >
              {imageFile ? (
                <Image source={{ uri: imageFile.uri }} style={StyleSheet.absoluteFill} resizeMode="contain" />
              ) : editing ? (
                <Image
                  source={{ uri: publicMediaUrl('caps', editing.image_path) ?? undefined }}
                  style={StyleSheet.absoluteFill}
                  resizeMode="contain"
                />
              ) : (
                <View style={styles.imagePickInner}>
                  <Ionicons name="cloud-upload-outline" size={26} color={theme.colors.textSecondary} />
                  <AppText variant="caption" color="textSecondary">
                    Şablon görseli seç (PNG/JPG)
                  </AppText>
                </View>
              )}
            </Pressable>

            <TextInput
              value={form.title}
              onChangeText={(value) => setForm((f) => ({ ...f, title: value }))}
              placeholder="Şablon başlığı"
              placeholderTextColor={theme.colors.textTertiary}
              maxLength={80}
              style={[styles.input, { color: theme.colors.text, borderColor: theme.colors.border, backgroundColor: theme.colors.inputBackground }]}
            />

            <AppText variant="caption" color="textSecondary">Kategori</AppText>
            <View style={styles.catWrap}>
              {(categories.data ?? []).map((cat) => {
                const activeCat = form.category === cat.key;
                return (
                  <Pressable
                    key={cat.key}
                    accessibilityRole="button"
                    onPress={() => setForm((f) => ({ ...f, category: cat.key }))}
                    style={[
                      styles.catChip,
                      {
                        backgroundColor: activeCat ? theme.colors.primarySoft : theme.colors.surfaceMuted,
                        borderColor: activeCat ? theme.colors.primary : theme.colors.border,
                      },
                    ]}
                  >
                    <AppText variant="caption" color={activeCat ? 'primaryDeep' : 'textSecondary'}>
                      {cat.label_tr}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.zoneRow}>
              <View style={{ flex: 1 }}>
                <AppText variant="caption" color="textSecondary">Üst yazı Y (0-1)</AppText>
                <TextInput
                  value={String(form.topY)}
                  onChangeText={(value) => setForm((f) => ({ ...f, topY: Number(value) || 0 }))}
                  keyboardType="decimal-pad"
                  style={[styles.input, { color: theme.colors.text, borderColor: theme.colors.border, backgroundColor: theme.colors.inputBackground }]}
                />
              </View>
              <View style={{ flex: 1 }}>
                <AppText variant="caption" color="textSecondary">Alt yazı Y (0-1)</AppText>
                <TextInput
                  value={String(form.bottomY)}
                  onChangeText={(value) => setForm((f) => ({ ...f, bottomY: Number(value) || 0 }))}
                  keyboardType="decimal-pad"
                  style={[styles.input, { color: theme.colors.text, borderColor: theme.colors.border, backgroundColor: theme.colors.inputBackground }]}
                />
              </View>
            </View>

            <View style={styles.checkRow}>
              <Pressable
                accessibilityRole="button"
                style={styles.check}
                onPress={() => setForm((f) => ({ ...f, active: !f.active }))}
              >
                <Ionicons
                  name={form.active ? 'checkbox' : 'square-outline'}
                  size={19}
                  color={form.active ? theme.colors.primary : theme.colors.textTertiary}
                />
                <AppText variant="body">Yayında</AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={styles.check}
                onPress={() => setForm((f) => ({ ...f, featured: !f.featured }))}
              >
                <Ionicons
                  name={form.featured ? 'checkbox' : 'square-outline'}
                  size={19}
                  color={form.featured ? theme.colors.primary : theme.colors.textTertiary}
                />
                <AppText variant="body">Öne çıkar</AppText>
              </Pressable>
            </View>

            <View style={styles.modalActions}>
              <Button label="Vazgeç" variant="secondary" onPress={() => setFormOpen(false)} />
              
          <Button
                label={saving ? 'Kaydediliyor…' : 'Kaydet'}
                variant="primary"
                onPress={() => void saveTemplate()}
                disabled={saving}
              />
            </View>
            {saving ? <ActivityIndicator color={theme.colors.primary} style={{ marginTop: 8 }} /> : null}
          </View>
        </View>
      </Modal>
    </AdminPage>
  );
}

const styles = StyleSheet.create({
  cellRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badgeRow: { flexDirection: 'row', gap: 6, marginTop: 4, flexWrap: 'wrap' },
  actionRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  topList: { gap: 6 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalBackdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  modalCard: {
    width: '100%',
    maxWidth: 460,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    gap: 12,
  },
  imagePick: {
    height: 180,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    overflow: 'hidden',
  },
  imagePickInner: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  catWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  catChip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  zoneRow: { flexDirection: 'row', gap: 10 },
  checkRow: { flexDirection: 'row', gap: 18 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
});
