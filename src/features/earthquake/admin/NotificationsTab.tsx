import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Button, SelectSheet, TextField } from '@/components/ui';
import { AdminSection, FilterChips, Pager } from '@/features/admin/components/AdminPage';
import { PersonCell } from '@/features/admin/components/Media';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { AdminQueryState } from '@/features/explore/admin/AdminExploreShared';
import { formatDateTime, Pill, RowCard } from '@/features/pharmacy/admin/shared';
import { useTheme } from '@/theme/ThemeProvider';

import { formatMagnitude } from '../utils/format';
import {
  adminApi,
  useAdminEvents,
  useAdminNotificationReaders,
  useAdminNotifications,
  useAdminPushFailures,
  useEarthquakeAdminMutation,
  type AdminEventRow,
  type AdminNotification,
} from './api';
import { SKIP_REASONS, STATUS_LABELS, useReasonAction } from './ui';

type StatusFilter = 'all' | 'pending' | 'fanning_out' | 'completed' | 'skipped' | 'failed' | 'cancelled';

export function NotificationsTab({ canNotify }: { canNotify: boolean }) {
  const toast = useAdminToast();
  const [status, setStatus] = useState<StatusFilter>('all');
  const [offset, setOffset] = useState(0);
  const [note, setNote] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sampleId, setSampleId] = useState<string | null>(null);
  const list = useAdminNotifications(status === 'all' ? null : status, offset, true);
  const sampleEvents = useAdminEvents({ status: null, source: null, region: null, search: '', offset: 0 }, canNotify);
  const failures = useAdminPushFailures(canNotify);
  const retry = useEarthquakeAdminMutation(adminApi.retryFailed);
  const testPush = useEarthquakeAdminMutation(adminApi.testPush);
  const { ask, dialog } = useReasonAction();

  const sampleItems = sampleEvents.data?.items ?? [];
  const sampleLabel = (item: AdminEventRow) =>
    `${formatMagnitude(item.magnitude, item.magnitude_type)} · ${item.location ?? '—'} · ${formatDateTime(item.occurred_at)} · ${item.canonical_id}`;
  const selectedSample = sampleItems.find((item) => item.id === sampleId) ?? null;

  return (
    <View style={{ gap: 14 }}>
      {canNotify ? (
        <AdminSection
          title="TEST bildirimi"
          subtitle="Yalnızca sizin kayıtlı cihazlarınıza ve uygulama içi kutunuza gider; “TEST” olarak etiketlenir ve hiçbir deprem kaydına bağlanmaz."
        >
          <TextField label="Not (isteğe bağlı)" value={note} onChangeText={setNote} maxLength={120} />
          <Button
            label="Bana TEST bildirimi gönder"
            size="sm"
            variant="outline"
            fullWidth={false}
            loading={testPush.isPending}
            onPress={() =>
              testPush.mutate(
                { note: note.trim() || null },
                {
                  onSuccess: (result) =>
                    toast.success(
                      result.devices > 0
                        ? `TEST bildirimi ${result.devices} cihazınıza kuyruğa alındı.`
                        : 'Kayıtlı push cihazınız yok; TEST yalnızca uygulama içi kutunuza düştü.',
                    ),
                  onError: (error) => toast.error(error.message),
                },
              )
            }
          />
        </AdminSection>
      ) : null}

      {canNotify ? (
        <AdminSection
          title="Örnek deprem bildirimi"
          subtitle="Seçtiğiniz kaydın bildirimi kullanıcılara giden başlık, metin ve yönlendirmeyle birebir üretilir; yalnızca sizin cihazlarınıza ve uygulama içi kutunuza gider."
        >
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Button
              label={selectedSample ? sampleLabel(selectedSample) : 'Deprem kaydı seç'}
              size="sm"
              variant="outline"
              fullWidth={false}
              onPress={() => setPickerOpen(true)}
            />
            <Button
              label="Gerçek formatta bana gönder"
              size="sm"
              fullWidth={false}
              disabled={!sampleId}
              loading={testPush.isPending}
              onPress={() =>
                testPush.mutate(
                  { note: null, eventId: sampleId },
                  {
                    onSuccess: (result) =>
                      toast.success(
                        result.devices > 0
                          ? `Örnek bildirim ${result.devices} cihazınıza kuyruğa alındı.`
                          : 'Kayıtlı push cihazınız yok; örnek yalnızca uygulama içi kutunuza düştü.',
                      ),
                    onError: (error) => toast.error(error.message),
                  },
                )
              }
            />
          </View>
        </AdminSection>
      ) : null}

      <AdminSection
        title="Bildirim kuyruğu"
        action={
          canNotify ? (
            <Button
              label="Başarısızları yeniden dene"
              size="sm"
              variant="outline"
              fullWidth={false}
              onPress={() =>
                ask({
                  title: 'Başarısız push gönderimleri yeniden denensin mi?',
                  description: 'Yalnızca geçerlilik süresi dolmamış ve token’ı geçerli cihazlar yeniden kuyruğa alınır.',
                  run: async (reason) => {
                    const result = await retry.mutateAsync({ eventId: null, reason });
                    toast.info(`${result.requeued} gönderim yeniden kuyruğa alındı.`);
                    return result;
                  },
                })
              }
            />
          ) : null
        }
      >
        <FilterChips
          options={(['all', 'pending', 'fanning_out', 'completed', 'skipped', 'failed', 'cancelled'] as const).map((key) => ({
            key,
            label: key === 'all' ? 'Tümü' : STATUS_LABELS[key] ?? key,
          }))}
          value={status}
          onChange={(value) => {
            setStatus(value as StatusFilter);
            setOffset(0);
          }}
        />
        <AdminQueryState loading={list.isLoading} error={list.isError ? list.error.message : null} onRetry={() => void list.refetch()}>
          {(list.data?.items ?? []).length === 0 ? (
            <AppText variant="caption" color="textSecondary">
              Kayıt yok.
            </AppText>
          ) : null}
          {(list.data?.items ?? []).map((item) => (
            <NotificationRow key={item.id} item={item} />
          ))}
          <Pager total={list.data?.total ?? 0} limit={20} offset={offset} onChange={setOffset} />
        </AdminQueryState>
      </AdminSection>

      {canNotify ? (
        <AdminSection title="Başarısız push gönderimleri">
          <AdminQueryState loading={failures.isLoading} error={failures.isError ? failures.error.message : null} onRetry={() => void failures.refetch()}>
            {(failures.data?.items ?? []).length === 0 ? (
              <AppText variant="caption" color="textSecondary">
                Başarısız gönderim yok.
              </AppText>
            ) : (
              (failures.data?.items ?? []).map((item) => (
                <AppText key={item.id} variant="caption" color="textSecondary">
                  {formatDateTime(item.created_at)} · {item.platform ?? '—'} · {STATUS_LABELS[item.status] ?? item.status} · deneme {item.retry_count} ·{' '}
                  {item.error ?? ''} {item.message ?? ''}
                </AppText>
              ))
            )}
          </AdminQueryState>
        </AdminSection>
      ) : null}
      <SelectSheet
        visible={pickerOpen}
        title="Örnek bildirim için deprem seçin"
        options={sampleItems.map(sampleLabel)}
        value={selectedSample ? sampleLabel(selectedSample) : null}
        onSelect={(label) => {
          setSampleId(sampleItems.find((item) => sampleLabel(item) === label)?.id ?? null);
          setPickerOpen(false);
        }}
        onClose={() => setPickerOpen(false)}
        emptyLabel={sampleEvents.isLoading ? 'Yükleniyor…' : 'Deprem kaydı bulunamadı.'}
      />
      {dialog}
    </View>
  );
}

