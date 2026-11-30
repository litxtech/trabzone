import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Badge, Button, TextField } from '@/components/ui';
import { AdminSection } from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { useReasonAction } from '@/features/earthquake/admin/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';

import { statusLine, matchTitle } from '../utils/format';
import {
  invokeSportsWorker,
  useSportsAdminMutation,
  type AdminOverview,
  type SportsWorkerRun,
  type SportsWorkerTest,
} from './api';
import { fmtTime, HEALTH, ListRow, Muted, sharedStyles, Tile, TileGrid } from './shared';

const API_JOBS: { key: string; label: string }[] = [
  { key: 'status', label: 'Kota / hesap' },
  { key: 'discover', label: 'Takım keşfi' },
  { key: 'leagues', label: 'Turnuvalar' },
  { key: 'schedule', label: 'Fikstür' },
  { key: 'fixtures', label: 'Canlı/yakın maçlar' },
  { key: 'standings', label: 'Puan durumu' },
  { key: 'squad', label: 'Kadro' },
  { key: 'teamstats', label: 'Takım istatistikleri' },
];

const TFF_JOBS: { key: string; label: string }[] = [
  { key: 'fixtures', label: 'Fikstür' },
  { key: 'standings', label: 'Puan durumu' },
  { key: 'next', label: 'Gelecek hafta' },
];

const SYNC_LABELS: Record<string, string> = {
  tick: 'Son zamanlayıcı çalışması',
  live: 'Canlı maç senkronu',
  prematch: 'Maç öncesi senkron',
  schedule: 'Fikstür',
  standings: 'Puan durumu',
  leagues: 'Turnuvalar',
  squad: 'Kadro',
  status: 'Kota kontrolü',
  tff_fixtures: 'TFF fikstür',
  tff_standings: 'TFF puan durumu',
  tff_next_week: 'TFF gelecek hafta',
};

