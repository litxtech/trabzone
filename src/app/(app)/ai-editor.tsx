import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { AppText, Button, Card, Screen, ScreenHeader, TextField } from '@/components/ui';
import {
  useAiEditorAccess,
  useAiEditorArticleAction,
  useAiEditorArticles,
  useAiEditorJobs,
  useAiEditorSettings,
  useAiEditorSources,
  useAiEditorStatus,
  useRetryAiEditorJob,
  useStartAiEditorResearch,
} from '@/features/ai-editor/hooks';
import type {
  AiEditorArticleListItem,
  AiEditorJob,
  AiEditorSection,
} from '@/features/ai-editor/types';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { toMessage } from '@/utils/error-message';

const SECTIONS: { key: AiEditorSection; label: string; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'drafts', label: 'Hazırlananlar', icon: 'document-text-outline' },
  { key: 'liked', label: 'Beğenilenler', icon: 'heart-outline' },
  { key: 'edited', label: 'Düzenlenenler', icon: 'create-outline' },
  { key: 'ready', label: 'Yayına Hazır', icon: 'checkmark-done-outline' },
  { key: 'rejected', label: 'Reddedilenler', icon: 'close-circle-outline' },
  { key: 'published', label: 'Yayımlananlar', icon: 'paper-plane-outline' },
  { key: 'archived', label: 'Arşiv', icon: 'archive-outline' },
];

const STATUS_LABEL: Record<string, string> = {
  draft: 'Taslak',
  edited: 'Düzenlendi',
  liked: 'Beğenildi',
  publish_ready: 'Yayına hazır',
  rejected: 'Reddedildi',
  published: 'Yayımlandı',
  archived: 'Arşiv',
};

function quickInstructionText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return String(record.text ?? record.label ?? record.instruction ?? '');
  }
  return '';
}

function verificationSummary(article: AiEditorArticleListItem): {
  label: string;
  ok: boolean;
  warn: boolean;
} {
  const v = article.verification ?? {};
  const checks = v.checks ?? {};
  const unsupported = (v.unsupported_claims ?? []).length;
  const conflicts = (v.conflicts ?? []).length;
  if (conflicts > 0) return { label: `${conflicts} çelişki`, ok: false, warn: true };
  if (unsupported > 0) return { label: `${unsupported} doğrulanamayan`, ok: false, warn: true };
  const allOk =
    checks.names_ok !== false &&
    checks.facts_ok !== false &&
    checks.clickbait_ok !== false;
  return { label: allOk ? 'Doğrulandı' : 'Kısmi doğrulama', ok: allOk, warn: !allOk };
}

