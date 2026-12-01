import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Switch, View } from 'react-native';

import { AppText, Badge, Button, TextField } from '@/components/ui';
import { supabase } from '@/services/supabase/client';
import { useTheme } from '@/theme/ThemeProvider';

import {
  sportsAdminApi,
  useSportsAdminMutation,
  useSportsAdminPolls,
  type AdminPoll,
} from '../admin/api';
import { POLL_ACTION_COPY, POLL_STATUS_META, pollUiActions, type PollUiAction } from '../poll-admin';
import { SectionCard } from './ui';

type PollAccess = { can_manage: boolean; can_approve: boolean };

function usePollAccess(fixtureId: number, enabled: boolean) {
  return useQuery<PollAccess>({
    queryKey: ['sports', 'poll-access', fixtureId],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('sports_poll_access', { p_fixture: fixtureId });
      if (error) throw error;
      return (data ?? { can_manage: false, can_approve: false }) as PollAccess;
    },
  });
}

/** Maç sayfasındaki anket yönetimi: yalnızca yetkili hesaplara gösterilir. */
export function usePollAdminAccess(fixtureId: number) {
  const access = usePollAccess(fixtureId, true);
  return {
    canManage: Boolean(access.data?.can_manage),
    canApproveDelete: Boolean(access.data?.can_approve),
    loading: access.isLoading,
  };
}

/** Ayarlar gibi maç bağlamı olmayan ekranlar için genel yetki kontrolü. */
export function usePollAdminAccessAny() {
  const access = useQuery<PollAccess>({
    queryKey: ['sports', 'poll-access', 'global'],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('sports_poll_access', { p_fixture: null });
      if (error) throw error;
      return (data ?? { can_manage: false, can_approve: false }) as PollAccess;
    },
  });
  return {
    canManage: Boolean(access.data?.can_manage),
    canApproveDelete: Boolean(access.data?.can_approve),
    loading: access.isLoading,
  };
}

type PendingAction = {
  poll: AdminPoll;
  item: PollUiAction | { key: 'approve' | 'reject'; label: string; action: 'close' };
};

type ScheduleMode = 'now' | 'later' | 'draft';

const SCHEDULE_PRESETS: { key: string; label: string; minutes: number | null }[] = [
  { key: 'h1', label: '+1 saat', minutes: 60 },
  { key: 'h3', label: '+3 saat', minutes: 180 },
  { key: 'tomorrow', label: 'Yarın', minutes: null },
];

function parseCustomDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi] = match;
  const date = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi));
  return Number.isNaN(date.getTime()) ? null : date;
}

