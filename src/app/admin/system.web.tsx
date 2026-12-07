import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, type ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Badge, Button, Skeleton } from '@/components/ui';
import { AdminPage, AdminSection } from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { DataTable, type Column } from '@/features/admin/components/DataTable';
import { StatCard, StatGrid } from '@/features/admin/components/StatCard';
import {
  useHealthAlertAction,
  useHealthModule,
  useHealthOverview,
  useHealthRunAll,
  useHealthRunCheck,
  useHealthRunModule,
  useSystemHealth,
} from '@/features/admin/hooks/use-admin';
import type {
  HealthAlertItem,
  HealthCheckItem,
  HealthModuleItem,
  HealthSeverity,
  HealthStatus,
  SystemHealth,
} from '@/features/admin/types';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr } from '@/utils/date';
import { useRouter } from '@/utils/router';

function formatBytes(bytes: number | null | undefined): string {
  const value = Number(bytes ?? 0);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const scaled = value / 1024 ** index;
  return `${scaled.toFixed(scaled >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

const integrationTone = (status: string): 'success' | 'warning' | 'danger' | 'neutral' => {
  const normalized = (status || '').toLowerCase();
  if (['ok', 'healthy', 'active', 'connected', 'operational'].includes(normalized)) return 'success';
  if (['degraded', 'warning', 'pending', 'unknown', 'configured'].includes(normalized)) return 'warning';
  if (['down', 'error', 'failed', 'offline'].includes(normalized)) return 'danger';
  return 'neutral';
};

const severityTone = (severity: string): 'success' | 'warning' | 'danger' | 'neutral' => {
  const normalized = (severity || '').toLowerCase();
  if (['critical', 'fatal', 'error'].includes(normalized)) return 'danger';
  if (['warning', 'warn'].includes(normalized)) return 'warning';
  if (['info', 'debug'].includes(normalized)) return 'neutral';
  return 'neutral';
};

const SEVERITY_LABELS: Record<string, string> = {
  critical: 'Kritik',
  fatal: 'Kritik',
  error: 'Hata',
  warning: 'Uyarı',
  warn: 'Uyarı',
  info: 'Bilgi',
  debug: 'Bilgi',
};

const severityLabel = (severity: string): string =>
  SEVERITY_LABELS[(severity || '').toLowerCase()] ?? severity;

const SOURCE_LABELS: Record<string, string> = {
  edge_function: 'Sunucu fonksiyonu',
  postgres: 'Veritabanı',
  database: 'Veritabanı',
  worker: 'Worker',
  client: 'Uygulama',
  cron: 'Zamanlanmış iş',
  auth: 'Kimlik servisi',
  storage: 'Depolama',
};

const sourceLabel = (source: string): string =>
  SOURCE_LABELS[(source || '').toLowerCase()] ?? source;

const INTEGRATION_STATUS_LABELS: Record<string, string> = {
  ok: 'Çalışıyor',
  healthy: 'Çalışıyor',
  warning: 'Uyarı',
  degraded: 'Sorunlu',
  error: 'Hata',
  disabled: 'Kapalı',
  missing: 'Eksik',
  unconfigured: 'Kurulu değil',
};

const integrationStatusLabel = (status: string): string =>
  INTEGRATION_STATUS_LABELS[(status || '').toLowerCase()] ?? status;

// ---------------------------------------------------------------------------
// Trabzone Health yardımcıları
// ---------------------------------------------------------------------------

const HEALTH_STATUS_META: Record<HealthStatus, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  healthy: { label: 'Sağlıklı', tone: 'success' },
  review: { label: 'İncelenmeli', tone: 'warning' },
  critical: { label: 'Kritik', tone: 'danger' },
  unknown: { label: 'Test edilmedi', tone: 'neutral' },
};

const HEALTH_SEVERITY_META: Record<HealthSeverity, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  critical: { label: 'Kritik', tone: 'danger' },
  warning: { label: 'Uyarı', tone: 'warning' },
  info: { label: 'Bilgi', tone: 'neutral' },
};

const ALERT_STATUS_META: Record<HealthAlertItem['status'], { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  open: { label: 'Açık', tone: 'danger' },
  ack: { label: 'İncelendi', tone: 'warning' },
  resolved: { label: 'Çözüldü', tone: 'success' },
};

function healthStatusBadge(status: HealthStatus) {
  const meta = HEALTH_STATUS_META[status] ?? HEALTH_STATUS_META.unknown;
  return <Badge label={meta.label} tone={meta.tone} />;
}

function healthSeverityBadge(severity: HealthSeverity | string) {
  const key = (severity || 'info') as HealthSeverity;
  const meta = HEALTH_SEVERITY_META[key] ?? HEALTH_SEVERITY_META.info;
  return <Badge label={meta.label} tone={meta.tone} />;
}

function moduleStatusFromChecks(checks: { severity: HealthSeverity; latest: { ok: boolean } | null }[]): HealthStatus {
  const ran = checks.filter((c) => c.latest);
  if (ran.length === 0) return 'unknown';
  if (ran.some((c) => c.latest && !c.latest.ok && c.severity === 'critical')) return 'critical';
  if (ran.some((c) => c.latest && !c.latest.ok && c.severity === 'warning')) return 'review';
  return 'healthy';
}

// ---------------------------------------------------------------------------
// Giriş: ?module= parametresi varsa modül detayı, yoksa genel görünüm
// ---------------------------------------------------------------------------

export default function AdminSystemScreen() {
  const params = useLocalSearchParams<{ module?: string }>();
  const moduleKey = typeof params.module === 'string' && params.module ? params.module : null;
  return moduleKey ? <ModuleDetail moduleKey={moduleKey} /> : <HealthOverviewScreen />;
}

// ---------------------------------------------------------------------------
// Genel görünüm: özet + modül ızgarası + uyarılar + mevcut sistem bölümleri
// ---------------------------------------------------------------------------

function HealthOverviewScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const toast = useAdminToast();
  const system = useSystemHealth();
  const health = useHealthOverview();
  const runAll = useHealthRunAll();
  const alertAction = useHealthAlertAction();
  const data = system.data;
  const overview = health.data;

  const errorColumns: Column<SystemHealth['errors']['recent'][number]>[] = [
    {
      key: 'error',
      label: 'Hata',
      width: 2.4,
      render: (row) => (
        <View style={{ gap: 1 }}>
          <View style={styles.rowWrap}>
            <Badge label={severityLabel(row.severity)} tone={severityTone(row.severity)} />
            <AppText variant="caption" style={{ fontFamily: 'monospace', color: theme.colors.textSecondary }}>
              {row.error_code}
            </AppText>
          </View>
          <AppText variant="caption" color="textSecondary" numberOfLines={2}>
            {row.message}
          </AppText>
        </View>
      ),
    },
    {
      key: 'source',
      label: 'Kaynak',
      width: 0.8,
      hideOnMobile: true,
      render: (row) => <Badge label={sourceLabel(row.source)} tone="neutral" />,
    },
    {
      key: 'time',
      label: 'Zaman',
      width: 1,
      render: (row) => (
        <View style={{ gap: 1 }}>
          <AppText variant="caption" color="textSecondary">
            {formatDateTimeTr(row.occurred_at)}
          </AppText>
          <Badge label={row.resolved_at ? 'Çözüldü' : 'Açık'} tone={row.resolved_at ? 'success' : 'danger'} />
        </View>
      ),
    },
  ];

  const storageBuckets = useMemo(
    () => [...(data?.storage.buckets ?? [])].sort((a, b) => b.size_bytes - a.size_bytes),
    [data?.storage.buckets],
  );

  const summary = overview?.summary;

  return (
    <AdminPage
      title="Trabzone Health"
      subtitle="Sistem sağlığı, modül kontrolleri, erken uyarılar ve entegrasyon durumu."
      refreshing={system.isRefetching || health.isRefetching}
      onRefresh={() => {
        void system.refetch();
        void health.refetch();
      }}
      actions={
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button
            label="Tüm Kontrolleri Çalıştır"
            size="sm"
            variant="secondary"
            fullWidth={false}
            loading={runAll.isPending}
            leftIcon={<Ionicons name="play-outline" size={15} color={theme.colors.primary} />}
            onPress={() =>
              runAll.mutate(undefined, {
                onSuccess: (result) =>
                  result.failed > 0
                    ? toast.error(`${result.ran} kontrol çalıştı, ${result.failed} tanesi başarısız oldu.`)
                    : toast.success(`${result.ran} kontrol başarıyla çalıştı.`),
                onError: (error) =>
                  toast.error(error instanceof Error ? error.message : 'Kontroller çalıştırılamadı.'),
              })
            }
          />
          <Button
            label="Yenile"
            size="sm"
            variant="secondary"
            fullWidth={false}
            loading={system.isFetching || health.isFetching}
            leftIcon={<Ionicons name="refresh-outline" size={15} color={theme.colors.primary} />}
            onPress={() => {
              void system.refetch();
              void health.refetch();
            }}
          />
        </View>
      }
    >
      {/* ── Sağlık özeti ─────────────────────────────────────────────── */}
      <StatGrid>
        <StatCard
          label="Sağlıklı modül"
          value={String(summary?.healthy ?? '—')}
          icon="checkmark-circle-outline"
          tone="success"
          hint={`Toplam ${summary?.modules_total ?? '—'} modül`}
        />
        <StatCard
          label="İncelenmeli"
          value={String(summary?.review ?? '—')}
          icon="warning-outline"
          tone={summary?.review ? 'warning' : 'primary'}
          hint="Uyarı seviyesinde kontrol"
        />
        <StatCard
          label="Kritik"
          value={String(summary?.critical ?? '—')}
          icon="alert-circle-outline"
          tone={summary?.critical ? 'danger' : 'success'}
          hint="Kritik kontrol başarısız"
        />
        <StatCard
          label="Test edilmedi"
          value={String(summary?.unknown ?? '—')}
          icon="help-circle-outline"
          tone="primary"
          hint="Henüz kontrol tanımlı değil"
        />
        <StatCard
          label="Açık uyarı"
          value={String(summary?.open_alerts ?? '—')}
          icon="notifications-outline"
          tone={summary?.open_alerts ? 'warning' : 'success'}
          hint={`Kritik: ${summary?.critical_alerts ?? 0}`}
        />
        <StatCard
          label="Son kontrol"
          value={overview?.generated_at ? formatDateTimeTr(overview.generated_at).split(' ').slice(-1)[0] ?? '—' : '—'}
          icon="time-outline"
          hint="Panel yenileme zamanı"
        />
      </StatGrid>

      {/* ── Modül merkezi ────────────────────────────────────────────── */}
      <AdminSection
        title="Modül sağlığı"
        subtitle="Her modülün son kontrol sonucu. Detay için modüle dokunun."
        action={
          health.isLoading ? <Skeleton width={70} height={20} radius={10} /> : undefined
        }
      >
        {health.isLoading ? (
          <View style={{ gap: 10 }}>
            <Skeleton height={96} radius={14} />
            <Skeleton height={96} radius={14} />
            <Skeleton height={96} radius={14} />
          </View>
        ) : health.isError ? (
          <View style={styles.empty}>
            <Ionicons name="cloud-offline-outline" size={22} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textSecondary">
              Sağlık verisi alınamadı: {health.error.message}
            </AppText>
            <Button label="Tekrar dene" size="sm" variant="secondary" fullWidth={false} onPress={() => void health.refetch()} />
          </View>
        ) : (
          <View style={styles.moduleGrid}>
            {(overview?.modules ?? []).map((mod) => (
              <ModuleCard
                key={mod.key}
                module={mod}
                onPress={() => router.push(`/admin/system?module=${mod.key}` as never)}
              />
            ))}
            {(overview?.modules ?? []).length === 0 ? (
              <AppText variant="caption" color="textTertiary" style={{ paddingVertical: 12 }}>
                Tanımlı modül yok.
              </AppText>
            ) : null}
          </View>
        )}
      </AdminSection>

      {/* ── Uyarı merkezi ────────────────────────────────────────────── */}
      <AdminSection
        title="Uyarı merkezi"
        subtitle="Tekrarlanan sorunlar tek uyarıda gruplanır; sayılar artar, bildirim spam'i oluşmaz."
        action={<Badge label={`${overview?.alerts.length ?? 0} aktif`} tone={overview?.alerts.length ? 'warning' : 'success'} />}
      >
        {(overview?.alerts ?? []).length === 0 ? (
          <View style={styles.empty}>
            <Ionicons name="checkmark-circle-outline" size={22} color={theme.colors.success} />
            <AppText variant="caption" color="textSecondary">
              Açık uyarı yok.
            </AppText>
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {(overview?.alerts ?? []).map((alert) => (
              <AlertRow
                key={alert.id}
                alert={alert}
                busy={alertAction.isPending}
                onAction={(action) =>
                  alertAction.mutate(
                    { id: alert.id, action },
                    {
                      onSuccess: () =>
                        toast.success(
                          action === 'resolve'
                            ? 'Uyarı çözüldü olarak işaretlendi.'
                            : 'Uyarı incelendi olarak işaretlendi.',
                        ),
                      onError: (error) =>
                        toast.error(error instanceof Error ? error.message : 'İşlem tamamlanamadı.'),
                    },
                  )
                }
              />
            ))}
          </View>
        )}
      </AdminSection>

      {/* ── Mevcut sistem bölümleri ──────────────────────────────────── */}
      <StatGrid>
        <StatCard label="Veritabanı boyutu" value={formatBytes(data?.database.size_bytes)} icon="server-outline" hint={`${data?.database.tables ?? 0} tablo`} />
        <StatCard label="Storage kullanımı" value={formatBytes(data?.storage.size_bytes)} icon="cloud-outline" hint={`${data?.storage.objects ?? 0} nesne`} />
        <StatCard label="Açık hata" value={String(data?.errors.open ?? 0)} icon="bug-outline" tone={data?.errors.open ? 'danger' : 'success'} hint={`Son 24 saat: ${data?.errors.last_24h ?? 0}`} />
        <StatCard label="İşlenen Reels" value={String(data?.reels.processing ?? 0)} icon="film-outline" tone={data?.reels.processing ? 'warning' : 'primary'} hint="Kuyrukta bekleyen" />
        <StatCard label="Başarısız Reels (24 sa)" value={String(data?.reels.failed_24h ?? 0)} icon="warning-outline" tone={data?.reels.failed_24h ? 'danger' : 'success'} hint="İşleme hatası" />
        <StatCard label="Hazır Reels" value={String(data?.reels.ready ?? 0)} icon="checkmark-circle-outline" tone="success" hint="Yayına hazır" />
        <StatCard label="Kullanıcı" value={String(data?.counts['profiles'] ?? 0)} icon="people-outline" hint="Toplam profil" />
        <StatCard label="Sunucu saati" value={data?.database.server_time ? formatDateTimeTr(data.database.server_time).split(' ').slice(-1)[0] ?? '—' : '—'} icon="time-outline" hint="Veritabanı UTC+3" />
      </StatGrid>

      <AdminSection
        title="Entegrasyon durumu"
        subtitle="Gizli anahtarlar ve secret değerler bu ekranda gösterilmez."
        action={<Badge label={`${data?.integrations.length ?? 0} servis`} tone="primary" />}
      >
        <View style={styles.integrationGrid}>
          {(data?.integrations ?? []).map((integration) => (
            <View
              key={integration.key}
              style={[styles.integrationCard, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted }]}
            >
              <View style={[styles.integrationIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="git-network-outline" size={17} color={theme.colors.primary} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <AppText variant="caption" style={{ fontWeight: '700' }}>
                  {integration.label}
                </AppText>
                <AppText variant="caption" color="textTertiary" numberOfLines={2}>
                  {integration.detail ?? 'Detay yok'}
                </AppText>
                {integration.last_checked_at ? (
                  <AppText variant="caption" color="textTertiary">
                    {formatDateTimeTr(integration.last_checked_at)}
                  </AppText>
                ) : null}
              </View>
              <Badge label={integrationStatusLabel(integration.status)} tone={integrationTone(integration.status)} />
            </View>
          ))}
        </View>
      </AdminSection>

      <AdminSection title="Depolama alanları" subtitle="Alan bazında nesne ve boyut dağılımı">
        <View style={{ gap: 7 }}>
          {storageBuckets.length === 0 ? (
            <AppText variant="caption" color="textTertiary" style={{ paddingVertical: 12 }}>
              Storage verisi yok.
            </AppText>
          ) : (
            storageBuckets.map((bucket) => {
              const pct = data?.storage.size_bytes
                ? Math.max(2, Math.round((bucket.size_bytes / data.storage.size_bytes) * 100))
                : 0;
              return (
                <View key={bucket.bucket_id} style={{ gap: 4 }}>
                  <View style={styles.rowBetween}>
                    <AppText variant="caption" style={{ fontWeight: '600' }}>
                      {bucket.bucket_id}
                    </AppText>
                    <AppText variant="caption" color="textTertiary">
                      {bucket.objects} nesne · {formatBytes(bucket.size_bytes)}
                    </AppText>
                  </View>
                  <View style={[styles.barTrack, { backgroundColor: theme.colors.surfaceMuted }]}>
                    <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: theme.colors.primary }]} />
                  </View>
                </View>
              );
            })
          )}
        </View>
      </AdminSection>

      <View style={styles.twoCol}>
        <AdminSection title="Uygulama sürümleri" subtitle="Aktif cihaz dağılımı" style={{ flex: 1, minWidth: 280 }}>
          <Distribution rows={data?.app_versions ?? []} />
        </AdminSection>
        <AdminSection title="Platform dağılımı" subtitle="iOS / Android / Web" style={{ flex: 1, minWidth: 280 }}>
          <Distribution rows={data?.platforms ?? []} />
        </AdminSection>
      </View>

      <AdminSection
        title="Sunucu hata kayıtları"
        subtitle="İstemci ve sunucu taraflı son hatalar (hassas veriler maskelenir)."
        action={<Badge label={`${data?.errors.open ?? 0} açık`} tone={data?.errors.open ? 'danger' : 'success'} />}
      >
        <DataTable
          columns={errorColumns}
          rows={data?.errors.recent ?? []}
          keyExtractor={(row) => row.id}
          loading={system.isLoading}
          empty={
            <View style={styles.empty}>
              <Ionicons name="checkmark-circle-outline" size={22} color={theme.colors.success} />
              <AppText variant="caption" color="textSecondary">
                Kayıtlı hata yok.
              </AppText>
            </View>
          }
        />
      </AdminSection>

      <AdminSection title="Güvenli yapılandırma" subtitle="Üretim ortamı politikaları">
        <SystemLine icon="key-outline" label="Service role anahtarı" value="Yalnızca sunucu" />
        <SystemLine icon="lock-closed-outline" label="Secret değerler" value="Gizli" />
        <SystemLine icon="shield-checkmark-outline" label="RLS koruması" value="Aktif" />
        <SystemLine icon="pulse-outline" label="Sağlık kontrolü" value="15 dk'da bir" />
      </AdminSection>
    </AdminPage>
  );
}

function ModuleCard({ module, onPress }: { module: HealthModuleItem; onPress: () => void }) {
  const { theme } = useTheme();
  const iconName = (module.icon || 'cube-outline') as ComponentProps<typeof Ionicons>['name'];
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.moduleCard,
        {
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <View style={styles.moduleCardTop}>
        <View style={[styles.moduleIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <Ionicons name={iconName} size={17} color={theme.colors.primary} />
        </View>
        {healthStatusBadge(module.status)}
      </View>
      <AppText variant="body" style={{ fontWeight: '700' }} numberOfLines={1}>
        {module.label}
      </AppText>
      {module.description ? (
        <AppText variant="caption" color="textTertiary" numberOfLines={2}>
          {module.description}
        </AppText>
      ) : null}
      <View style={styles.moduleCardMeta}>
        <AppText variant="caption" color="textTertiary">
          {module.checks_total > 0
            ? `${module.checks_total - module.checks_failing}/${module.checks_total} kontrol geçti`
            : 'Kontrol tanımlı değil'}
        </AppText>
        {module.open_alerts > 0 ? (
          <Badge label={`${module.open_alerts} uyarı`} tone="warning" />
        ) : null}
      </View>
      {module.last_check_at ? (
        <AppText variant="caption" color="textTertiary">
          Son kontrol: {formatDateTimeTr(module.last_check_at)}
        </AppText>
      ) : null}
    </Pressable>
  );
}

function AlertRow({
  alert,
  busy,
  onAction,
}: {
  alert: HealthAlertItem;
  busy: boolean;
  onAction: (action: 'ack' | 'resolve') => void;
}) {
  const { theme } = useTheme();
  const sev = HEALTH_SEVERITY_META[alert.severity] ?? HEALTH_SEVERITY_META.info;
  const status = ALERT_STATUS_META[alert.status] ?? ALERT_STATUS_META.open;
  return (
    <View
      style={[
        styles.alertRow,
        { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted },
      ]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={styles.rowWrap}>
          <Badge label={sev.label} tone={sev.tone} />
          <Badge label={status.label} tone={status.tone} />
          {alert.module_label ? <Badge label={alert.module_label} tone="neutral" /> : null}
          {alert.count > 1 ? <Badge label={`×${alert.count}`} tone="neutral" /> : null}
        </View>
        <AppText variant="body" style={{ fontWeight: '600' }}>
          {alert.title}
        </AppText>
        {alert.detail ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={2}>
            {alert.detail}
          </AppText>
        ) : null}
        <AppText variant="caption" color="textTertiary">
          İlk: {formatDateTimeTr(alert.first_seen_at)} · Son: {formatDateTimeTr(alert.last_seen_at)}
        </AppText>
      </View>
      {alert.status !== 'ack' && alert.status !== 'resolved' ? (
        <Button
          label="İncelendi"
          size="sm"
          variant="secondary"
          fullWidth={false}
          loading={busy}
          onPress={() => onAction('ack')}
        />
      ) : null}
      {alert.status !== 'resolved' ? (
        <Button
          label="Çözüldü"
          size="sm"
          variant="secondary"
          fullWidth={false}
          loading={busy}
          onPress={() => onAction('resolve')}
        />
      ) : null}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Modül detay görünümü
// ---------------------------------------------------------------------------

function ModuleDetail({ moduleKey }: { moduleKey: string }) {
  const { theme } = useTheme();
  const router = useRouter();
  const toast = useAdminToast();
  const detail = useHealthModule(moduleKey);
  const runModule = useHealthRunModule();
  const runCheck = useHealthRunCheck();
  const alertAction = useHealthAlertAction();

  const mod = detail.data?.module;
  const checks = detail.data?.checks ?? [];
  const status: HealthStatus = moduleStatusFromChecks(checks);

  const checkColumns: Column<HealthCheckItem>[] = [
    {
      key: 'check',
      label: 'Kontrol',
      width: 2,
      render: (row) => (
        <View style={{ gap: 3 }}>
          <View style={styles.rowWrap}>
            <AppText variant="caption" style={{ fontWeight: '700' }}>
              {row.label}
            </AppText>
            {healthSeverityBadge(row.severity)}
          </View>
          {row.description ? (
            <AppText variant="caption" color="textTertiary" numberOfLines={2}>
              {row.description}
            </AppText>
          ) : null}
        </View>
      ),
    },
    {
      key: 'interval',
      label: 'Sıklık',
      width: 0.6,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textSecondary">
          {row.interval_minutes >= 60 ? `${Math.round(row.interval_minutes / 60)} sa` : `${row.interval_minutes} dk`}
        </AppText>
      ),
    },
    {
      key: 'result',
      label: 'Sonuç',
      width: 1.6,
      render: (row) => {
        if (!row.latest) {
          return <Badge label="Çalışmadı" tone="neutral" />;
        }
        return (
          <View style={{ gap: 2 }}>
            <Badge label={row.latest.ok ? 'Geçti' : 'Kaldı'} tone={row.latest.ok ? 'success' : 'danger'} />
            <AppText variant="caption" color="textTertiary" numberOfLines={2}>
              {row.latest.error ?? row.latest.detail ?? ''}
              {row.latest.duration_ms != null ? ` · ${row.latest.duration_ms}ms` : ''}
            </AppText>
            <AppText variant="caption" color="textTertiary">
              {formatDateTimeTr(row.latest.ran_at)}
            </AppText>
          </View>
        );
      },
    },
    {
      key: 'action',
      label: '',
      width: 0.7,
      render: (row) => (
        <Button
          label="Çalıştır"
          size="sm"
          variant="secondary"
          fullWidth={false}
          loading={runCheck.isPending && runCheck.variables === row.id}
          onPress={() =>
            runCheck.mutate(row.id, {
              onSuccess: (result) =>
                result.ok === false
                  ? toast.error(
                      `"${result.check ?? 'Kontrol'}" başarısız oldu — ayrıntı sonuç sütununda.`,
                    )
                  : toast.success(
                      `"${result.check ?? 'Kontrol'}" geçti${result.duration_ms != null ? ` · ${result.duration_ms}ms` : ''}.`,
                    ),
              onError: (error) =>
                toast.error(error instanceof Error ? error.message : 'Kontrol çalıştırılamadı.'),
            })
          }
        />
      ),
    },
  ];

  const runColumns: Column<NonNullable<typeof detail.data>['recent_runs'][number]>[] = [
    {
      key: 'check',
      label: 'Kontrol',
      width: 1.6,
      render: (row) => (
        <AppText variant="caption" style={{ fontWeight: '600' }} numberOfLines={1}>
          {row.check_label}
        </AppText>
      ),
    },
    {
      key: 'result',
      label: 'Sonuç',
      width: 0.7,
      render: (row) => <Badge label={row.ok ? 'Geçti' : 'Kaldı'} tone={row.ok ? 'success' : 'danger'} />,
    },
    {
      key: 'detail',
      label: 'Detay',
      width: 2,
      render: (row) => (
        <AppText variant="caption" color="textSecondary" numberOfLines={2}>
          {row.error ?? row.detail ?? '—'}
        </AppText>
      ),
    },
    {
      key: 'time',
      label: 'Zaman',
      width: 1,
      render: (row) => (
        <AppText variant="caption" color="textTertiary">
          {formatDateTimeTr(row.ran_at)}
          {row.duration_ms != null ? ` · ${row.duration_ms}ms` : ''}
        </AppText>
      ),
    },
  ];

  const systemErrorColumns: Column<NonNullable<typeof detail.data>['recent_errors']['system'][number]>[] = [
    {
      key: 'error',
      label: 'Hata',
      width: 2.2,
      render: (row) => (
        <View style={{ gap: 2 }}>
          <View style={styles.rowWrap}>
            <Badge label={severityLabel(row.severity)} tone={severityTone(row.severity)} />
            <AppText variant="caption" style={{ fontFamily: 'monospace', color: theme.colors.textSecondary }}>
              {row.error_code}
            </AppText>
          </View>
          <AppText variant="caption" color="textSecondary" numberOfLines={2}>
            {row.message}
          </AppText>
        </View>
      ),
    },
    {
      key: 'source',
      label: 'Kaynak',
      width: 0.8,
      hideOnMobile: true,
      render: (row) => <Badge label={sourceLabel(row.source)} tone="neutral" />,
    },
    {
      key: 'time',
      label: 'Zaman',
      width: 1,
      render: (row) => (
        <AppText variant="caption" color="textSecondary">
          {formatDateTimeTr(row.occurred_at)}
        </AppText>
      ),
    },
  ];

  const clientErrorColumns: Column<NonNullable<typeof detail.data>['recent_errors']['client'][number]>[] = [
    {
      key: 'error',
      label: 'Hata',
      width: 2.4,
      render: (row) => (
        <View style={{ gap: 2 }}>
          <View style={styles.rowWrap}>
            <Badge label={row.service ?? 'uygulama'} tone="neutral" />
            {row.count > 1 ? <Badge label={`×${row.count}`} tone="warning" /> : null}
          </View>
          <AppText variant="caption" color="textSecondary" numberOfLines={2}>
            {row.summary ?? row.signature}
          </AppText>
        </View>
      ),
    },
    {
      key: 'path',
      label: 'Yer',
      width: 1,
      hideOnMobile: true,
      render: (row) => (
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {row.path ?? '—'}
        </AppText>
      ),
    },
    {
      key: 'time',
      label: 'Son görülme',
      width: 1,
      render: (row) => (
        <AppText variant="caption" color="textSecondary">
          {formatDateTimeTr(row.last_at)}
        </AppText>
      ),
    },
  ];

  return (
    <AdminPage
      title={mod?.label ?? 'Modül detayı'}
      subtitle={mod?.description ?? 'Sağlık kontrolleri, çalışmalar ve ilişkili hatalar.'}
      refreshing={detail.isRefetching}
      onRefresh={() => void detail.refetch()}
      actions={
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button
            label="Testleri Çalıştır"
            size="sm"
            variant="secondary"
            fullWidth={false}
            loading={runModule.isPending}
            onPress={() =>
              moduleKey &&
              runModule.mutate(moduleKey, {
                onSuccess: (result) =>
                  result.failed > 0
                    ? toast.error(`${result.ran} kontrol çalıştı, ${result.failed} tanesi başarısız oldu.`)
                    : toast.success(`${result.ran} kontrol başarıyla çalıştı.`),
                onError: (error) =>
                  toast.error(error instanceof Error ? error.message : 'Testler çalıştırılamadı.'),
              })
            }
          />
          <Button
            label="Geri"
            size="sm"
            variant="secondary"
            fullWidth={false}
            leftIcon={<Ionicons name="arrow-back-outline" size={15} color={theme.colors.primary} />}
            onPress={() => router.push('/admin/system' as never)}
          />
        </View>
      }
    >
      {detail.isLoading ? (
        <View style={{ gap: 10 }}>
          <Skeleton height={90} radius={14} />
          <Skeleton height={220} radius={14} />
        </View>
      ) : detail.isError || !detail.data ? (
        <View style={styles.empty}>
          <Ionicons name="cloud-offline-outline" size={22} color={theme.colors.textTertiary} />
          <AppText variant="caption" color="textSecondary">
            {detail.error?.message ?? 'Modül bulunamadı.'}
          </AppText>
          <Button label="Geri dön" size="sm" variant="secondary" fullWidth={false} onPress={() => router.push('/admin/system' as never)} />
        </View>
      ) : (
        <View style={{ gap: 14 }}>
          <View
            style={[
              styles.moduleHeaderCard,
              { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
            ]}
          >
            <View style={[styles.moduleIcon, { backgroundColor: theme.colors.primarySoft }]}>
              <Ionicons
                name={((mod?.icon || 'cube-outline') as ComponentProps<typeof Ionicons>['name'])}
                size={22}
                color={theme.colors.primary}
              />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.rowWrap}>
                {healthStatusBadge(status)}
                <Badge
                  label={mod?.criticality === 'critical' ? 'Kritik modül' : mod?.criticality === 'high' ? 'Yüksek öncelik' : 'Normal'}
                  tone={mod?.criticality === 'critical' ? 'danger' : mod?.criticality === 'high' ? 'warning' : 'neutral'}
                />
                <Badge label={`${checks.length} kontrol`} tone="neutral" />
              </View>
              <AppText variant="caption" color="textTertiary">
                Kontroller 15 dakikada bir vadesi gelenler çalışır; &apos;Çalıştır&apos; anında tetikler.
              </AppText>
            </View>
          </View>

          <AdminSection title="Sağlık kontrolleri" subtitle="Her kontrolün amacı ve son sonucu">
            <DataTable
              columns={checkColumns}
              rows={checks}
              keyExtractor={(row) => String(row.id)}
              empty={
                <AppText variant="caption" color="textTertiary" style={{ paddingVertical: 12 }}>
                  Bu modül için henüz kontrol tanımlı değil — durum &apos;test edilmedi&apos; sayılır.
                </AppText>
              }
            />
          </AdminSection>

          {(detail.data.alerts ?? []).length > 0 ? (
            <AdminSection title="Modül uyarıları" subtitle="Bu modüle ait açık ve geçmiş uyarılar">
              <View style={{ gap: 8 }}>
                {(detail.data.alerts ?? []).map((alert) => {
                  const sev = HEALTH_SEVERITY_META[alert.severity] ?? HEALTH_SEVERITY_META.info;
                  const st = ALERT_STATUS_META[alert.status] ?? ALERT_STATUS_META.open;
                  return (
                    <View
                      key={alert.id}
                      style={[styles.alertRow, { borderColor: theme.colors.border, backgroundColor: theme.colors.surfaceMuted }]}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <View style={styles.rowWrap}>
                          <Badge label={sev.label} tone={sev.tone} />
                          <Badge label={st.label} tone={st.tone} />
                          {alert.count > 1 ? <Badge label={`×${alert.count}`} tone="neutral" /> : null}
                        </View>
                        <AppText variant="body" style={{ fontWeight: '600' }}>
                          {alert.title}
                        </AppText>
                        {alert.detail ? (
                          <AppText variant="caption" color="textSecondary" numberOfLines={2}>
                            {alert.detail}
                          </AppText>
                        ) : null}
                        <AppText variant="caption" color="textTertiary">
                          İlk: {formatDateTimeTr(alert.first_seen_at)} · Son: {formatDateTimeTr(alert.last_seen_at)}
                        </AppText>
                      </View>
                      {alert.status !== 'resolved' ? (
                        <Button
                          label="Çözüldü"
                          size="sm"
                          variant="secondary"
                          fullWidth={false}
                          loading={alertAction.isPending}
                          onPress={() =>
                            alertAction.mutate(
                              { id: alert.id, action: 'resolve' },
                              {
                                onSuccess: () => toast.success('Uyarı çözüldü olarak işaretlendi.'),
                                onError: (error) =>
                                  toast.error(error instanceof Error ? error.message : 'İşlem tamamlanamadı.'),
                              },
                            )
                          }
                        />
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </AdminSection>
          ) : null}

          <AdminSection title="Son çalışmalar" subtitle="Kontrol sonuç geçmişi (son 40 kayıt)">
            <DataTable
              columns={runColumns}
              rows={detail.data.recent_runs ?? []}
              keyExtractor={(row) => String(row.id)}
              empty={
                <AppText variant="caption" color="textTertiary" style={{ paddingVertical: 12 }}>
                  Henüz çalışma kaydı yok.
                </AppText>
              }
            />
          </AdminSection>

          <View style={styles.twoCol}>
            <AdminSection title="Sistem hataları" subtitle="Son 15 sunucu hatası" style={{ flex: 1, minWidth: 300 }}>
              <DataTable
                columns={systemErrorColumns}
                rows={detail.data.recent_errors?.system ?? []}
                keyExtractor={(row) => String(row.id)}
                empty={
                  <AppText variant="caption" color="textTertiary" style={{ paddingVertical: 12 }}>
                    Kayıt yok.
                  </AppText>
                }
              />
            </AdminSection>
            <AdminSection title="İstemci hataları" subtitle="Son 15 uygulama hatası" style={{ flex: 1, minWidth: 300 }}>
              <DataTable
                columns={clientErrorColumns}
                rows={detail.data.recent_errors?.client ?? []}
                keyExtractor={(row) => String(row.id)}
                empty={
                  <AppText variant="caption" color="textTertiary" style={{ paddingVertical: 12 }}>
                    Kayıt yok.
                  </AppText>
                }
              />
            </AdminSection>
          </View>
        </View>
      )}
    </AdminPage>
  );
}

function Distribution({ rows }: { rows: { label: string; value: number }[] }) {
  const { theme } = useTheme();
  const total = rows.reduce((sum, row) => sum + Number(row.value ?? 0), 0);
  if (rows.length === 0) {
    return (
      <AppText variant="caption" color="textTertiary" style={{ paddingVertical: 12 }}>
        Veri yok.
      </AppText>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      {rows.map((row) => {
        const pct = total > 0 ? Math.round((Number(row.value) / total) * 100) : 0;
        return (
          <View key={row.label} style={{ gap: 4 }}>
            <View style={styles.rowBetween}>
              <AppText variant="caption" numberOfLines={1} style={{ flex: 1 }}>
                {row.label || 'Bilinmeyen'}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {row.value} · %{pct}
              </AppText>
            </View>
            <View style={[styles.barTrack, { backgroundColor: theme.colors.surfaceMuted }]}>
              <View style={[styles.barFill, { width: `${Math.max(pct, 2)}%`, backgroundColor: theme.colors.primary }]} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function SystemLine({
  icon,
  label,
  value,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
}) {
  const { theme } = useTheme();
  return (
    <View style={[styles.systemLine, { borderColor: theme.colors.divider }]}>
      <Ionicons name={icon} size={16} color={theme.colors.primary} />
      <AppText variant="caption" style={{ flex: 1 }}>
        {label}
      </AppText>
      <Badge label={value} tone="neutral" />
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowWrap: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  barTrack: { height: 6, borderRadius: 999, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 999 },
  integrationGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  integrationCard: { flexGrow: 1, flexBasis: 300, maxWidth: 460, flexDirection: 'row', alignItems: 'center', gap: 9, padding: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
  integrationIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  twoCol: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  empty: { alignItems: 'center', justifyContent: 'center', gap: 7, paddingVertical: 30 },
  systemLine: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth },
  moduleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  moduleCard: { flexGrow: 1, flexBasis: 260, maxWidth: 420, gap: 6, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14 },
  moduleCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  moduleIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  moduleCardMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  moduleHeaderCard: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  alertRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12 },
});
