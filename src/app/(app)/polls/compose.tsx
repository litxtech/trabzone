import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText, Button, Card, IconButton, Screen, TextField } from '@/components/ui';
import { POLL_CLOSE_OPTIONS, POLL_VISIBILITY_OPTIONS } from '@/features/polls/constants';
import { usePoll, usePollCreate, usePollUpdate } from '@/features/polls/hooks/use-polls';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';

type Form = {
  question: string;
  options: string[];
  closeKey: string;
  allowChange: boolean;
  visibility: 'always' | 'after_vote' | 'after_close';
  asDraft: boolean;
};

const EMPTY_FORM: Form = {
  question: '',
  options: ['', ''],
  closeKey: '24h',
  allowChange: false,
  visibility: 'after_vote',
  asDraft: false,
};

/** Kullanıcı anket oluşturma / düzenleme ekranı (`?id=` verilirse düzenleme). */
export default function PollComposeScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const editId = typeof params.id === 'string' ? params.id : '';
  const existing = usePoll(editId || undefined);
  const editing = existing.data ?? null;

  const create = usePollCreate();
  const update = usePollUpdate();
  const busy = create.isPending || update.isPending;

  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [prefilled, setPrefilled] = useState(false);

  const optionsLocked = Boolean(editing && editing.total_votes > 0);

  // Düzenleme modunda anket geldiğinde formu bir kez doldur (render sırasında
  // state ayarlamak bu senaryo için önerilen desendir).
  if (editing && !prefilled) {
    setForm({
      question: editing.question,
      options: editing.options.map((o) => o.label),
      closeKey: 'none',
      allowChange: editing.allow_change,
      visibility: editing.results_visibility,
      asDraft: false,
    });
    setPrefilled(true);
  }

  const previewOptions = useMemo(
    () => form.options.map((o) => o.trim()).filter(Boolean).slice(0, 6),
    [form.options],
  );

  const submit = () => {
    const question = form.question.trim();
    const options = form.options.map((o) => o.trim()).filter(Boolean);
    if (question.length < 3) {
      setError('Soru en az 3 karakter olmalı.');
      return;
    }
    if (!optionsLocked && options.length < 2) {
      setError('En az 2 seçenek gir.');
      return;
    }
    if (!optionsLocked && options.length > 6) {
      setError('En fazla 6 seçenek olabilir.');
      return;
    }
    setError(null);
    const close = POLL_CLOSE_OPTIONS.find((o) => o.key === form.closeKey);
    const closesAt = close?.hours ? new Date(Date.now() + close.hours * 3_600_000).toISOString() : null;

    if (editing) {
      update.mutate(
        {
          pollId: editing.id,
          input: {
            question,
            ...(optionsLocked ? {} : { options }),
            closesAt,
            allowChange: form.allowChange,
            resultsVisibility: form.visibility,
          },
        },
        {
          onSuccess: () => router.back(),
          onError: (failure) => setError(friendlyError(failure.message)),
        },
      );
      return;
    }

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
        onSuccess: () => router.replace('/polls' as never),
        onError: (failure) => setError(friendlyError(failure.message)),
      },
    );
  };

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false}>
      <View style={styles.header}>
        <IconButton name="chevron-back" accessibilityLabel="Geri" variant="surface" size={20} onPress={() => router.back()} />
        <AppText variant="h3">{editing ? 'Anketi düzenle' : 'Yeni anket'}</AppText>
        <View style={styles.headerSpacer} />
      </View>

      {editId && existing.isLoading ? (
        <AppText variant="body" color="textSecondary" align="center" style={styles.loading}>
          Yükleniyor…
        </AppText>
      ) : (
        <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
          <Card padding={14} style={styles.preview}>
            <View style={styles.previewHead}>
              <View style={[styles.previewIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="stats-chart-outline" size={15} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="overline" color="textTertiary">ÖNİZLEME</AppText>
            </View>
            <AppText variant="bodyStrong" style={styles.previewQuestion}>
              {form.question.trim() || 'Anket sorun burada görünecek'}
            </AppText>
            <View style={{ gap: 6 }}>
              {(previewOptions.length ? previewOptions : ['Seçenek 1', 'Seçenek 2']).map((opt, i) => (
                <View
                  key={i}
                  style={[styles.previewOption, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}
                >
                  <View style={[styles.previewRadio, { borderColor: theme.colors.border }]} />
                  <AppText variant="label" color="textSecondary" numberOfLines={1}>
                    {opt}
                  </AppText>
                </View>
              ))}
            </View>
          </Card>

          <TextField
            label="Soru"
            placeholder="Örn. Maç günü buluşma yeri neresı olsun?"
            value={form.question}
            onChangeText={(v) => setForm({ ...form, question: v })}
            maxLength={300}
          />

          <AppText variant="overline" color="textTertiary" style={styles.subLabel}>
            SEÇENEKLER ({form.options.filter((o) => o.trim()).length}/6)
          </AppText>
          {optionsLocked ? (
            <AppText variant="caption" color="textSecondary" style={styles.lockNote}>
              Bu ankete oy verildiği için seçenekler artık değiştirilemez.
            </AppText>
          ) : null}
          {form.options.map((opt, index) => (
            <View key={index} style={styles.optionRow}>
              <View style={{ flex: 1 }}>
                <TextField
                  placeholder={`Seçenek ${index + 1}`}
                  value={opt}
                  editable={!optionsLocked}
                  onChangeText={(v) => {
                    const next = [...form.options];
                    next[index] = v;
                    setForm({ ...form, options: next });
                  }}
                  maxLength={120}
                />
              </View>
              {!optionsLocked && form.options.length > 2 ? (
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
          {!optionsLocked && form.options.length < 6 ? (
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
            {POLL_CLOSE_OPTIONS.map((opt) => (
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
            {POLL_VISIBILITY_OPTIONS.map((opt) => (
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
            <Toggle
              value={form.allowChange}
              onChange={(v) => setForm({ ...form, allowChange: v })}
            />
          </View>
          {!editing ? (
            <View style={styles.toggleRow}>
              <AppText variant="label">Taslak olarak kaydet</AppText>
              <Toggle
                value={form.asDraft}
                onChange={(v) => setForm({ ...form, asDraft: v })}
              />
            </View>
          ) : null}

          {error ? (
            <AppText variant="caption" color="danger" style={styles.error}>{error}</AppText>
          ) : null}

          <View style={styles.formActions}>
            <Button
              label={editing ? 'Kaydet' : form.asDraft ? 'Taslak kaydet' : 'Yayınla'}
              onPress={submit}
              loading={busy}
            />
            <Button label="Vazgeç" variant="ghost" onPress={() => router.back()} />
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={[styles.toggle, { backgroundColor: value ? theme.colors.primary : theme.colors.border }]}
    >
      <View style={[styles.toggleKnob, { transform: [{ translateX: value ? 18 : 2 }] }]} />
    </Pressable>
  );
}

function friendlyError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('poll_limit_reached')) return 'En fazla 5 açık anketin olabilir. Önce birini kapat ya da sil.';
  if (m.includes('poll_rate_limited')) return 'Günlük anket oluşturma sınırına ulaştın. Yarın tekrar dene.';
  if (m.includes('options_locked')) return 'Oy verilen anketin seçenekleri değiştirilemez.';
  if (m.includes('poll_not_editable')) return 'Kapanmış veya iptal edilmiş anket düzenlenemez.';
  if (m.includes('too_many_options')) return 'En fazla 6 seçenek olabilir.';
  if (m.includes('invalid_')) return 'Girdi bilgilerini kontrol et.';
  if (m.includes('forbidden')) return 'Bu anket üzerinde yetkin yok.';
  return message || 'İşlem başarısız.';
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 8 },
  headerSpacer: { width: 40 },
  loading: { paddingVertical: 40 },
  form: { padding: 16, gap: 4, paddingBottom: 40 },
  preview: { gap: 8, marginBottom: 12 },
  previewHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  previewIcon: { width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  previewQuestion: { lineHeight: 21 },
  previewOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  previewRadio: { width: 12, height: 12, borderRadius: 6, borderWidth: 1.5 },
  subLabel: { marginTop: 14, marginBottom: 6 },
  lockNote: { marginBottom: 6 },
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
