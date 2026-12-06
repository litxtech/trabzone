import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Badge, Button, SelectSheet, Skeleton, TextField } from '@/components/ui';
import { AdminPage, AdminSection, FilterChips } from '@/features/admin/components/AdminPage';
import { useAdminMe } from '@/features/admin/hooks/use-admin';
import {
  AdminAccessDenied,
  AdminEmptyState,
  AdminQueryState,
} from '@/features/explore/admin/AdminExploreShared';
import { HELP_CATEGORY_MAP, STATUS_META, TRABZON_DISTRICTS } from '@/features/help/constants';
import {
  helpAdminNotices,
  helpAdminOverview,
  helpAdminRequestAction,
  helpAdminRequests,
  helpDispatchPendingNotices,
} from '@/features/help/services/help-service';
import type { HelpAdminNotice, HelpAdminRequest, HelpRequestStatus } from '@/features/help/types';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useTheme } from '@/theme/ThemeProvider';
import { unwrap } from '@/utils/result';
import { useRouter } from '@/utils/router';

type TabKey = 'overview' | 'requests' | 'resolution' | 'notices';
type AdminAction = Parameters<typeof helpAdminRequestAction>[1];

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Genel durum' },
  { key: 'requests', label: 'Çağrılar' },
  { key: 'resolution', label: 'Çözüm takibi' },
  { key: 'notices', label: 'Teşekkür duyuruları' },
];

const STATUS_TONE: Record<string, 'primary' | 'success' | 'warning' | 'danger' | 'neutral' | 'accent'> = {
  open: 'primary',
  in_progress: 'warning',
  resolved: 'success',
  review: 'warning',
  admin_closed: 'danger',
  cancelled: 'neutral',
  expired: 'neutral',
  closed: 'neutral',
  draft: 'neutral',
};