function ChipRow<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.chipRow}>
      {options.map((option) => {
        const active = option.key === value;
        return (
          <Pressable
            key={option.key}
            onPress={() => onChange(option.key)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={[styles.chip, { backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted }]}
          >
            <AppText variant="caption" style={{ color: active ? theme.colors.onPrimary : theme.colors.text }}>
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function ReasonModal({
  visible,
  title,
  description,
  destructive,
  loading,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  description?: string;
  destructive?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const { theme } = useTheme();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalBackdrop}>
        <View style={[styles.modalCard, { backgroundColor: theme.colors.surface }]}>
          <AppText variant="h3">{title}</AppText>
          {description ? (
            <AppText variant="body" color="textSecondary">
              {description}
            </AppText>
          ) : null}
          <TextField
            label="Gerekçe (zorunlu)"
            value={reason}
            onChangeText={setReason}
            placeholder="İşlem gerekçesi"
          />
          {error ? (
            <AppText variant="caption" color="danger">
              {error}
            </AppText>
          ) : null}
          <View style={styles.modalActions}>
            <Button label="Vazgeç" variant="outline" size="sm" fullWidth={false} onPress={onCancel} disabled={loading} />
            <Button
              label="Onayla"
              variant={destructive ? 'danger' : 'primary'}
              size="sm"
              fullWidth={false}
              loading={loading}
              onPress={() => {
                const value = reason.trim();
                if (value.length < 5) {
                  setError('Gerekçe en az 5 karakter olmalı.');
                  return;
                }
                onConfirm(value);
              }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function PollAdminPanel({ fixtureId }: { fixtureId: number }) {
  const { theme } = useTheme();
  const queryClient = useQueryClient();
  const { canManage, canApproveDelete } = usePollAdminAccess(fixtureId);
  const polls = useSportsAdminPolls(canManage ? fixtureId : null);
  const pollAction = useSportsAdminMutation(sportsAdminApi.pollAction);
  const deleteReview = useSportsAdminMutation(sportsAdminApi.pollDeleteReview);
  const create = useSportsAdminMutation(sportsAdminApi.createPoll);

  const [pending, setPending] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('');
  const [reason, setReason] = useState('');
  const [allowChange, setAllowChange] = useState(false);
  const [visibility, setVisibility] = useState<'after_vote' | 'always' | 'after_close'>('after_vote');
  const [closesIn, setClosesIn] = useState('');
  const [mode, setMode] = useState<ScheduleMode>('now');
  const [preset, setPreset] = useState<string>('h1');
  const [customDate, setCustomDate] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const optionList = useMemo(
    () => options.split('\n').map((item) => item.trim()).filter(Boolean),
    [options],
  );

  if (!canManage) return null;

  const opensAt = (): string | null => {
    if (mode !== 'later') return null;
    if (preset === 'custom') {
      const parsed = parseCustomDate(customDate);
      return parsed ? parsed.toISOString() : null;
    }
    if (preset === 'tomorrow') {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      return d.toISOString();
    }
    const minutes = SCHEDULE_PRESETS.find((item) => item.key === preset)?.minutes ?? 60;
    return new Date(Date.now() + minutes * 60_000).toISOString();
  };

  const submitCreate = async () => {
    const at = mode === 'later' ? opensAt() : null;
    if (mode === 'later' && !at) {
      setError('Yayın tarihi geçersiz. Örnek: 2026-12-05 20:30');
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await create.mutateAsync({
        fixture: fixtureId,
        question: question.trim(),
        options: optionList,
        opensAt: at,
        closesAt: closesIn ? new Date(Date.now() + Number(closesIn) * 60_000).toISOString() : null,
        allowChange,
        visibility,
        reason: reason.trim(),
        draft: mode === 'draft',
      });
      void queryClient.invalidateQueries({ queryKey: ['sports', 'fixture', fixtureId, 'polls'] });
      setQuestion('');
      setOptions('');
      setReason('');
      setClosesIn('');
      setCreateOpen(false);
      setNotice(mode === 'draft' ? 'Anket taslak olarak kaydedildi.' : mode === 'later' ? 'Anket planlandı.' : 'Anket yayınlandı.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'İşlem başarısız.');
    }
  };

  const confirmPending = async (inputReason: string) => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.item.key === 'approve' || pending.item.key === 'reject') {
        await deleteReview.mutateAsync({
          id: pending.poll.id,
          decision: pending.item.key,
          reason: inputReason,
          confirm: pending.item.key === 'approve',
        });
        setNotice(pending.item.key === 'approve' ? 'Anket silindi.' : 'Silme talebi reddedildi.');
      } else {
        await pollAction.mutateAsync({ id: pending.poll.id, action: pending.item.action, reason: inputReason });
        setNotice('İşlem tamamlandı.');
      }
      setPending(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'İşlem başarısız.');
    } finally {
      setBusy(false);
    }
  };

  const pendingCopy = pending
    ? pending.item.key === 'approve'
      ? {
          title: 'Silme talebi onaylansın mı?',
          description: 'Anket kalıcı olarak silinecek (soft delete). Bu işlem ikinci onaydır ve geri alınamaz.',
          destructive: true,
        }
      : pending.item.key === 'reject'
        ? { title: 'Silme talebi reddedilsin mi?', description: 'Anket talep öncesi durumuna döner.', destructive: false }
        : {
            title: POLL_ACTION_COPY[pending.item.action]?.title ?? 'Onayla',
            description: POLL_ACTION_COPY[pending.item.action]?.description,
            destructive: 'destructive' in pending.item ? pending.item.destructive : false,
          }
    : null;

  return (
    <View style={styles.col}>
      <SectionCard
        title="Anket yönetimi"
        right={
          <Button
            label={createOpen ? 'Kapat' : 'Yeni anket'}
            size="sm"
            variant="outline"
            fullWidth={false}
            onPress={() => setCreateOpen((open) => !open)}
          />
        }
      >
        <AppText variant="caption" color="textSecondary">
          Yetkili hesap: anket oluştur, planla, duraklat, gizle, iptal et veya silme talebi aç.
        </AppText>
        {notice ? (
          <AppText variant="caption" color="success">
            {notice}
          </AppText>
        ) : null}
        {error ? (
          <AppText variant="caption" color="danger">
            {error}
          </AppText>
        ) : null}
        {polls.isLoading ? <AppText variant="caption" color="textSecondary">Yükleniyor…</AppText> : null}
        {polls.isError ? (
          <AppText variant="caption" color="danger">
            {polls.error.message}
          </AppText>
        ) : null}
        {(polls.data ?? []).length === 0 && !polls.isLoading && !polls.isError ? (
          <AppText variant="caption" color="textSecondary">Bu maç için henüz anket yok.</AppText>
        ) : null}

        {(polls.data ?? []).map((poll) => {
          const meta = POLL_STATUS_META[poll.status] ?? { label: poll.status, tone: 'neutral' as const };
          return (
            <View key={poll.id} style={[styles.pollCard, { borderColor: theme.colors.border }]}>
              <View style={styles.pollHeader}>
                <AppText variant="label" style={styles.flex}>
                  {poll.question}
                </AppText>
                <Badge label={meta.label} tone={meta.tone} />
              </View>
              <AppText variant="caption" color="textSecondary">
                {poll.real_total} oy
                {poll.auto_key ? ' · otomatik' : ''}
                {poll.end_reason === 'manual_end' ? ' · erken bitirildi' : ''}
                {poll.end_reason === 'expired' ? ' · süresi doldu' : ''}
                {poll.hidden_reason ? ` · gizleme: ${poll.hidden_reason}` : ''}
                {poll.cancelled_reason ? ` · iptal: ${poll.cancelled_reason}` : ''}
                {poll.deletion_reason ? ` · silme talebi: ${poll.deletion_reason}` : ''}
              </AppText>
              {poll.real_options.map((option) => (
                <AppText key={option.id} variant="caption" color="textSecondary">
                  {option.label}: {option.votes}
                </AppText>
              ))}
              <View style={styles.actions}>
                {pollUiActions(poll.status).map((item) => (
                  <Button
                    key={item.key}
                    label={item.label}
                    size="sm"
                    variant={item.destructive ? 'danger' : 'outline'}
                    fullWidth={false}
                    onPress={() => {
                      setError(null);
                      setPending({ poll, item });
                    }}
                  />
                ))}
                {poll.status === 'deletion_requested' && canApproveDelete ? (
                  <>
                    <Button
                      label="Onayla (sil)"
                      size="sm"
                      variant="danger"
                      fullWidth={false}
                      onPress={() => {
                        setError(null);
                        setPending({ poll, item: { key: 'approve', label: 'Onayla', action: 'close' } });
                      }}
                    />
                    <Button
                      label="Reddet"
                      size="sm"
                      variant="outline"
                      fullWidth={false}
                      onPress={() => {
                        setError(null);
                        setPending({ poll, item: { key: 'reject', label: 'Reddet', action: 'close' } });
                      }}
                    />
                    </>
                ) : null}
              </View>
            </View>
          );
        })}

        {createOpen ? (
          <View style={styles.form}>
            <TextField label="Anket sorusu" value={question} onChangeText={setQuestion} maxLength={160} />
            <TextField label="Seçenekler (her satıra bir)" value={options} onChangeText={setOptions} multiline />
            <TextField
              label="Kapanış (dakika sonra, boş = süresiz)"
              value={closesIn}
              onChangeText={(text) => setClosesIn(text.replace(/[^0-9]/g, ''))}
              keyboardType="number-pad"
            />
            <AppText variant="label">Yayınlama</AppText>
            <ChipRow
              options={[
                { key: 'now', label: 'Hemen' },
                { key: 'later', label: 'İleri tarih' },
                { key: 'draft', label: 'Taslak' },
              ]}
              value={mode}
              onChange={setMode}
            />
            {mode === 'later' ? (
              <View style={styles.gap}>
                <ChipRow
                  options={[
                    ...SCHEDULE_PRESETS.map((item) => ({ key: item.key, label: item.label })),
                    { key: 'custom', label: 'Özel' },
                  ]}
                  value={preset}
                  onChange={setPreset}
                />
                {preset === 'custom' ? (
                  <TextField
                    label="Tarih ve saat"
                    value={customDate}
                    onChangeText={setCustomDate}
                    placeholder="2026-12-05 20:30"
                    hint="Cihaz saat diliminde yorumlanır."
                  />
                ) : null}
              </View>
            ) : null}
            <AppText variant="label">Sonuç görünürlüğü</AppText>
            <ChipRow
              options={[
                { key: 'after_vote', label: 'Oy verince' },
                { key: 'always', label: 'Her zaman' },
                { key: 'after_close', label: 'Kapanınca' },
              ]}
              value={visibility}
              onChange={setVisibility}
            />
            <View style={styles.switchRow}>
              <AppText variant="label" style={styles.flex}>Kullanıcı oyunu değiştirebilir</AppText>
              <Switch value={allowChange} onValueChange={setAllowChange} trackColor={{ true: theme.colors.primary }} />
            </View>
            <TextField
              label="Gerekçe (zorunlu)"
              value={reason}
              onChangeText={setReason}
              placeholder="Örn. Taraftar anketi için planlandı"
            />
            <Button
              label={mode === 'draft' ? 'Taslak kaydet' : mode === 'later' ? 'Planla' : 'Yayınla'}
              size="sm"
              fullWidth={false}
              disabled={question.trim().length < 5 || optionList.length < 2 || reason.trim().length < 5}
              loading={create.isPending}
              onPress={() => void submitCreate()}
            />
          </View>
        ) : null}
      </SectionCard>

      <ReasonModal
        visible={pending != null}
        title={pendingCopy?.title ?? ''}
        description={pendingCopy?.description}
        destructive={pendingCopy?.destructive}
        loading={busy}
        onCancel={() => (busy ? undefined : setPending(null))}
        onConfirm={(inputReason) => void confirmPending(inputReason)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  col: { gap: 12 },
  flex: { flex: 1 },
  gap: { gap: 10 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  form: { gap: 12 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pollCard: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 8 },
  pollHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 24 },
  modalCard: { borderRadius: 18, padding: 18, gap: 12 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10 },
});