function JobCard({ job }: { job: AiEditorJob }) {
  const { theme } = useTheme();
  const router = useRouter();
  const retry = useRetryAiEditorJob();
  const stats = job.stats ?? {};
  const active = job.status === 'queued' || job.status === 'running';
  const articleIds = (job.articles ?? []).map((a) => a.id);

  return (
    <Card style={styles.jobCard}>
      <View style={styles.jobHead}>
        <View style={styles.jobTitleWrap}>
          <AppText variant="bodyStrong" numberOfLines={2}>
            {job.kind === 'category'
              ? `Kategori araştırması: ${job.category_slug ?? ''}`
              : job.kind === 'article_refresh'
                ? 'Haber yenileme araştırması'
                : job.query || 'Serbest araştırma'}
          </AppText>
          <AppText variant="caption" color="textTertiary">
            {formatRelativeTr(job.created_at)}
            {job.instruction ? ` · ${job.instruction.slice(0, 60)}` : ''}
          </AppText>
        </View>
        <View
          style={[
            styles.statusPill,
            {
              backgroundColor:
                job.status === 'completed'
                  ? theme.colors.successSoft
                  : job.status === 'failed'
                    ? theme.colors.dangerSoft
                    : theme.colors.primarySoft,
            },
          ]}
        >
          {active ? <ActivityIndicator size={10} color={theme.colors.primaryDeep} /> : null}
          <AppText
            variant="caption"
            color={
              job.status === 'completed'
                ? 'success'
                : job.status === 'failed'
                  ? 'danger'
                  : 'primaryDeep'
            }
          >
            {job.status === 'queued'
              ? 'Kuyrukta'
              : job.status === 'running'
                ? 'Araştırılıyor'
                : job.status === 'completed'
                  ? 'Tamamlandı'
                  : job.status === 'failed'
                    ? 'Başarısız'
                    : 'İptal'}
          </AppText>
        </View>
      </View>

      {(stats.searches || stats.results || stats.articles_created) ? (
        <AppText variant="caption" color="textSecondary" style={styles.jobStats}>
          {stats.searches ?? 0} arama · {stats.results ?? 0} sonuç ·{' '}
          {stats.articles_created ?? 0} haber · {stats.sources_used ?? 0} kaynak
          {stats.duplicates ? ` · ${stats.duplicates} tekrar` : ''}
          {stats.cost_usd ? ` · $${Number(stats.cost_usd).toFixed(4)}` : ''}
        </AppText>
      ) : null}

      {job.error ? (
        <AppText variant="caption" color="danger" style={styles.jobError} numberOfLines={2}>
          {job.error}
        </AppText>
      ) : null}

      <View style={styles.jobActions}>
        {articleIds.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              haptics.tap();
              router.push(`/ai-editor-article?id=${articleIds[0]}` as never);
            }}
            style={({ pressed }) => [
              styles.jobAction,
              { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons name="document-text-outline" size={14} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="primaryDeep">
              {articleIds.length > 1 ? `${articleIds.length} haber` : 'Haberi aç'}
            </AppText>
          </Pressable>
        ) : null}
        {job.status === 'failed' ? (
          <Pressable
            accessibilityRole="button"
            disabled={retry.isPending}
            onPress={() => retry.mutate(job.id)}
            style={({ pressed }) => [
              styles.jobAction,
              { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
            ]}
          >
            {retry.isPending ? (
              <ActivityIndicator size={12} color={theme.colors.textSecondary} />
            ) : (
              <Ionicons name="refresh-outline" size={14} color={theme.colors.textSecondary} />
            )}
            <AppText variant="caption" color="textSecondary">
              Tekrar dene
            </AppText>
          </Pressable>
        ) : null}
      </View>
    </Card>
  );
}

function ArticleCard({ article }: { article: AiEditorArticleListItem }) {
  const { theme } = useTheme();
  const router = useRouter();
  const action = useAiEditorArticleAction();
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const verification = verificationSummary(article);
  const liked = article.status === 'liked';
  const ready = article.status === 'publish_ready';

  const run = async (name: string, fn: () => Promise<unknown>) => {
    if (busyAction) return;
    setBusyAction(name);
    try {
      await fn();
    } catch (error) {
      Alert.alert('İşlem yapılamadı', toMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const confirmDelete = () => {
    Alert.alert('Haberi sil', 'Bu taslak kalıcı olarak silinecek. Emin misin?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () =>
          void run('delete', () => action.mutateAsync({ articleId: article.id, action: 'delete' })),
      },
    ]);
  };

  return (
    <Card style={styles.articleCard}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptics.tap();
          router.push(`/ai-editor-article?id=${article.id}` as never);
        }}
      >
        <View style={styles.articleHead}>
          <AppText variant="bodyStrong" numberOfLines={3} style={styles.articleTitle}>
            {article.title}
          </AppText>
          <View
            style={[
              styles.statusPill,
              {
                backgroundColor:
                  article.status === 'rejected'
                    ? theme.colors.dangerSoft
                    : article.status === 'publish_ready' || article.status === 'published'
                      ? theme.colors.successSoft
                      : theme.colors.surfaceMuted,
              },
            ]}
          >
            <AppText
              variant="caption"
              color={
                article.status === 'rejected'
                  ? 'danger'
                  : article.status === 'publish_ready' || article.status === 'published'
                    ? 'success'
                    : 'textSecondary'
              }
            >
              {STATUS_LABEL[article.status] ?? article.status}
            </AppText>
          </View>
        </View>

        {article.spot ? (
          <AppText variant="body" color="textSecondary" numberOfLines={2} style={styles.articleSpot}>
            {article.spot}
          </AppText>
        ) : null}

        <View style={styles.articleMeta}>
          {article.category_name || article.category_slug ? (
            <View style={[styles.metaChip, { backgroundColor: theme.colors.primarySoft }]}>
              <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
                {article.category_name ?? article.category_slug}
              </AppText>
            </View>
          ) : null}
          {article.district ? (
            <View style={[styles.metaChip, { backgroundColor: theme.colors.surfaceMuted }]}>
              <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                {article.district}
              </AppText>
            </View>
          ) : null}
          <View style={[styles.metaChip, { backgroundColor: theme.colors.surfaceMuted }]}>
            <Ionicons
              name="link-outline"
              size={11}
              color={verification.warn ? theme.colors.warning : theme.colors.textTertiary}
            />
            <AppText
              variant="caption"
              color={verification.warn ? 'warning' : 'textTertiary'}
              numberOfLines={1}
            >
              {article.source_count ?? 0} kaynak · {verification.label}
            </AppText>
          </View>
          <AppText variant="caption" color="textTertiary">
            {formatRelativeTr(article.created_at)}
            {article.revision_count > 1 ? ` · v${article.current_version}` : ''}
          </AppText>
        </View>
      </Pressable>

      <View style={styles.articleActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={liked ? 'Beğeniyi kaldır' : 'Beğen'}
          disabled={busyAction !== null}
          onPress={() =>
            void run('like', () =>
              action.mutateAsync({
                articleId: article.id,
                action: liked ? 'unlike' : 'like',
              }),
            )
          }
          style={({ pressed }) => [
            styles.actionBtn,
            {
              backgroundColor: liked ? theme.colors.dangerSoft : theme.colors.surfaceMuted,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons
            name={liked ? 'heart' : 'heart-outline'}
            size={15}
            color={liked ? theme.colors.danger : theme.colors.textSecondary}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Haberi incele ve düzenle"
          onPress={() => {
            haptics.tap();
            router.push(`/ai-editor-article?id=${article.id}` as never);
          }}
          style={({ pressed }) => [
            styles.actionBtn,
            styles.actionBtnGrow,
            { backgroundColor: theme.colors.primarySoft, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="create-outline" size={15} color={theme.colors.primaryDeep} />
          <AppText variant="caption" color="primaryDeep">
            Düzenle
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={ready ? 'Yayına hazırdan çıkar' : 'Yayına hazırla'}
          disabled={busyAction !== null}
          onPress={() =>
            void run('ready', () =>
              action.mutateAsync({
                articleId: article.id,
                action: ready ? 'unready' : 'ready',
              }),
            )
          }
          style={({ pressed }) => [
            styles.actionBtn,
            {
              backgroundColor: ready ? theme.colors.successSoft : theme.colors.surfaceMuted,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons
            name={ready ? 'checkmark-done' : 'checkmark-done-outline'}
            size={15}
            color={ready ? theme.colors.success : theme.colors.textSecondary}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reddet"
          disabled={busyAction !== null}
          onPress={() =>
            void run('reject', () =>
              action.mutateAsync({ articleId: article.id, action: 'reject' }),
            )
          }
          style={({ pressed }) => [
            styles.actionBtn,
            { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="close" size={15} color={theme.colors.textSecondary} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sil"
          disabled={busyAction !== null}
          onPress={confirmDelete}
          style={({ pressed }) => [
            styles.actionBtn,
            { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Ionicons name="trash-outline" size={15} color={theme.colors.danger} />
        </Pressable>
      </View>
    </Card>
  );
}

function ResearchPanel() {
  const { theme } = useTheme();
  const settings = useAiEditorSettings();
  const sources = useAiEditorSources();
  const status = useAiEditorStatus();
  const start = useStartAiEditorResearch();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<'category' | 'custom'>('category');
  const [category, setCategory] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [instruction, setInstruction] = useState('');

  const categories = useMemo(() => {
    const all = settings.data?.categories ?? [];
    const allowed = settings.data?.research_categories ?? [];
    if (!allowed.length) return all;
    const allowedSet = new Set(allowed);
    return all.filter((c) => allowedSet.has(c.slug));
  }, [settings.data]);

  const quickInstructions = useMemo(
    () =>
      (settings.data?.quick_instructions ?? [])
        .map(quickInstructionText)
        .filter((text) => text.length > 0)
        .slice(0, 8),
    [settings.data],
  );

  const activeSources = sources.data?.total_active ?? 0;

  const submit = () => {
    if (kind === 'category') {
      if (!category) return;
      start.mutate({ kind: 'category', category_slug: category, instruction: instruction || null });
    } else {
      if (query.trim().length < 3) return;
      start.mutate({ kind: 'custom', query: query.trim(), instruction: instruction || null });
    }
    setQuery('');
    setInstruction('');
    setOpen(false);
  };

  const balanceLow = status.data?.deepseek_available === false;
  const canSubmit =
    !balanceLow &&
    !start.isPending &&
    (kind === 'category' ? Boolean(category) : query.trim().length >= 3);

  return (
    <View style={styles.researchWrap}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptics.tap();
          setOpen((v) => !v);
        }}
        style={({ pressed }) => [
          styles.researchToggle,
          { backgroundColor: theme.colors.primary, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <Ionicons name="sparkles" size={16} color={theme.colors.onPrimary} />
        <AppText variant="label" color="onPrimary">
          Yeni haber araştırması
        </AppText>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={theme.colors.onPrimary}
        />
      </Pressable>

      {open ? (
        <Card style={styles.researchCard}>
          <View style={styles.kindRow}>
            {(
              [
                { key: 'category', label: 'Kategori', icon: 'grid-outline' },
                { key: 'custom', label: 'Serbest araştırma', icon: 'create-outline' },
              ] as const
            ).map((option) => {
              const active = kind === option.key;
              return (
                <Pressable
                  key={option.key}
                  accessibilityRole="button"
                  onPress={() => {
                    haptics.selection();
                    setKind(option.key);
                  }}
                  style={({ pressed }) => [
                    styles.kindChip,
                    {
                      backgroundColor: active ? theme.colors.primarySoft : theme.colors.surfaceMuted,
                      borderColor: active ? theme.colors.primary : 'transparent',
                      opacity: pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  <Ionicons
                    name={option.icon}
                    size={14}
                    color={active ? theme.colors.primaryDeep : theme.colors.textSecondary}
                  />
                  <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
                    {option.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          {kind === 'category' ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {categories.map((c) => {
                const active = category === c.slug;
                return (
                  <Pressable
                    key={c.slug}
                    accessibilityRole="button"
                    onPress={() => {
                      haptics.selection();
                      setCategory(active ? null : c.slug);
                    }}
                    style={({ pressed }) => [
                      styles.categoryChip,
                      {
                        backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}
                  >
                    <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
                      {c.name}
                    </AppText>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : (
            <TextField
              value={query}
              onChangeText={setQuery}
              placeholder="Örn: Trabzon'da bugün yaşanan önemli gelişmeleri araştır"
              multiline
              maxLength={400}
            />
          )}

          <TextField
            value={instruction}
            onChangeText={setInstruction}
            placeholder="Ek talimat (isteğe bağlı): daha ayrıntılı, tarafsız dil…"
            maxLength={600}
          />

          {quickInstructions.length > 0 ? (
            <View style={styles.quickWrap}>
              <AppText variant="caption" color="textTertiary">
                Hızlı talimatlar
              </AppText>
              <View style={styles.quickRow}>
                {quickInstructions.map((text) => (
                  <Pressable
                    key={text}
                    accessibilityRole="button"
                    onPress={() => {
                      haptics.selection();
                      setInstruction(text);
                    }}
                    style={({ pressed }) => [
                      styles.quickChip,
                      { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
                    ]}
                  >
                    <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                      {text}
                    </AppText>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          <AppText variant="caption" color="textTertiary">
            {activeSources} izinli kaynak taranır · DeepSeek araştırır, doğrular ve taslak hazırlar.
            Hiçbir haber otomatik yayımlanmaz.
          </AppText>
          {balanceLow ? (
            <AppText variant="caption" color="warning">
              DeepSeek bakiyesi yetersiz görünüyor; araştırma başlatılamaz. Yöneticiyle iletişime geç.
            </AppText>
          ) : null}

          {start.isError ? (
            <AppText variant="caption" color="danger">
              {toMessage(start.error)}
            </AppText>
          ) : null}

          <Button
            label={start.isPending ? 'Başlatılıyor…' : 'Araştırmayı başlat'}
            onPress={submit}
            disabled={!canSubmit}
            loading={start.isPending}
            size="md"
          />
        </Card>
      ) : null}
    </View>
  );
}

export default function AiEditorScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const access = useAiEditorAccess();
  const status = useAiEditorStatus();
  const settings = useAiEditorSettings();
  const jobs = useAiEditorJobs(15);
  const [section, setSection] = useState<AiEditorSection>('drafts');
  const articles = useAiEditorArticles(section, 60);

  const allowed = access.data?.allowed === true;
  const activeJobs = (jobs.data?.items ?? []).filter(
    (job) => job.status === 'queued' || job.status === 'running',
  );
  const recentJobs = (jobs.data?.items ?? []).filter(
    (job) => job.status !== 'queued' && job.status !== 'running',
  );
  const deepseekOk = status.data?.deepseek_configured === true;

  if (access.isLoading) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="AI Haber Editörü" onBack={() => router.back()} />
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primaryDeep} />
        </View>
      </Screen>
    );
  }

  if (!allowed) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="AI Haber Editörü" onBack={() => router.back()} />
        <View style={styles.center}>
          <Ionicons name="lock-closed-outline" size={34} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textSecondary" align="center" style={styles.lockText}>
            Bu alan yalnızca yetkili editör hesaplarına açıktır.
          </AppText>
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll keyboardAware={false} edges={['top', 'left', 'right']}>
      <ScreenHeader
        title="AI Haber Editörü"
        subtitle="DeepSeek destekli araştırma ve doğrulama"
        onBack={() => router.back()}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Editör ayarları"
            onPress={() => {
              haptics.tap();
              if (access.data?.can_manage) {
                router.push('/admin/ai-editor' as never);
              } else {
                Alert.alert(
                  'Editör durumu',
                  `DeepSeek: ${deepseekOk ? 'Bağlı' : 'Anahtar tanımlı değil'}\n` +
                    `Özellik: ${settings.data?.enabled === false ? 'Kapalı' : 'Açık'}\n` +
                    `Yazım tarzı: ${settings.data?.writing_style || 'Varsayılan'}`,
                );
              }
            }}
            hitSlop={8}
            style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="settings-outline" size={20} color={theme.colors.textSecondary} />
          </Pressable>
        }
      />

      <View style={styles.statusRow}>
        <View
          style={[
            styles.statusDot,
            {
              backgroundColor:
                deepseekOk && status.data?.deepseek_available !== false
                  ? theme.colors.success
                  : theme.colors.warning,
            },
          ]}
        />
        <AppText variant="caption" color="textSecondary">
          {!deepseekOk
            ? 'DeepSeek anahtarı tanımlı değil'
            : status.data?.deepseek_available === false
              ? 'DeepSeek bakiyesi yetersiz — araştırma başlatılamaz'
              : 'DeepSeek bağlı'}
          {settings.data?.default_instruction ? ' · editoryal kural tanımlı' : ''}
        </AppText>
      </View>

      <ResearchPanel />

      {activeJobs.length > 0 ? (
        <View style={styles.jobsSection}>
          <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
            Aktif araştırmalar
          </AppText>
          {activeJobs.map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </View>
      ) : null}

      {recentJobs.length > 0 ? (
        <View style={styles.jobsSection}>
          <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
            Son araştırmalar
          </AppText>
          {recentJobs.slice(0, 5).map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </View>
      ) : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.sectionRow}
        style={styles.sectionScroll}
      >
        {SECTIONS.map((item) => {
          const active = section === item.key;
          return (
            <Pressable
              key={item.key}
              accessibilityRole="button"
              onPress={() => {
                haptics.selection();
                setSection(item.key);
              }}
              style={({ pressed }) => [
                styles.sectionChip,
                {
                  backgroundColor: active ? theme.colors.primary : theme.colors.surfaceMuted,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <Ionicons
                name={item.icon}
                size={13}
                color={active ? theme.colors.onPrimary : theme.colors.textSecondary}
              />
              <AppText variant="caption" color={active ? 'onPrimary' : 'textSecondary'}>
                {item.label}
              </AppText>
            </Pressable>
          );
        })}
      </ScrollView>

      {articles.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.colors.primaryDeep} />
        </View>
      ) : (articles.data?.items ?? []).length === 0 ? (
        <View style={styles.center}>
          <Ionicons name="newspaper-outline" size={30} color={theme.colors.textTertiary} />
          <AppText variant="body" color="textSecondary" align="center" style={styles.lockText}>
            Bu bölümde haber yok. Yukarıdan yeni bir araştırma başlatabilirsin.
          </AppText>
        </View>
      ) : (
        <View style={styles.list}>
          {(articles.data?.items ?? []).map((article) => (
            <ArticleCard key={article.id} article={article} />
          ))}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 10 },
  lockText: { paddingHorizontal: 32 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 10 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  researchWrap: { paddingHorizontal: 16, gap: 10 },
  researchToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 12,
  },
  researchCard: { gap: 10, padding: 14 },
  kindRow: { flexDirection: 'row', gap: 8 },
  kindChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipRow: { gap: 8, paddingVertical: 2 },
  categoryChip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  quickWrap: { gap: 6 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  quickChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, maxWidth: 260 },
  jobsSection: { paddingHorizontal: 16, gap: 8, marginTop: 8 },
  sectionTitle: { marginBottom: 2 },
  jobCard: { padding: 12, gap: 6 },
  jobHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  jobTitleWrap: { flex: 1, gap: 2 },
  jobStats: {},
  jobError: {},
  jobActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  jobAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  sectionScroll: { flexGrow: 0, marginTop: 12 },
  sectionRow: { gap: 8, paddingHorizontal: 16 },
  sectionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  list: { paddingHorizontal: 16, gap: 10, paddingTop: 12, paddingBottom: 32 },
  articleCard: { padding: 12, gap: 8 },
  articleHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  articleTitle: { flex: 1 },
  articleSpot: {},
  articleMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    maxWidth: 200,
  },
  articleActions: { flexDirection: 'row', gap: 6, marginTop: 2 },
  actionBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionBtnGrow: { width: 'auto', flexDirection: 'row', gap: 5, paddingHorizontal: 10 },
});
