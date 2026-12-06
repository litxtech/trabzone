import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionSheet, AppText, Badge, Button, IconButton, Screen, TextField } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { useRouter } from '@/utils/router';

import {
  useAdminPolls,
  usePollAction,
  usePollCreate,
  usePollsCanManage,
} from '@/features/polls/hooks/use-polls';
import type { Poll, PollState } from '@/features/polls/types';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

const STATE_META: Record<PollState, { label: string; tone: 'primary' | 'warning' | 'success' | 'danger' | 'neutral' }> = {
  draft: { label: 'Taslak', tone: 'neutral' },
  scheduled: { label: 'Planlandı', tone: 'primary' },
  active: { label: 'Aktif', tone: 'success' },
  paused: { label: 'Duraklatıldı', tone: 'warning' },
  closed: { label: 'Kapandı', tone: 'neutral' },
  cancelled: { label: 'İptal', tone: 'danger' },
};

const VISIBILITY_OPTIONS: { key: 'always' | 'after_vote' | 'after_close'; label: string }[] = [
  { key: 'always', label: 'Her zaman görünür' },
  { key: 'after_vote', label: 'Oy verince görünür' },
  { key: 'after_close', label: 'Kapanınca görünür' },
];

const CLOSE_OPTIONS: { key: string; label: string; hours: number | null }[] = [
  { key: 'none', label: 'Süresiz', hours: null },
  { key: '24h', label: '24 saat', hours: 24 },
  { key: '3d', label: '3 gün', hours: 72 },
  { key: '7d', label: '7 gün', hours: 168 },
];

type CreateForm = {
  question: string;
  options: string[];
  closeKey: string;
  allowChange: boolean;
  visibility: 'always' | 'after_vote' | 'after_close';
  asDraft: boolean;
};

const EMPTY_FORM: CreateForm = {
  question: '',
  options: ['', ''],
  closeKey: 'none',
  allowChange: false,
  visibility: 'after_vote',
  asDraft: false,
};

export default function PollAdminSettingsScreen() {
  return (
    <FeatureGate feature="module.polls" title="Anketler">
      <PollAdminSettingsScreenInner />
    </FeatureGate>
  );
}

