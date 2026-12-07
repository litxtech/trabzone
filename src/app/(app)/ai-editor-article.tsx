import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { AppText, Button, Card, Screen, ScreenHeader, TextField } from '@/components/ui';
import { composeNewsPostBody, POST_BODY_LIMIT } from '@/features/ai-editor/compose-post-body';
import { setComposerPrefill } from '@/features/ai-editor/compose-handoff';
import {
  useAiEditorArticle,
  useAiEditorArticleAction,
  useAiEditorEdit,
  useAiEditorRevisions,
  useRestoreAiEditorRevision,
  useSaveAiEditorArticle,
  useShareMarkAiEditorArticle,
  useStartAiEditorResearch,
} from '@/features/ai-editor/hooks';
import type { AiEditorArticle, AiEditorArticleSource } from '@/features/ai-editor/types';
import { openUrl } from '@/features/in-app-browser';
import { useTheme } from '@/theme/ThemeProvider';
import { useRouter } from '@/utils/router';
import { formatDateTimeTr, formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { toMessage } from '@/utils/error-message';

const BODY_PREVIEW_LIMIT = 12000;

function sourceRoleLabel(role: string): string {
  if (role === 'official') return 'Resmî';
  if (role === 'primary') return 'Ana kaynak';
  return 'Destek';
}

function VerificationPanel({ article }: { article: AiEditorArticle }) {
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const v = article.verification ?? {};
  const checks = v.checks ?? {};
  const unsupported = v.unsupported_claims ?? [];
  const conflicts = v.conflicts ?? [];
  const checkRows: { key: string; label: string; ok?: boolean }[] = [
    { key: 'names', label: 'İsim ve kurumlar', ok: checks.names_ok },
    { key: 'facts', label: 'Olgular kaynakla uyumlu', ok: checks.facts_ok },
    { key: 'freshness', label: 'Tarih güncel', ok: checks.freshness_ok },
    { key: 'clickbait', label: 'Tıklama tuzağı yok', ok: checks.clickbait_ok },
  ];

  return (
    <Card style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptics.tap();
          setOpen((v2) => !v2);
        }}
        style={styles.panelHead}
      >
        <Ionicons
          name={
            conflicts.length > 0 || unsupported.length > 0
              ? 'warning-outline'
              : 'shield-checkmark-outline'
          }
          size={17}
          color={
            conflicts.length > 0 || unsupported.length > 0
              ? theme.colors.warning
              : theme.colors.success
          }
        />
        <AppText variant="bodyStrong" style={styles.flex1}>
          Doğrulama durumu
        </AppText>
        <AppText variant="caption" color="textTertiary">
          {article.independent_sources} bağımsız kaynak
        </AppText>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.colors.textTertiary} />
      </Pressable>
      {open ? (
        <View style={styles.panelBody}>
          {checkRows.map((row) => (
            <View key={row.key} style={styles.checkRow}>
              <Ionicons
                name={row.ok === false ? 'close-circle' : 'checkmark-circle'}
                size={15}
                color={row.ok === false ? theme.colors.warning : theme.colors.success}
              />
              <AppText variant="caption" color="textSecondary" style={styles.flex1}>
                {row.label}
              </AppText>
            </View>
          ))}
          {conflicts.length > 0 ? (
            <View style={styles.issueBlock}>
              <AppText variant="label" color="warning">
                Çelişkili bilgiler
              </AppText>
              {conflicts.map((item, i) => (
                <AppText key={i} variant="caption" color="textSecondary">
                  • {item}
                </AppText>
              ))}
            </View>
          ) : null}
          {unsupported.length > 0 ? (
            <View style={styles.issueBlock}>
              <AppText variant="label" color="warning">
                Doğrulanamayan / tek kaynaklı
              </AppText>
              {unsupported.map((item, i) => (
                <AppText key={i} variant="caption" color="textSecondary">
                  • {item}
                </AppText>
              ))}
            </View>
          ) : null}
          {v.notes ? (
            <AppText variant="caption" color="textTertiary">
              {v.notes}
            </AppText>
          ) : null}
          {article.risk_level === 'C' ? (
            <View style={[styles.riskNote, { backgroundColor: theme.colors.dangerSoft }]}>
              <AppText variant="caption" color="danger">
                Yüksek riskli içerik: ölüm, suç, siyaset veya sağlık iddiası içeriyor.
                Paylaşmadan önce kaynakları dikkatle incele.
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function SourceRow({ source }: { source: AiEditorArticleSource }) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      onPress={() => {
        haptics.tap();
        void openUrl(source.url);
      }}
      style={({ pressed }) => [
        styles.sourceRow,
        { borderColor: theme.colors.divider, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={styles.sourceIcon}>
        <Ionicons name="link-outline" size={14} color={theme.colors.primaryDeep} />
      </View>
      <View style={styles.flex1}>
        <AppText variant="body" color="primaryDeep" numberOfLines={2}>
          {source.title?.trim() || source.domain}
        </AppText>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {source.domain} · {sourceRoleLabel(source.role)}
          {source.published_at ? ` · ${formatRelativeTr(source.published_at)}` : ''}
          {source.fetched_ok ? '' : ' · içerik getirilemedi'}
        </AppText>
        {source.excerpt ? (
          <AppText variant="caption" color="textSecondary" numberOfLines={2} style={styles.sourceExcerpt}>
            {source.excerpt}
          </AppText>
        ) : null}
      </View>
      <Ionicons name="open-outline" size={14} color={theme.colors.textTertiary} />
    </Pressable>
  );
}

function RevisionList({ articleId }: { articleId: string }) {
  const { theme } = useTheme();
  const revisions = useAiEditorRevisions(articleId);
  const restore = useRestoreAiEditorRevision();
  const [open, setOpen] = useState(false);

  const items = revisions.data?.items ?? [];
  if (items.length <= 1) return null;

  return (
    <Card style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          haptics.tap();
          setOpen((v) => !v);
        }}
        style={styles.panelHead}
      >
        <Ionicons name="time-outline" size={17} color={theme.colors.textSecondary} />
        <AppText variant="bodyStrong" style={styles.flex1}>
          Sürümler ({items.length})
        </AppText>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.colors.textTertiary} />
      </Pressable>
      {open ? (
        <View style={styles.panelBody}>
          {items.map((rev) => (
            <View key={rev.id} style={styles.revisionRow}>
              <View style={styles.flex1}>
                <AppText variant="caption" color="text">
                  v{rev.version}
                  {rev.instruction ? ` — ${rev.instruction}` : ''}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {formatRelativeTr(rev.created_at)} ·{' '}
                  {rev.source === 'ai' ? 'AI' : rev.source === 'manual' ? 'Elle' : rev.source}
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={restore.isPending}
                onPress={() => {
                  Alert.alert(
                    `v${rev.version} sürümüne dönülsün mü?`,
                    'Mevcut içerik yeni bir sürüm olarak saklanır; hiçbir veri kaybolmaz.',
                    [
                      { text: 'Vazgeç', style: 'cancel' },
                      {
                        text: 'Geri dön',
                        onPress: () =>
                          restore.mutate(
                            { articleId: articleId, revisionId: rev.id },
                            {
                              onError: (e) => Alert.alert('Dönülemedi', toMessage(e)),
                            },
                          ),
                      },
                    ],
                  );
                }}
                style={({ pressed }) => [
                  styles.revisionBtn,
                  { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <AppText variant="caption" color="primaryDeep">
                  Geri dön
                </AppText>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

export default function AiEditorArticleScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const articleId = typeof params.id === 'string' ? params.id : null;

  const article = useAiEditorArticle(articleId);
  const save = useSaveAiEditorArticle();
  const action = useAiEditorArticleAction();
  const aiEdit = useAiEditorEdit();
  const shareMark = useShareMarkAiEditorArticle();
  const startResearch = useStartAiEditorResearch();

  const [title, setTitle] = useState('');
  const [spot, setSpot] = useState('');
  const [lead, setLead] = useState('');
  const [body, setBody] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [instruction, setInstruction] = useState('');
  const [editing, setEditing] = useState(false);
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  /** Formun hangi makale sürümüyle doldurulduğu; sürüm değişince yeniden dolar. */
  const [formKey, setFormKey] = useState<string | null>(null);

  const data = article.data;

  // Makale yüklenince/lint'te sürüm artınca formu doldur (render sırasında
  // ayar: effect'e gerek yok, React'in önerdiği "props değişince state ayarla"
  // kalıbı). Kullanıcının kaydedilmemiş metni sürüm aynı kaldıkça korunur.
  const nextFormKey = data ? `${data.id}:${data.current_version}` : null;
  if (data && nextFormKey !== formKey) {
    setFormKey(nextFormKey);
    setTitle(data.title ?? '');
    setSpot(data.spot ?? '');
    setLead(data.lead ?? '');
    setBody(data.body ?? '');
    setSubtitle(data.subtitle ?? '');
    setEditing(false);
  }

  const dirty = useMemo(() => {
    if (!data) return false;
    return (
      title !== (data.title ?? '') ||
      spot !== (data.spot ?? '') ||
      lead !== (data.lead ?? '') ||
      body !== (data.body ?? '') ||
      subtitle !== (data.subtitle ?? '')
    );
  }, [data, title, spot, lead, body, subtitle]);

  const canEdit = data?.can_edit !== false && ['draft', 'edited', 'liked', 'publish_ready', 'rejected'].includes(data?.status ?? '');
  const editable = editing && canEdit;

  const runAction = async (name: string, fn: () => Promise<unknown>) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await fn();
    } catch (error) {
      Alert.alert('İşlem yapılamadı', toMessage(error));
    } finally {
      setActionBusy(false);
    }
  };

  const runAi = async (mode: 'rewrite' | 'expand' | 'custom', text?: string) => {
    if (!articleId || aiBusy) return;
    setAiBusy(mode);
    try {
      const result = await aiEdit.mutateAsync({
        article_id: articleId,
        mode,
        instruction: text,
      });
      if (result?.article) {
        const fresh = result.article;
        setTitle(fresh.title ?? '');
        setSpot(fresh.spot ?? '');
        setLead(fresh.lead ?? '');
        setBody(fresh.body ?? '');
        setSubtitle(fresh.subtitle ?? '');
        setEditing(false);
      }
    } catch (error) {
      Alert.alert('AI düzenlemesi yapılamadı', toMessage(error));
    } finally {
      setAiBusy(null);
    }
  };

  const handleShare = () => {
    if (!data) return;
    const { body: postBody, truncated } = composeNewsPostBody(data, {
      title,
      spot,
      lead: lead || null,
      body,
      subtitle: subtitle || null,
    });
    if (truncated) {
      Alert.alert(
        'Metin kısaltıldı',
        `Gönderi metni en fazla ${POST_BODY_LIMIT} karakter olabilir; haberin son kısmı gönderiye sığmadı. Paylaşmadan önce metni gözden geçirebilirsin.`,
        [
          { text: 'Vazgeç', style: 'cancel' },
          { text: 'Yine de aç', onPress: () => void doShare(postBody) },
        ],
      );
      return;
    }
    void doShare(postBody);
  };

  const doShare = async (postBody: string) => {
    if (!articleId || !data) return;
    setComposerPrefill(postBody, articleId);
    try {
      await shareMark.mutateAsync(articleId);
    } catch {
      // Paylaşım işareti kritik değil; akış devam eder.
    }
    router.push('/compose/post' as never);
  };

  const confirmDelete = () => {
    Alert.alert('Haberi sil', 'Bu taslak kalıcı olarak silinecek. Emin misin?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () =>
          void runAction('delete', () =>
            action.mutateAsync({ articleId: articleId!, action: 'delete' }).then(() => router.back()),
          ),
      },
    ]);
  };

  if (article.isLoading || !data) {
    return (
      <Screen edges={['top', 'left', 'right']}>
        <ScreenHeader title="Haber taslağı" onBack={() => router.back()} />
        <View style={styles.center}>
          {article.isError ? (
            <AppText variant="body" color="textSecondary" align="center">
              Haber yüklenemedi.
            </AppText>
          ) : (
            <ActivityIndicator color={theme.colors.primaryDeep} />
          )}
        </View>
      </Screen>
    );
  }

  const sources = data.sources ?? [];
  const statusLabel =
    data.status === 'draft'
      ? 'Taslak'
      : data.status === 'edited'
        ? 'Düzenlendi'
        : data.status === 'liked'
          ? 'Beğenildi'
          : data.status === 'publish_ready'
            ? 'Yayına hazır'
            : data.status === 'rejected'
              ? 'Reddedildi'
              : data.status === 'published'
                ? 'Yayımlandı'
                : 'Arşiv';

  return (
    <Screen scroll keyboardAware edges={['top', 'left', 'right']}>
      <ScreenHeader
        title={editable ? 'Haberi düzenle' : 'Haber taslağı'}
        subtitle={`${statusLabel} · v${data.current_version} · ${data.word_count} kelime`}
        onBack={() => router.back()}
        right={
          editable ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kaydet"
              disabled={!dirty || save.isPending}
              onPress={() =>
                void runAction('save', () =>
                  save.mutateAsync({
                    articleId: articleId!,
                    payload: {
                      title,
                      subtitle: subtitle || null,
                      spot,
                      lead: lead || null,
                      body,
                    },
                  }),
                ).then(() => setEditing(false))
              }
              style={({ pressed }) => [
                styles.saveBtn,
                {
                  backgroundColor: dirty ? theme.colors.primary : theme.colors.surfaceMuted,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              {save.isPending ? (
                <ActivityIndicator size="small" color={theme.colors.onPrimary} />
              ) : (
                <AppText variant="label" color={dirty ? 'onPrimary' : 'textTertiary'}>
                  Kaydet
                </AppText>
              )}
            </Pressable>
          ) : undefined
        }
      />

      <View style={styles.wrap}>
        {/* Başlık */}
        {editable ? (
          <TextField value={title} onChangeText={setTitle} placeholder="Haber başlığı" maxLength={300} />
        ) : (
          <AppText variant="h2" style={styles.title}>
            {data.title}
          </AppText>
        )}

        {editable ? (
          <TextField
            value={subtitle}
            onChangeText={setSubtitle}
            placeholder="Alt başlık (isteğe bağlı)"
            maxLength={300}
          />
        ) : data.subtitle ? (
          <AppText variant="body" color="textSecondary">
            {data.subtitle}
          </AppText>
        ) : null}

        <View style={styles.metaRow}>
          {data.category_name || data.category_slug ? (
            <View style={[styles.metaChip, { backgroundColor: theme.colors.primarySoft }]}>
              <AppText variant="caption" color="primaryDeep">
                {data.category_name ?? data.category_slug}
              </AppText>
            </View>
          ) : null}
          {data.district ? (
            <View style={[styles.metaChip, { backgroundColor: theme.colors.surfaceMuted }]}>
              <AppText variant="caption" color="textSecondary">
                {data.district}
              </AppText>
            </View>
          ) : null}
          {data.event_date ? (
            <View style={[styles.metaChip, { backgroundColor: theme.colors.surfaceMuted }]}>
              <AppText variant="caption" color="textSecondary">
                Olay: {formatDateTimeTr(data.event_date)}
              </AppText>
            </View>
          ) : null}
          <AppText variant="caption" color="textTertiary">
            {formatRelativeTr(data.created_at)}
          </AppText>
        </View>

        <VerificationPanel article={data} />

        {/* Spot */}
        <View style={styles.section}>
          <AppText variant="label" color="textSecondary">
            Spot
          </AppText>
          {editable ? (
            <TextField value={spot} onChangeText={setSpot} multiline maxLength={1200} />
          ) : (
            <AppText variant="body" color="text">
              {data.spot}
            </AppText>
          )}
        </View>

        {/* Giriş */}
        {data.lead || editable ? (
          <View style={styles.section}>
            <AppText variant="label" color="textSecondary">
              Giriş paragrafı
            </AppText>
            {editable ? (
              <TextField value={lead} onChangeText={setLead} multiline maxLength={2000} />
            ) : (
              <AppText variant="body" color="text">
                {data.lead}
              </AppText>
            )}
          </View>
        ) : null}

        {/* Gövde */}
        <View style={styles.section}>
          <View style={styles.sectionHeadRow}>
            <AppText variant="label" color="textSecondary" style={styles.flex1}>
              Haber metni
            </AppText>
            {canEdit ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptics.tap();
                  setEditing((v) => !v);
                }}
                style={({ pressed }) => [
                  styles.editToggle,
                  { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Ionicons
                  name={editing ? 'close-outline' : 'create-outline'}
                  size={14}
                  color={theme.colors.textSecondary}
                />
                <AppText variant="caption" color="textSecondary">
                  {editing ? 'Vazgeç' : 'Düzenle'}
                </AppText>
              </Pressable>
            ) : null}
          </View>
          {editable ? (
            <TextInput
              value={body}
              onChangeText={(v) => setBody(v.slice(0, BODY_PREVIEW_LIMIT))}
              multiline
              style={[
                styles.bodyInput,
                { color: theme.colors.text, backgroundColor: theme.colors.surfaceMuted },
              ]}
              placeholder="Haber metni"
              placeholderTextColor={theme.colors.textTertiary}
            />
          ) : (
            <AppText variant="body" style={styles.bodyText}>
              {data.body}
            </AppText>
          )}
        </View>

        {/* Kaynaklar */}
        <View style={styles.section}>
          <AppText variant="label" color="textSecondary">
            Kaynaklar ({sources.length})
          </AppText>
          <View style={styles.sourceList}>
            {sources.map((source, index) => (
              <SourceRow key={source.id ?? `${source.url}-${index}`} source={source} />
            ))}
            {sources.length === 0 ? (
              <AppText variant="caption" color="textTertiary">
                Kayıtlı kaynak yok.
              </AppText>
            ) : null}
          </View>
        </View>

        <RevisionList articleId={articleId!} />

        {/* AI araçları */}
        {canEdit ? (
          <Card style={styles.panel}>
            <AppText variant="bodyStrong" style={styles.panelTitle}>
              <Ionicons name="sparkles-outline" size={15} color={theme.colors.primaryDeep} />{' '}
              AI ile düzenle
            </AppText>
            <AppText variant="caption" color="textTertiary">
              Her AI düzenlemesi önceki sürümü korur; dilediğin zaman geri dönebilirsin.
            </AppText>
            <View style={styles.aiRow}>
              <Pressable
                accessibilityRole="button"
                disabled={aiBusy !== null}
                onPress={() => void runAi('rewrite')}
                style={({ pressed }) => [
                  styles.aiChip,
                  { backgroundColor: theme.colors.primarySoft, opacity: pressed || aiBusy ? 0.6 : 1 },
                ]}
              >
                {aiBusy === 'rewrite' ? (
                  <ActivityIndicator size={12} color={theme.colors.primaryDeep} />
                ) : (
                  <Ionicons name="refresh-outline" size={14} color={theme.colors.primaryDeep} />
                )}
                <AppText variant="caption" color="primaryDeep">
                  Yeniden yaz
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={aiBusy !== null}
                onPress={() => void runAi('expand')}
                style={({ pressed }) => [
                  styles.aiChip,
                  { backgroundColor: theme.colors.primarySoft, opacity: pressed || aiBusy ? 0.6 : 1 },
                ]}
              >
                {aiBusy === 'expand' ? (
                  <ActivityIndicator size={12} color={theme.colors.primaryDeep} />
                ) : (
                  <Ionicons name="expand-outline" size={14} color={theme.colors.primaryDeep} />
                )}
                <AppText variant="caption" color="primaryDeep">
                  Daha ayrıntılı
                </AppText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={aiBusy !== null || startResearch.isPending}
                onPress={() =>
                  void runAction('refresh', () =>
                    startResearch.mutateAsync({
                      kind: 'article_refresh',
                      article_id: articleId!,
                      instruction: instruction || null,
                    }),
                  )
                }
                style={({ pressed }) => [
                  styles.aiChip,
                  { backgroundColor: theme.colors.surfaceMuted, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                {startResearch.isPending ? (
                  <ActivityIndicator size={12} color={theme.colors.textSecondary} />
                ) : (
                  <Ionicons name="search-outline" size={14} color={theme.colors.textSecondary} />
                )}
                <AppText variant="caption" color="textSecondary">
                  Kaynakları yenile
                </AppText>
              </Pressable>
            </View>
            <TextField
              value={instruction}
              onChangeText={setInstruction}
              placeholder="AI'a talimat: daha tarafsız yaz, başlığı değiştir, kısalt…"
              maxLength={600}
            />
            <Button
              label={aiBusy === 'custom' ? 'Uygulanıyor…' : 'Talimatı uygula'}
              variant="secondary"
              size="sm"
              disabled={aiBusy !== null || instruction.trim().length < 3}
              loading={aiBusy === 'custom'}
              onPress={() => void runAi('custom', instruction.trim())}
            />
          </Card>
        ) : null}

        {/* Durum aksiyonları */}
        <View style={styles.actionsWrap}>
          {data.status !== 'liked' && ['draft', 'edited', 'rejected'].includes(data.status) ? (
            <Button
              label="Beğen"
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              leftIcon={<Ionicons name="heart-outline" size={15} color={theme.colors.textSecondary} />}
              onPress={() =>
                void runAction('like', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'like' }),
                )
              }
            />
          ) : null}
          {data.status === 'liked' ? (
            <Button
              label="Beğeniyi kaldır"
              variant="ghost"
              size="sm"
              disabled={actionBusy}
              onPress={() =>
                void runAction('unlike', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'unlike' }),
                )
              }
            />
          ) : null}
          {data.status === 'rejected' ? (
            <Button
              label="Geri al"
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              onPress={() =>
                void runAction('restore', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'restore' }),
                )
              }
            />
          ) : data.status !== 'published' && data.status !== 'archived' ? (
            <Button
              label="Reddet"
              variant="ghost"
              size="sm"
              disabled={actionBusy}
              leftIcon={<Ionicons name="close" size={15} color={theme.colors.danger} />}
              onPress={() =>
                void runAction('reject', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'reject' }),
                )
              }
            />
          ) : null}
          {data.status === 'publish_ready' ? (
            <Button
              label="Yayına hazırdan çıkar"
              variant="ghost"
              size="sm"
              disabled={actionBusy}
              onPress={() =>
                void runAction('unready', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'unready' }),
                )
              }
            />
          ) : data.status !== 'published' && data.status !== 'archived' && data.status !== 'rejected' ? (
            <Button
              label="Yayına hazırla"
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              leftIcon={<Ionicons name="checkmark-done-outline" size={15} color={theme.colors.success} />}
              onPress={() =>
                void runAction('ready', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'ready' }),
                )
              }
            />
          ) : null}
          {data.status === 'archived' ? (
            <Button
              label="Arşivden çıkar"
              variant="secondary"
              size="sm"
              disabled={actionBusy}
              onPress={() =>
                void runAction('unarchive', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'unarchive' }),
                )
              }
            />
          ) : data.status !== 'published' ? (
            <Button
              label="Arşivle"
              variant="ghost"
              size="sm"
              disabled={actionBusy}
              leftIcon={<Ionicons name="archive-outline" size={15} color={theme.colors.textSecondary} />}
              onPress={() =>
                void runAction('archive', () =>
                  action.mutateAsync({ articleId: articleId!, action: 'archive' }),
                )
              }
            />
          ) : null}
          <Button
            label="Sil"
            variant="ghost"
            size="sm"
            disabled={actionBusy}
            leftIcon={<Ionicons name="trash-outline" size={15} color={theme.colors.danger} />}
            onPress={confirmDelete}
          />
        </View>

        {/* Paylaş */}
        {data.status !== 'published' && data.status !== 'archived' ? (
          <Button
            label="Trabzone'da paylaş"
            size="lg"
            onPress={handleShare}
            leftIcon={<Ionicons name="paper-plane-outline" size={17} color={theme.colors.onPrimary} />}
          />
        ) : data.post_id ? (
          <Button
            label="Paylaşılan gönderiyi aç"
            variant="secondary"
            size="lg"
            onPress={() => router.push(`/post/${data.post_id}` as never)}
          />
        ) : null}

        <AppText variant="caption" color="textTertiary" align="center" style={styles.footerNote}>
          Paylaşmadan önce metni son kez düzenleyebilirsin. Yayınlama her zaman senin onayınla olur.
        </AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 10 },
  wrap: { paddingHorizontal: 16, gap: 14, paddingBottom: 40 },
  title: {},
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  metaChip: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3 },
  panel: { padding: 12, gap: 8 },
  panelTitle: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  panelHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  panelBody: { gap: 6, marginTop: 4 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  issueBlock: { gap: 2, marginTop: 4 },
  riskNote: { borderRadius: 10, padding: 10, marginTop: 6 },
  section: { gap: 6 },
  sectionHeadRow: { flexDirection: 'row', alignItems: 'center' },
  flex1: { flex: 1 },
  editToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  bodyInput: {
    borderRadius: 12,
    padding: 12,
    fontSize: 15,
    lineHeight: 22,
    minHeight: 220,
    textAlignVertical: 'top',
  },
  bodyText: { lineHeight: 24 },
  sourceList: { gap: 8 },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 10,
  },
  sourceIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.04)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  sourceExcerpt: { marginTop: 2 },
  revisionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(128,128,128,0.15)',
  },
  revisionBtn: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  aiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  aiChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  actionsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  saveBtn: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7, minWidth: 64, alignItems: 'center' },
  footerNote: { marginTop: 8 },
});