export function OverviewTab({
  data,
  canManage,
  canNotify,
}: {
  data: AdminOverview;
  canManage: boolean;
  canNotify: boolean;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const toast = useAdminToast();
  const { ask, dialog } = useReasonAction();
  const provider = data.provider;
  const isTff = provider.key === 'tff_superlig';
  const workerTarget = isTff ? ('sports-tff-sync' as const) : ('sports-sync' as const);
  const jobOptions = isTff ? TFF_JOBS : API_JOBS;
  const [test, setTest] = useState<SportsWorkerTest | null>(null);
  const [testing, setTesting] = useState(false);
  const [jobs, setJobs] = useState<string[]>(isTff ? ['fixtures', 'standings'] : ['status', 'discover', 'leagues', 'schedule']);
  const [week, setWeek] = useState('');
  const run = useSportsAdminMutation((input: { jobs: string[]; reason: string }) =>
    invokeSportsWorker<SportsWorkerRun>({ action: 'run', jobs: input.jobs, reason: input.reason }, workerTarget),
  );
  const weekSync = useSportsAdminMutation((input: { week: number; reason: string }) =>
    invokeSportsWorker<SportsWorkerRun>({ action: 'week', week: input.week, reason: input.reason }, workerTarget),
  );
  const dispatch = useSportsAdminMutation((input: { reason: string }) =>
    invokeSportsWorker({ action: 'dispatch', reason: input.reason }),
  );

  const health = HEALTH[data.health] ?? { label: data.health, tone: 'neutral' as const };
  const quota = data.quota;
  const fixture = data.live ?? data.next;
  const weekNumber = Number(week.replace(/[^0-9]/g, ''));
  const weekValid = Number.isInteger(weekNumber) && weekNumber >= 1 && weekNumber <= 34;

  const runTest = async () => {
    setTesting(true);
    try {
      setTest(await invokeSportsWorker<SportsWorkerTest>({ action: 'test' }, workerTarget));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Test başarısız.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <View style={sharedStyles.gap}>
      {dialog}
      <TileGrid>
        <Tile label="Aktif sağlayıcı" value={provider.label || provider.key} hint={provider.base_url} />
        <Tile label="Veri sağlığı" value={<Badge label={health.label} tone={health.tone} />} hint={data.consecutive_failures ? `${data.consecutive_failures} ardışık hata` : undefined} />
        <Tile
          label="API anahtarı"
          value={provider.api_key ? 'Tanımlı' : 'Eksik'}
          tone={provider.api_key ? 'success' : 'danger'}
          hint={isTff ? 'TFF_SUPERLIG_API_KEY · değer gizli' : 'API_FOOTBALL_KEY · değer gizli'}
        />
        <Tile label="Güncel hafta" value={provider.current_week ?? '—'} hint={provider.last_week != null ? `Son çekilen hafta ${provider.last_week}` : undefined} />
        <Tile
          label="Trabzonspor maçı"
          value={provider.trabzonspor_matches}
          hint={`${provider.last_fixture_count ?? 0} maç son fikstür yanıtında`}
        />
        <Tile label="Puan cetveli" value={provider.standings_rows} hint={`${provider.last_standings_count ?? 0} takım son yanıtta`} />
        <Tile
          label="Haftalık kota"
          value={provider.weekly_limit != null ? `${provider.remaining ?? '?'} / ${provider.weekly_limit}` : '—'}
          hint={`Bu hafta ${provider.weekly_usage} istek · rezerv ${provider.reserve ?? 0}`}
          tone={provider.remaining != null && provider.remaining <= (provider.reserve ?? 100) ? 'danger' : undefined}
        />
        <Tile
          label="Son başarılı senkron"
          value={provider.last_success_at ? fmtTime(provider.last_success_at) : '—'}
          hint={provider.last_failure_at ? `Son hata: ${fmtTime(provider.last_failure_at)}` : undefined}
        />
        <Tile label="Senkron" value={data.configured.sync_enabled ? 'Açık' : 'Kapalı'} tone={data.configured.sync_enabled ? 'success' : 'warning'} />
        {!isTff ? (
          <Tile
            label="Günlük kota"
            value={quota.limit_day != null ? `${quota.remaining_day ?? '?'} / ${quota.limit_day}` : '—'}
            hint={`Bugün ${quota.used_today} istek${quota.plan ? ` · ${quota.plan}` : ''}`}
            tone={quota.remaining_day != null && quota.remaining_day < (quota.reserve ?? 10) ? 'danger' : undefined}
          />
        ) : null}
      </TileGrid>

      {!provider.api_key ? (
        <AdminSection title="API anahtarı gerekli" subtitle="Anahtar yalnızca sunucu tarafındaki gizli değişkende saklanır.">
          <AppText variant="body">
            {isTff
              ? 'TFF Süper Lig anahtarını Supabase Edge Function secret olarak ekle. Anahtar mobil uygulamaya, web koduna veya bu panele hiçbir zaman gönderilmez.'
              : 'API-Football anahtarını Supabase Edge Function secret olarak ekle. Anahtar mobil uygulamaya, web koduna veya bu panele hiçbir zaman gönderilmez.'}
          </AppText>
          <View style={[sharedStyles.gap, { backgroundColor: theme.colors.surfaceMuted, padding: 10, borderRadius: 10 }]}>
            <AppText variant="caption" selectable style={{ fontFamily: 'monospace' }}>
              npx supabase secrets set {isTff ? 'TFF_SUPERLIG_API_KEY' : 'API_FOOTBALL_KEY'}=&lt;anahtar&gt; --project-ref &lt;proje&gt;
            </AppText>
          </View>
          <Muted>Kaydettikten sonra zamanlayıcı bir dakika içinde ilk senkronu başlatır.</Muted>
        </AdminSection>
      ) : null}

      <AdminSection title="API bağlantısı" subtitle="Test ve senkron işlemleri sunucu fonksiyonu üzerinden çalışır; her işlem denetim kaydına yazılır.">
        <View style={sharedStyles.actions}>
          <Button label="Bağlantıyı test et" size="sm" fullWidth={false} loading={testing} onPress={() => void runTest()} />
          {canNotify ? (
            <Button
              label="Bildirim kuyruğunu işle"
              size="sm"
              variant="outline"
              fullWidth={false}
              loading={dispatch.isPending}
              onPress={() =>
                ask({
                  title: 'Bildirim kuyruğunu şimdi işle',
                  description: 'Bekleyen maç bildirimleri yalnızca onay vermiş kullanıcılara dağıtılır.',
                  run: (reason) => dispatch.mutateAsync({ reason }),
                  success: 'Kuyruk işlendi.',
                })
              }
            />
          ) : null}
        </View>
        {test ? (
          <ListRow>
            {test.key_missing ? (
              <AppText variant="body" color="danger">
                {isTff ? 'TFF_SUPERLIG_API_KEY tanımlı değil.' : 'API_FOOTBALL_KEY tanımlı değil.'}
              </AppText>
            ) : test.ok ? (
              <>
                <AppText variant="label" color="success">
                  Bağlantı başarılı · {test.latency_ms ?? '?'} ms
                </AppText>
                {isTff ? (
                  <Muted>
                    Hafta {test.week ?? '—'} · {test.match_count ?? '?'} maç · Kalan kota {test.quota_remaining ?? '?'} /{' '}
                    {test.quota_limit ?? '?'}
                  </Muted>
                ) : (
                  <>
                    <Muted>
                      Plan: {test.plan ?? '—'} · Abonelik {test.active ? 'aktif' : 'pasif'}
                      {test.subscription_end ? ` · Bitiş ${fmtTime(test.subscription_end)}` : ''}
                    </Muted>
                    <Muted>
                      Günlük: {test.used_day ?? '?'} kullanıldı / {test.limit_day ?? '?'} · Kalan {test.remaining_day ?? '?'}
                    </Muted>
                  </>
                )}
              </>
            ) : (
              <AppText variant="body" color="danger">
                Bağlantı başarısız: {test.error ?? 'bilinmeyen hata'}
              </AppText>
            )}
          </ListRow>
        ) : null}

        {canManage ? (
          <View style={sharedStyles.gap}>
            <AppText variant="label">Elle senkron</AppText>
            <View style={sharedStyles.actions}>
              {jobOptions.map((job) => {
                const active = jobs.includes(job.key);
                return (
                  <Button
                    key={job.key}
                    label={job.label}
                    size="sm"
                    variant={active ? 'primary' : 'outline'}
                    fullWidth={false}
                    onPress={() => setJobs((prev) => (active ? prev.filter((key) => key !== job.key) : [...prev, job.key]))}
                  />
                );
              })}
            </View>
            <Button
              label="Seçilenleri şimdi çalıştır"
              size="sm"
              fullWidth={false}
              disabled={jobs.length === 0}
              loading={run.isPending}
              onPress={() =>
                ask({
                  title: 'Senkronu elle çalıştır',
                  description: 'API kotasından düşer. Seçilen işler sunucuda sırayla yürütülür.',
                  run: async (reason) => {
                    const result = await run.mutateAsync({ jobs, reason });
                    if (result.key_missing) throw new Error(isTff ? 'TFF_SUPERLIG_API_KEY tanımlı değil.' : 'API_FOOTBALL_KEY tanımlı değil.');
                    const failed = result.logs.filter((log) => log.status === 'error');
                    if (failed.length) toast.error(`${failed.length} istek başarısız: ${failed[0]?.error ?? ''}`);
                  },
                  success: 'Senkron tamamlandı.',
                })
              }
            />
            {isTff ? (
              <View style={sharedStyles.rowLine}>
                <TextField
                  label="Belirli hafta (1–34)"
                  hint="Yalnızca o haftanın fikstür anlık görüntüsü tazelenir; aktif hafta değişmez."
                  keyboardType="number-pad"
                  value={week}
                  editable={!weekSync.isPending}
                  onChangeText={(text) => setWeek(text.replace(/[^0-9]/g, '').slice(0, 2))}
                  containerStyle={{ minWidth: 220, flexGrow: 1, flexBasis: 220 }}
                />
                <Button
                  label="Haftayı senkronize et"
                  size="sm"
                  variant="outline"
                  fullWidth={false}
                  disabled={!weekValid}
                  loading={weekSync.isPending}
                  onPress={() =>
                    ask({
                      title: `${weekNumber}. hafta senkronize edilsin mi?`,
                      description: 'Fikstür anlık görüntüsü güncellenir; API kotasından 1 istek düşer.',
                      run: async (reason) => {
                        const result = await weekSync.mutateAsync({ week: weekNumber, reason });
                        if (result.key_missing) throw new Error('TFF_SUPERLIG_API_KEY tanımlı değil.');
                        const failed = result.logs.filter((log) => log.status === 'error');
                        if (failed.length) toast.error(failed[0]?.error ?? 'Hafta senkronu başarısız.');
                      },
                      success: 'Hafta senkronu tamamlandı.',
                    })
                  }
                />
              </View>
            ) : null}
          </View>
        ) : null}
      </AdminSection>

      <AdminSection title="Maç" subtitle="Canlı veya sıradaki gerçek maç">
        {fixture ? (
          <ListRow onPress={() => router.push(`/trabzonspor/mac/${fixture.id}` as never)}>
            <AppText variant="label">{matchTitle(fixture)}</AppText>
            <Muted>
              #{fixture.id} · {statusLine(fixture)} · veri yaşı {fixture.data_age_seconds ?? '?'} sn
            </Muted>
          </ListRow>
        ) : (
          <Muted>Planlanmış maç yok.</Muted>
        )}
      </AdminSection>

      <TileGrid>
        <Tile label="Sohbet (10 dk)" value={data.chat.messages_10m} hint={`${data.chat.active_users} aktif kullanıcı`} />
        <Tile label="Açık sohbet şikâyeti" value={data.chat.open_reports} tone={data.chat.open_reports ? 'warning' : undefined} />
        <Tile label="Bildirim abonesi" value={data.notifications.subscribers} />
        <Tile label="Push (24 sa)" value={data.notifications.push_sent_24h} hint={`${data.notifications.push_failed_24h} başarısız · ${data.notifications.push_pending} bekliyor`} />
        <Tile label="Maç kaydı" value={data.counts.fixtures} hint={`${data.counts.competitions} aktif turnuva`} />
        <Tile label="TEST maçı" value={data.counts.test_fixtures} tone={data.counts.test_fixtures ? 'warning' : undefined} />
      </TileGrid>

      <AdminSection title="Son senkronlar">
        {Object.entries(data.last_sync).map(([key, value]) => (
          <View key={key} style={sharedStyles.rowLine}>
            <AppText variant="caption" color="textSecondary" style={{ width: 200 }}>
              {SYNC_LABELS[key] ?? key}
            </AppText>
            <AppText variant="caption">{fmtTime(value)}</AppText>
          </View>
        ))}
      </AdminSection>

      <AdminSection title="Son hatalar">
        {data.last_error ? (
          <AppText variant="caption" color="danger" selectable>
            {fmtTime(data.last_error_at)} · {data.last_error}
          </AppText>
        ) : null}
        {data.recent_errors.length === 0 ? (
          <Muted>Kayıtlı hata yok.</Muted>
        ) : (
          data.recent_errors.map((item, index) => (
            <ListRow key={`${item.at}-${index}`}>
              <AppText variant="caption">
                {fmtTime(item.at)} · {item.job}
                {item.endpoint ? ` · /${item.endpoint}` : ''}
                {item.http_status ? ` · HTTP ${item.http_status}` : ''}
              </AppText>
              <AppText variant="caption" color="danger" selectable>
                {item.error ?? '—'}
              </AppText>
            </ListRow>
          ))
        )}
      </AdminSection>
    </View>
  );
}
