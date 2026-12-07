import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { AppText, Badge, Button } from '@/components/ui';
import {
  AdminPage,
  AdminSection,
  AdminToolbar,
  FilterChips,
  Pager,
} from '@/features/admin/components/AdminPage';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { StatCard, StatGrid } from '@/features/admin/components/StatCard';
import { useAdminMe, useRichAnnouncements } from '@/features/admin/hooks/use-admin';
import type { AnnouncementListRow, AnnouncementStatus } from '@/features/admin/types';
import { ANNOUNCEMENT_TYPES } from '@/features/announcements/announcement-types';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr } from '@/utils/date';
import { useRouter } from '@/utils/router';

const STATUS: Record<AnnouncementStatus, { label: string; tone: 'neutral' | 'warning' | 'success' | 'danger' | 'accent' }> = {
  draft: { label: 'Taslak', tone: 'neutral' },
  scheduled: { label: 'Zamanlandı', tone: 'warning' },
  published: { label: 'Yayında', tone: 'success' },
  paused: { label: 'Duraklatıldı', tone: 'accent' },
  archived: { label: 'Arşiv', tone: 'neutral' },
};

const TYPE_LABELS = Object.fromEntries(ANNOUNCEMENT_TYPES.map((t) => [t.key, t.label]));

function audienceLabel(row: AnnouncementListRow): string {
  const a = row.audience ?? { type: 'all' };
  if (a.type === 'all') return 'Tüm kullanıcılar';
  const typeLabel =
    a.type === 'users'
      ? 'Seçili kullanıcılar'
      : a.type === 'district'
        ? 'İlçe'
        : a.type === 'app_version'
          ? 'Uygulama sürümü'
          : a.type;
  return a.value ? `${typeLabel}: ${a.value}` : typeLabel;
}