function PollAdminSettingsScreenInner() {
  const { theme } = useTheme();
  const router = useRouter();
  const canManage = usePollsCanManage();
  const polls = useAdminPolls(canManage.data === true);
  const create = usePollCreate();
  const action = usePollAction();

  const [form, setForm] = useState<CreateForm | null>(null);
  const [sheetPoll, setSheetPoll] = useState<Poll | null>(null);
  const [error, setError] = useState<string | null>(null);

  const items = useMemo(() => polls.data ?? [], [polls.data]);

  const submitCreate = () => {
    if (!form) return;
    const question = form.question.trim();
    const options = form.options.map((o) => o.trim()).filter(Boolean);
    if (question.length < 3) {
      setError('Soru en az 3 karakter olmalı.');
      return;
    }
    if (options.length < 2) {
      setError('En az 2 seçenek gir.');
      return;
    }
    if (options.length > 6) {
      setError('En fazla 6 seçenek olabilir.');
      return;
    }
    setError(null);
    const close = CLOSE_OPTIONS.find((o) => o.key === form.closeKey);
    const closesAt = close?.hours ? new Date(Date.now() + close.hours * 3_600_000).toISOString() : null;
    create.mutate(
      {
        question,
        options,
        closesAt,
        allowChange: form.allowChange,
        resultsVisibility: form.visibility,
        status: form.asDraft ? 'draft' : 'active',
      },
      {
        onSuccess: () => setForm(null),
        onError: (failure) => setError(failure.message || 'Anket oluşturulamadı.'),
      },
    );
  };

  const runAction = (key: string) => {
    if (!sheetPoll) return;
    const map: Record<string, Parameters<typeof action.mutate>[0]['action']> = {
      activate: 'activate',
      pause: 'pause',
      resume: 'resume',
      close: 'close',
      cancel: 'cancel',
      delete: 'delete',
    };
    const a = map[key];
    if (!a) return;
    action.mutate(
      { pollId: sheetPoll.id, action: a },
      { onError: (failure) => setError(failure.message || 'İşlem başarısız.') },
    );
    setSheetPoll(null);
  };

  const sheetItems = useMemo(() => {
    if (!sheetPoll) return [];
    const allowed: Record<string, { key: string; label: string; destructive?: boolean }[]> = {
      draft: [
        { key: 'activate', label: 'Yayınla' },
        { key: 'close', label: 'Kapat' },
        { key: 'delete', label: 'Sil', destructive: true },
      ],
      active: [
        { key: 'pause', label: 'Duraklat' },
        { key: 'close', label: 'Kapat' },
        { key: 'cancel', label: 'İptal et', destructive: true },
      ],
      paused: [
        { key: 'resume', label: 'Yeniden başlat' },
        { key: 'close', label: 'Kapat' },
        { key: 'cancel', label: 'İptal et', destructive: true },
      ],
      closed: [{ key: 'delete', label: 'Sil', destructive: true }],
      cancelled: [{ key: 'delete', label: 'Sil', destructive: true }],
      scheduled: [
        { key: 'activate', label: 'Şimdi yayınla' },
        { key: 'close', label: 'Kapat' },
        { key: 'cancel', label: 'İptal et', destructive: true },
      ],
    };
    return (allowed[sheetPoll.state] ?? []).map((i) => ({
      ...i,
      icon: 'stats-chart-outline' as const,
    }));
  }, [sheetPoll]);

  const allowed = canManage.data === true;

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <View style={styles.header}>
        <IconButton name="chevron-back" accessibilityLabel="Geri" variant="surface" size={20} onPress={() => router.back()} />
        <AppText variant="h3">Anket yönetimi</AppText>
        {allowed ? (
          <IconButton
            name="add"
            accessibilityLabel="Yeni anket"
            variant="surface"
            size={20}
            onPress={() => {
              setError(null);
              setForm({ ...EMPTY_FORM, options: ['', ''] });
            }}
          />
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

      {!canManage.isLoading && !allowed ? (
        <View style={styles.center}>
          <Ionicons name="lock-closed-outline" size={28} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textSecondary" align="center">
            Anket yönetimi için yönetici yetkisi gerekir.
          </AppText>
        </View>
      ) : form ? (
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          <AppText variant="overline" color="textTertiary">YENİ ANKET</AppText>
          <TextField
            label="Soru"
            placeholder="Örn. Hafta sonu nereye gidelim?"
            value={form.question}
            onChangeText={(v) => setForm({ ...form, question: v })}
            maxLength={300}
          />

          <AppText variant="overline" color="textTertiary" style={styles.subLabel}>
            SEÇENEKLER ({form.options.filter((o) => o.trim()).length}/6)
          </AppText>
          {form.options.map((opt, index) => (
            <View key={index} style={styles.optionRow}>
              <View style={{ flex: 1 }}>
                <TextField
                  placeholder={`Seçenek ${index + 1}`}
                  value={opt}
                  onChangeText={(v) => {
                    const next = [...form.options];
                    next[index] = v;
                    setForm({ ...form, options: next });
                  }}
                  maxLength={120}
                />
              </View>
              {form.options.length > 2 ? (
                <IconButton
                  name="close-circle"
                  accessibilityLabel="Seçeneği kaldır"
                  variant="surface"
                  size={18}
                  onPress={() => setForm({ ...form, options: form.options.filter((_, i) => i !== index) })}
                />
              ) : null}
            </View>
          ))}
          {form.options.length < 6 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setForm({ ...form, options: [...form.options, ''] })}
              style={styles.addOption}
            >
              <Ionicons name="add" size={16} color={theme.colors.primary} />
              <AppText variant="label" color="primary">Seçenek ekle</AppText>
            </Pressable>
          ) : null}

          <AppText variant="overline" color="textTertiary" style={styles.subLabel}>BİTİŞ</AppText>
          <View style={styles.chipRow}>
            {CLOSE_OPTIONS.map((opt) => (
              <Pressable
                key={opt.key}
                onPress={() => setForm({ ...form, closeKey: opt.key })}
                style={[styles.chip, {
                  borderColor: form.closeKey === opt.key ? theme.colors.primary : theme.colors.border,
                  backgroundColor: form.closeKey === opt.key ? theme.colors.primarySoft : theme.colors.surface,
                }]}
              >
                <AppText variant="label" color={form.closeKey === opt.key ? 'primary' : 'text'}>
                  {opt.label}
                </AppText>
              </Pressable>
            ))}
          </View>

          <AppText variant="overline" color="textTertiary" style={styles.subLabel}>SONUÇLAR</AppText>
          <View style={styles.chipRow}>
            {VISIBILITY_OPTIONS.map((opt) => (
              <Pressable
                key={opt.key}
                onPress={() => setForm({ ...form, visibility: opt.key })}
                style={[styles.chip, {
                  borderColor: form.visibility === opt.key ? theme.colors.primary : theme.colors.border,
                  backgroundColor: form.visibility === opt.key ? theme.colors.primarySoft : theme.colors.surface,
                }]}
              >
                <AppText variant="label" color={form.visibility === opt.key ? 'primary' : 'text'}>
                  {opt.label}
                </AppText>
              </Pressable>
            ))}
          </View>

          <View style={styles.toggleRow}>
            <AppText variant="label">Oy değiştirilebilsin</AppText>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: form.allowChange }}
              onPress={() => setForm({ ...form, allowChange: !form.allowChange })}
              style={[styles.toggle, {
                backgroundColor: form.allowChange ? theme.colors.primary : theme.colors.border,
              }]}
            >
              <View style={[styles.toggleKnob, { transform: [{ translateX: form.allowChange ? 18 : 2 }] }]} />
            </Pressable>
          </View>
          <View style={styles.toggleRow}>
            <AppText variant="label">Taslak olarak kaydet</AppText>
            <Pressable
              accessibilityRole="switch"
              accessibilityState={{ checked: form.asDraft }}
              onPress={() => setForm({ ...form, asDraft: !form.asDraft })}
              style={[styles.toggle, {
                backgroundColor: form.asDraft ? theme.colors.primary : theme.colors.border,
              }]}
            >
              <View style={[styles.toggleKnob, { transform: [{ translateX: form.asDraft ? 18 : 2 }] }]} />
            </Pressable>
          </View>

          {error ? (
            <AppText variant="caption" color="danger" style={styles.error}>{error}</AppText>
          ) : null}

          <View style={styles.formActions}>
            <Button
              label={form.asDraft ? 'Taslak kaydet' : 'Yayınla'}
              onPress={submitCreate}
              loading={create.isPending}
            />
            <Button label="Vazgeç" variant="ghost" onPress={() => setForm(null)} />
          </View>
        </ScrollView>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(poll) => poll.id}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            polls.isLoading ? (
              <AppText variant="body" color="textSecondary" align="center" style={styles.empty}>
                Yükleniyor…
              </AppText>
            ) : (
              <View style={styles.center}>
                <Ionicons name="stats-chart-outline" size={28} color={theme.colors.textTertiary} />
                <AppText variant="body" color="textSecondary" align="center">
                  Henüz anket yok. Sağ üstten yeni anket oluştur.
                </AppText>
              </View>
            )
          }
          renderItem={({ item }) => {
            const meta = STATE_META[item.state] ?? STATE_META.draft;
            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => setSheetPoll(item)}
                style={({ pressed }) => [
                  styles.row,
                  { backgroundColor: theme.colors.surface, borderColor: theme.colors.border, opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <View style={styles.rowText}>
                  <AppText variant="label" numberOfLines={2}>{item.question}</AppText>
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    {item.options.length} seçenek · {item.total_votes} oy
                    {item.created_by_name ? ` · ${item.created_by_name}` : ''} · {formatRelativeTr(item.created_at)}
                  </AppText>
                </View>
                <Badge label={meta.label} tone={meta.tone} />
              </Pressable>
            );
          }}
        />
      )}

      <ActionSheet
        visible={sheetPoll != null}
        title={sheetPoll?.question}
        message={sheetPoll ? `${sheetPoll.total_votes} oy · ${STATE_META[sheetPoll.state]?.label ?? ''}` : undefined}
        items={sheetItems}
        onSelect={runAction}
        onClose={() => setSheetPoll(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 8 },
  headerSpacer: { width: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  list: { padding: 12, gap: 8, paddingBottom: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 12 },
  rowText: { flex: 1, gap: 3 },
  empty: { paddingVertical: 40 },
  form: { padding: 16, gap: 4, paddingBottom: 40 },
  subLabel: { marginTop: 14, marginBottom: 6 },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  addOption: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
  toggle: { width: 40, height: 24, borderRadius: 12, justifyContent: 'center' },
  toggleKnob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff' },
  error: { marginTop: 8 },
  formActions: { gap: 8, marginTop: 20 },
});