function statusLabel(status: string): string {
  return STATUS_META[status as HelpRequestStatus]?.label ?? status;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('tr-TR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function StatTile({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  const { theme } = useTheme();
  const color =
    tone === 'success'
      ? theme.colors.success
      : tone === 'danger'
        ? theme.colors.danger
        : tone === 'warning'
          ? theme.colors.warning
          : theme.colors.primaryDeep;
  return (
    <View style={[styles.statTile, { borderColor: theme.colors.border }]}>
      <AppText variant="h2" style={{ color }}>
        {value}
      </AppText>
      <AppText variant="caption" color="textTertiary" align="center">
        {label}
      </AppText>
    </View>
  );
}

export default function AdminHelpScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useAdminMe();
  const permissions = me.data?.permissions ?? [];
  const canView = permissions.includes('help.view');
  const canModerate = permissions.includes('help.moderate');

  const [tab, setTab] = useState<TabKey>('overview');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [districtFilter, setDistrictFilter] = useState<string | null>(null);
  const [districtSheet, setDistrictSheet] = useState(false);
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 350);
  const [noticeStatus, setNoticeStatus] = useState<string>('all');
  const [actionError, setActionError] = useState<string | null>(null);

  const overview = useQuery({
    queryKey: ['help', 'admin', 'overview'],
    queryFn: () => unwrap(helpAdminOverview()),
    enabled: canView,
    staleTime: 20_000,
  });

  const requests = useQuery({
    queryKey: ['help', 'admin', 'requests', statusFilter, categoryFilter, districtFilter, debouncedQuery],
    queryFn: () =>
      unwrap(
        helpAdminRequests({
          status: statusFilter === 'all' ? null : statusFilter,
          category: categoryFilter || null,
          district: districtFilter,
          query: debouncedQuery || null,
          limit: 50,
        }),
      ),
    enabled: canView && (tab === 'requests' || tab === 'resolution'),
    staleTime: 15_000,
  });

  const notices = useQuery({
    queryKey: ['help', 'admin', 'notices', noticeStatus],
    queryFn: () => unwrap(helpAdminNotices({ status: noticeStatus === 'all' ? null : noticeStatus })),
    enabled: canView && tab === 'notices',
    staleTime: 15_000,
  });

  const invalidate = () => {
    setActionError(null);
    void queryClient.invalidateQueries({ queryKey: ['help', 'admin'] });
  };

  const action = useMutation({
    mutationFn: ({ id, act, reason }: { id: string; act: AdminAction; reason?: string }) =>
      unwrap(helpAdminRequestAction(id, act, reason)),
    onSuccess: invalidate,
    onError: (e) => setActionError(e instanceof Error ? e.message : 'İşlem başarısız.'),
  });

  const dispatchNotices = useMutation({
    mutationFn: () => unwrap(helpDispatchPendingNotices()),
    onSuccess: invalidate,
    onError: (e) => setActionError(e instanceof Error ? e.message : 'Gönderim başarısız.'),
  });

  const requestItems = useMemo(() => requests.data?.items ?? [], [requests.data]);
  const resolutionItems = useMemo(
    () =>
      requestItems.filter(
        (r) =>
          r.status === 'resolved' ||
          r.status === 'review' ||
          (r.status === 'in_progress' && (r.helper_confirmed_at || r.requester_confirmed_at)),
      ),
    [requestItems],
  );

  const REQUEST_STATUSES = [
    'all',
    'open',
    'in_progress',
    'resolved',
    'review',
    'expired',
    'cancelled',
    'admin_closed',
  ];

  return (
    <AdminPage
      title="Dost Zorda Yönetim Merkezi"
      subtitle="Topluluk yardımlaşma çağrıları, teklifler, çözüm teyitleri ve teşekkür duyuruları. İşlemler denetim kaydına yazılır."
      refreshing={overview.isRefetching}
      onRefresh={() => {
        void overview.refetch();
        void requests.refetch();
        void notices.refetch();
      }}
      actions={
        <Button
          label="Dost Zorda'yı aç"
          size="sm"
          variant="outline"
          fullWidth={false}
          leftIcon={<Ionicons name="heart-half-outline" size={14} color={theme.colors.text} />}
          onPress={() => router.push('/help' as never)}
        />
      }
    >
      {me.isLoading ? (
        <View style={{ gap: 10 }}>
          <Skeleton height={120} radius={14} />
          <Skeleton height={220} radius={14} />
        </View>
      ) : !canView ? (
        <AdminAccessDenied message="Dost Zorda yönetim merkezi için help.view izni gerekir." />
      ) : (
        <View style={{ gap: 14 }}>
          <FilterChips options={TABS} value={tab} onChange={setTab} />

          {actionError ? (
            <View style={[styles.errorBox, { backgroundColor: theme.colors.dangerSoft }]}>
              <AppText variant="caption" color="danger">
                {actionError}
              </AppText>
            </View>
          ) : null}

          {tab === 'overview' ? (
            <AdminQueryState
              loading={overview.isLoading}
              error={overview.isError ? overview.error.message : null}
              onRetry={() => void overview.refetch()}
            >
              {overview.data ? (
                <>
                  <View style={styles.statGrid}>
                    <StatTile label="Toplam çağrı" value={overview.data.requests.total} />
                    <StatTile label="Aktif" value={overview.data.requests.active} tone="warning" />
                    <StatTile label="Çözülen" value={overview.data.requests.resolved} tone="success" />
                    <StatTile label="İncelemede" value={overview.data.requests.review} tone="danger" />
                    <StatTile label="Bugün" value={overview.data.requests.today} />
                    <StatTile label="Bildirim" value={overview.data.reports.help_requests} />
                  </View>
                  <View style={styles.statGrid}>
                    <StatTile label="Teklif" value={overview.data.offers.total} />
                    <StatTile label="Bekleyen teklif" value={overview.data.offers.pending} tone="warning" />
                    <StatTile
                      label="Çözüm oranı"
                      value={overview.data.resolution.rate != null ? `%${overview.data.resolution.rate}` : '—'}
                      tone="success"
                    />
                    <StatTile label="Çift teyit" value={overview.data.resolution.mutual_confirms} />
                    <StatTile label="Çelişki" value={overview.data.resolution.conflicts} tone="danger" />
                    <StatTile label="Gönderilen duyuru" value={overview.data.notices.sent} />
                  </View>
                  <View style={styles.twoCol}>
                    <AdminSection title="Kategori dağılımı">
                      {overview.data.categories.length === 0 ? (
                        <AppText variant="caption" color="textTertiary">Veri yok.</AppText>
                      ) : (
                        overview.data.categories.map((c) => (
                          <View key={c.category} style={styles.distRow}>
                            <AppText variant="body" style={styles.flex}>
                              {HELP_CATEGORY_MAP[c.category as keyof typeof HELP_CATEGORY_MAP]?.label ?? c.category}
                            </AppText>
                            <Badge label={String(c.count)} tone="primary" />
                          </View>
                        ))
                      )}
                    </AdminSection>
                    <AdminSection title="Bölgesel dağılım">
                      {overview.data.districts.length === 0 ? (
                        <AppText variant="caption" color="textTertiary">Veri yok.</AppText>
                      ) : (
                        overview.data.districts.slice(0, 8).map((d) => (
                          <View key={d.district} style={styles.distRow}>
                            <AppText variant="body" style={styles.flex}>
                              {d.district}
                            </AppText>
                            <Badge label={String(d.count)} tone="accent" />
                          </View>
                        ))
                      )}
                    </AdminSection>
                  </View>
                </>
              ) : null}
            </AdminQueryState>
          ) : null}

          {tab === 'requests' || tab === 'resolution' ? (
            <>
              <View style={styles.toolbarRow}>
                <View style={styles.flex}>
                  <TextField
                    placeholder="Başlık veya kullanıcı ara…"
                    value={query}
                    onChangeText={setQuery}
                    leftIcon="search-outline"
                  />
                </View>
                <Button
                  label={districtFilter ?? 'İlçe'}
                  size="sm"
                  variant="outline"
                  fullWidth={false}
                  leftIcon={<Ionicons name="map-outline" size={13} color={theme.colors.text} />}
                  onPress={() => setDistrictSheet(true)}
                />
              </View>
              {tab === 'requests' ? (
                <FilterChips
                  options={REQUEST_STATUSES.map((s) => ({ key: s, label: s === 'all' ? 'Tümü' : statusLabel(s) }))}
                  value={statusFilter}
                  onChange={setStatusFilter}
                />
              ) : null}
              <FilterChips
                options={[
                  { key: '', label: 'Tüm kategoriler' },
                  ...Object.values(HELP_CATEGORY_MAP).map((c) => ({ key: c.key, label: c.label })),
                ]}
                value={categoryFilter}
                onChange={setCategoryFilter}
              />

              <AdminQueryState
                loading={requests.isLoading}
                error={requests.isError ? requests.error.message : null}
                onRetry={() => void requests.refetch()}
                empty={
                  (tab === 'requests' ? requestItems : resolutionItems).length === 0 ? (
                    <AdminEmptyState title="Kayıt yok" text="Bu filtrelerde çağrı bulunamadı." />
                  ) : undefined
                }
              >
                {(tab === 'requests' ? requestItems : resolutionItems).map((r) => (
                  <RequestRow
                    key={r.id}
                    request={r}
                    canModerate={canModerate}
                    busy={action.isPending}
                    onAction={(act, reason) => action.mutate({ id: r.id, act, reason })}
                    onOpen={() => router.push(`/help/request/${r.id}` as never)}
                  />
                ))}
              </AdminQueryState>
            </>
          ) : null}

          {tab === 'notices' ? (
            <>
              <View style={styles.toolbarRow}>
                <FilterChips
                  options={[
                    { key: 'all', label: 'Tümü' },
                    { key: 'pending', label: 'Bekleyen' },
                    { key: 'sent', label: 'Gönderilen' },
                    { key: 'failed', label: 'Hatalı' },
                    { key: 'suppressed', label: 'Engellenen' },
                  ]}
                  value={noticeStatus}
                  onChange={setNoticeStatus}
                />
                <View style={styles.flex} />
                <Button
                  label="Bekleyenleri gönder"
                  size="sm"
                  variant="outline"
                  fullWidth={false}
                  loading={dispatchNotices.isPending}
                  disabled={!canModerate}
                  leftIcon={<Ionicons name="send-outline" size={13} color={theme.colors.text} />}
                  onPress={() => dispatchNotices.mutate()}
                />
              </View>
              <AdminQueryState
                loading={notices.isLoading}
                error={notices.isError ? notices.error.message : null}
                onRetry={() => void notices.refetch()}
                empty={
                  (notices.data?.items ?? []).length === 0 ? (
                    <AdminEmptyState title="Duyuru yok" text="Bu durumda teşekkür duyurusu bulunmuyor." />
                  ) : undefined
                }
              >
                {(notices.data?.items ?? []).map((notice) => (
                  <NoticeRow
                    key={notice.id}
                    notice={notice}
                    canModerate={canModerate}
                    busy={action.isPending}
                    onAction={(act) => action.mutate({ id: notice.request_id, act })}
                  />
                ))}
              </AdminQueryState>
            </>
          ) : null}
        </View>
      )}

      <SelectSheet
        visible={districtSheet}
        title="İlçe filtrele"
        options={TRABZON_DISTRICTS}
        value={districtFilter}
        onSelect={(v) => {
          setDistrictFilter(v);
          setDistrictSheet(false);
        }}
        onClose={() => setDistrictSheet(false)}
      />
    </AdminPage>
  );
}