export default function AdminAnnouncementsScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const me = useAdminMe();
  const canManage = (me.data?.permissions ?? []).includes('announce.manage');
  const [status, setStatus] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const list = useRichAnnouncements({
    status,
    type,
    search,
    limit: 25,
    offset,
  });
  const stats = list.data?.stats;

  const columns: Column<AnnouncementListRow>[] = [
    {
      key: 'announcement',
      label: 'Duyuru',
      width: 2.6,
      render: (row) => (
        <View style={{ gap: 2, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {row.pinned ? (
              <Ionicons name="pin" size={12} color={theme.colors.primary} />
            ) : null}
            <AppText variant="caption" style={{ fontWeight: '700' }} numberOfLines={1}>
              {row.title}
            </AppText>
          </View>
          <AppText variant="caption" color="textTertiary" numberOfLines={1}>
            {TYPE_LABELS[row.type as keyof typeof TYPE_LABELS] ?? row.type}
            {row.subtitle ? ` · ${row.subtitle}` : ''}
          </AppText>
          <AppText variant="caption" color="textTertiary">
            {audienceLabel(row)} · {row.target_count.toLocaleString('tr-TR')} alıcı
          </AppText>
        </View>
      ),
    },
    {
      key: 'status',
      label: 'Durum',
      width: 0.8,
      render: (row) => (
        <View style={{ gap: 3 }}>
          <Badge label={STATUS[row.status].label} tone={STATUS[row.status].tone} />
          {row.status === 'scheduled' && row.publish_at ? (
            <AppText variant="caption" color="textTertiary">
              {formatDateTimeTr(row.publish_at)}
            </AppText>
          ) : null}
        </View>
      ),
    },
    {
      key: 'engagement',
      label: 'Etkileşim',
      width: 1,
      hideOnMobile: true,
      render: (row) => (
        <View style={{ gap: 1 }}>
          <AppText variant="caption" color="textSecondary">
            {row.viewed_count.toLocaleString('tr-TR')} görüntüleme
          </AppText>
          <AppText variant="caption" color="textTertiary">
            {row.read_count.toLocaleString('tr-TR')} okuma
            {row.target_count > 0
              ? ` · %${Math.round((row.read_count / row.target_count) * 100)}`
              : ''}
          </AppText>
        </View>
      ),
    },
    {
      key: 'push',
      label: 'Push',
      width: 0.6,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {row.push_enabled ? 'Açık' : 'Kapalı'}
        </AppText>
      ),
    },
    {
      key: 'date',
      label: 'Tarih',
      width: 1,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {row.published_at
            ? formatDateTimeTr(row.published_at)
            : formatDateTimeTr(row.created_at)}
        </AppText>
      ),
    },
    {
      key: 'actions',
      label: '',
      width: 0.7,
      render: (row) => (
        <Button
          label="Aç"
          size="sm"
          variant="ghost"
          fullWidth={false}
          onPress={() => router.push(`/admin/announcements/${row.id}` as never)}
        />
      ),
    },
  ];

  return (
    <AdminPage
      title="Duyuru Yönetimi"
      subtitle="Zengin içerikli duyurular, hedef kitleler, okuma takibi ve push bildirimleri."
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
      actions={
        <Button
          label="Yeni duyuru"
          size="sm"
          fullWidth={false}
          disabled={!canManage}
          leftIcon={<Ionicons name="add" size={15} color={theme.colors.onPrimary} />}
          onPress={() => router.push('/admin/announcements/new' as never)}
        />
      }
    >
      <StatGrid>
        <StatCard
          label="Taslak"
          value={String(stats?.draft ?? 0)}
          icon="document-text-outline"
          hint="Yayınlanmayı bekliyor"
        />
        <StatCard
          label="Zamanlanmış"
          value={String(stats?.scheduled ?? 0)}
          icon="time-outline"
          tone="warning"
          hint="Otomatik yayınlanacak"
        />
        <StatCard
          label="Yayında"
          value={String(stats?.published ?? 0)}
          icon="megaphone-outline"
          tone="success"
          hint={`${stats?.published_30d ?? 0} duyuru / 30 gün`}
        />
        <StatCard
          label="Duraklatılan"
          value={String(stats?.paused ?? 0)}
          icon="pause-circle-outline"
          tone={stats?.paused ? 'accent' : 'primary'}
          hint="Listede gizli"
        />
      </StatGrid>

      <AdminSection
        title="Duyurular"
        subtitle="Yayınlanan duyurular Bildirimler sayfasındaki Duyurular sekmesinde listelenir."
      >
        <AdminToolbar>
          <View
            style={[
              styles.searchWrap,
              { borderColor: theme.colors.border, backgroundColor: theme.colors.inputBackground },
            ]}
          >
            <Ionicons name="search" size={15} color={theme.colors.textTertiary} />
            <TextInput
              value={search}
              onChangeText={(value) => {
                setSearch(value);
                setOffset(0);
              }}
              placeholder="Başlık veya alt başlık ara…"
              placeholderTextColor={theme.colors.textTertiary}
              style={[styles.searchInput, { color: theme.colors.text }]}
            />
          </View>
        </AdminToolbar>
        <FilterChips
          options={[
            { key: '', label: 'Tümü' },
            ...Object.entries(STATUS).map(([key, value]) => ({ key, label: value.label })),
          ]}
          value={status ?? ''}
          onChange={(value) => {
            setStatus(value || null);
            setOffset(0);
          }}
        />
        <FilterChips
          options={[
            { key: '', label: 'Tüm türler' },
            ...ANNOUNCEMENT_TYPES.map((t) => ({ key: t.key, label: t.label })),
          ]}
          value={type ?? ''}
          onChange={(value) => {
            setType(value || null);
            setOffset(0);
          }}
        />
        <DataTable
          columns={columns}
          rows={list.data?.items ?? []}
          keyExtractor={(row) => row.id}
          loading={list.isLoading}
          onRowPress={(row) => router.push(`/admin/announcements/${row.id}` as never)}
          empty={
            <View style={[styles.empty, { borderColor: theme.colors.border }]}>
              <Ionicons name="megaphone-outline" size={22} color={theme.colors.textTertiary} />
              <AppText variant="body" color="textSecondary">
                Duyuru bulunamadı.
              </AppText>
            </View>
          }
        />
        {list.data ? (
          <Pager
            total={list.data.total}
            limit={list.data.limit}
            offset={list.data.offset}
            onChange={setOffset}
          />
        ) : null}
      </AdminSection>
    </AdminPage>
  );
}

const styles = StyleSheet.create({
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    minWidth: 240,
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
});