/** Bildirim kartı + açılır "Tıklayanlar" listesi (uygulama içi okundu = tıklama). */
function NotificationRow({ item }: { item: AdminNotification }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const readers = useAdminNotificationReaders(item.id, offset, open);
  const data = readers.data;

  return (
    <View>
      <RowCard
        title={item.title ?? (item.type === 'test' ? 'TEST' : 'Deprem bildirimi')}
        subtitle={`${formatDateTime(item.created_at)}${item.event ? ` · ${item.event.canonical_id} · ${formatMagnitude(item.event.magnitude, item.event.magnitude_type)} · ${item.event.location ?? ''}` : ''}`}
        meta={`${item.body ?? ''}\nAlıcı ${item.recipients} · uygulama içi ${item.in_app} · push kuyruğu ${item.push_queued} · sessiz saat ${item.push_suppressed}${
          item.push ? ` · gönderilen ${item.push.sent + item.push.delivered} · teslim ${item.push.delivered} · başarısız ${item.push.failed} · geçersiz ${item.push.invalid} · süresi dolan ${item.push.expired} · bekleyen ${item.push.pending}` : ''
        }${item.skip_reason ? ` · Atlama nedeni: ${SKIP_REASONS[item.skip_reason] ?? item.skip_reason}` : ''}`}
        badges={
          <>
            <Pill label={item.type === 'test' ? 'TEST' : item.type === 'revision' ? 'Güncelleme' : 'Yeni'} tone={item.type === 'test' ? 'warning' : 'neutral'} />
            <Pill label={STATUS_LABELS[item.status] ?? item.status} tone={item.status === 'completed' ? 'success' : item.status === 'failed' ? 'danger' : 'neutral'} />
            {item.priority === 'high' ? <Pill label="Önemli" tone="warning" /> : null}
          </>
        }
        actions={
          item.in_app > 0 ? (
            <Button
              label={open ? 'Tıklayanları gizle' : `Tıklayanlar${data ? ` (${data.readers}/${data.total})` : ''}`}
              size="sm"
              variant="outline"
              fullWidth={false}
              onPress={() => {
                setOpen(!open);
                setOffset(0);
              }}
            />
          ) : undefined
        }
      />
      {open ? (
        <View
          style={{
            marginTop: 6,
            marginLeft: 10,
            padding: 10,
            borderRadius: 12,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surfaceMuted,
            gap: 8,
          }}
        >
          <AdminQueryState
            loading={readers.isLoading}
            error={readers.isError ? readers.error.message : null}
            onRetry={() => void readers.refetch()}
          >
            {data ? (
              <AppText variant="caption" color="textSecondary">
                {data.readers} kişi okudu · {data.total} uygulama içi alıcı
              </AppText>
            ) : null}
            {(data?.items ?? []).length === 0 ? (
              <AppText variant="caption" color="textTertiary">
                Alıcı yok.
              </AppText>
            ) : null}
            {(data?.items ?? []).map((reader) => (
              <View key={reader.user_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <PersonCell
                    name={reader.name ?? reader.username}
                    username={reader.username}
                    avatar={reader.avatar_path}
                    verified={reader.is_verified}
                  />
                </View>
                <AppText
                  variant="caption"
                  color={reader.read_at ? 'success' : 'textTertiary'}
                  style={{ flexShrink: 0 }}
                >
                  {reader.read_at ? `Okundu ${formatDateTime(reader.read_at)}` : 'Okunmadı'}
                </AppText>
              </View>
            ))}
            {data && data.total > 50 ? (
              <Pager total={data.total} limit={50} offset={offset} onChange={setOffset} />
            ) : null}
          </AdminQueryState>
        </View>
      ) : null}
    </View>
  );
}