function RequestRow({
  request,
  canModerate,
  busy,
  onAction,
  onOpen,
}: {
  request: HelpAdminRequest;
  canModerate: boolean;
  busy: boolean;
  onAction: (act: AdminAction, reason?: string) => void;
  onOpen: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const meta = HELP_CATEGORY_MAP[request.category];

  return (
    <AdminSection
      title={request.title}
      subtitle={`@${request.requester?.username ?? '—'} · ${request.district ?? '—'} · ${formatDate(request.created_at)}`}
      action={<Badge label={statusLabel(request.status)} tone={STATUS_TONE[request.status] ?? 'neutral'} />}
    >
      <View style={styles.rowMeta}>
        <Badge label={meta?.label ?? request.category} tone="accent" />
        <Badge label={`${request.offer_count} teklif`} tone="primary" />
        {request.report_count > 0 ? <Badge label={`${request.report_count} bildirim`} tone="danger" /> : null}
        {request.requester_confirmed_at ? <Badge label="Sahip teyit" tone="success" /> : null}
        {request.helper_confirmed_at ? <Badge label="Yardımcı teyit" tone="success" /> : null}
      </View>
      {expanded ? (
        <View style={{ gap: 6 }}>
          {request.description ? (
            <AppText variant="caption" color="textSecondary">
              {request.description}
            </AppText>
          ) : null}
          <AppText variant="caption" color="textTertiary">
            Konum: {request.lat && request.lng ? `${request.lat}, ${request.lng}` : 'paylaşılmadı'}
            {' · '}Hedef: {request.audience}
            {' · '}Süre: {formatDate(request.expires_at)}
          </AppText>
          {request.notice ? (
            <AppText variant="caption" color="textTertiary">
              Duyuru: {request.notice.status} · {request.notice.recipients} alıcı
              {request.notice.sent_at ? ` · ${formatDate(request.notice.sent_at)}` : ''}
            </AppText>
          ) : null}
        </View>
      ) : null}
      <View style={styles.rowActions}>
        <Button label="Aç" size="sm" variant="ghost" fullWidth={false} onPress={onOpen} />
        <Button
          label={expanded ? 'Kapat' : 'Detay'}
          size="sm"
          variant="ghost"
          fullWidth={false}
          onPress={() => setExpanded((v) => !v)}
        />
        {canModerate && request.status !== 'resolved' && request.status !== 'admin_closed' ? (
          <>
            <Button
              label="İncele"
              size="sm"
              variant="outline"
              fullWidth={false}
              disabled={busy || request.status === 'review'}
              onPress={() => onAction('review', 'moderasyon')}
            />
            <Button
              label="Yayından kaldır"
              size="sm"
              variant="danger"
              fullWidth={false}
              disabled={busy}
              onPress={() => onAction('close', 'uygunsuz içerik')}
            />
          </>
        ) : null}
        {canModerate && (request.status === 'review' || request.status === 'admin_closed' || request.status === 'expired') ? (
          <Button
            label="Yeniden aç"
            size="sm"
            variant="outline"
            fullWidth={false}
            disabled={busy}
            onPress={() => onAction('reopen', 'inceleme tamam')}
          />
        ) : null}
        {canModerate && request.status === 'review' ? (
          <Button
            label="Çözüldü işaretle"
            size="sm"
            variant="outline"
            fullWidth={false}
            disabled={busy}
            onPress={() => onAction('resolve', 'yönetici çözüm teyidi')}
          />
        ) : null}
      </View>
    </AdminSection>
  );
}

function NoticeRow({
  notice,
  canModerate,
  busy,
  onAction,
}: {
  notice: HelpAdminNotice;
  canModerate: boolean;
  busy: boolean;
  onAction: (act: AdminAction) => void;
}) {
  const tone =
    notice.status === 'sent'
      ? 'success'
      : notice.status === 'failed'
        ? 'danger'
        : notice.status === 'suppressed'
          ? 'neutral'
          : 'warning';
  return (
    <AdminSection
      title={notice.title}
      subtitle={`${notice.district ?? '—'} · ${formatDate(notice.created_at)}`}
      action={<Badge label={notice.status} tone={tone as never} />}
    >
      <AppText variant="caption" color="textTertiary">
        Hedef: {notice.audience} · {notice.recipients} alıcı
        {notice.sent_at ? ` · gönderim ${formatDate(notice.sent_at)}` : ''}
        {notice.error ? ` · hata: ${notice.error}` : ''}
        {notice.suppress_reason ? ` · engel: ${notice.suppress_reason}` : ''}
      </AppText>
      {canModerate ? (
        <View style={styles.rowActions}>
          {notice.status === 'pending' || notice.status === 'failed' ? (
            <>
              <Button
                label={notice.status === 'failed' ? 'Yeniden dene' : 'Gönder'}
                size="sm"
                variant="outline"
                fullWidth={false}
                disabled={busy}
                onPress={() => onAction('send_notice')}
              />
              <Button
                label="Engelle"
                size="sm"
                variant="danger"
                fullWidth={false}
                disabled={busy}
                onPress={() => onAction('suppress_notice')}
              />
            </>
          ) : null}
        </View>
      ) : null}
    </AdminSection>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  statTile: {
    flexGrow: 1,
    minWidth: 110,
    alignItems: 'center',
    gap: 4,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 14,
    paddingHorizontal: 10,
  },
  twoCol: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  distRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toolbarRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  errorBox: { borderRadius: 12, padding: 10 },
});
