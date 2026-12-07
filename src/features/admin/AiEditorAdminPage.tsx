import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from 'react-native';

import { AppText, Badge, Button, TextField } from '@/components/ui';
import { AdminPage, AdminSection, adminStyles } from '@/features/admin/components/AdminPage';
import { useAdminToast } from '@/features/admin/components/AdminToast';
import { StatCard, StatGrid } from '@/features/admin/components/StatCard';
import { findUser, type FoundUser } from '@/features/admin/services/admin-service';
import {
  useAdminAiEditorGrants,
  useAdminAiEditorSettings,
  useAdminAiEditorSources,
  useAdminAiEditorStats,
  useAiEditorJobs,
  useAiEditorSettings,
  useAiEditorSourceCheck,
  useSaveAdminAiEditorSettings,
  useSaveAdminAiEditorSource,
  useSetAdminAiEditorGrant,
} from '@/features/ai-editor/hooks';
import type {
  AiEditorJob,
  AiEditorSettings,
  AiEditorSource,
} from '@/features/ai-editor/types';
import { unwrap } from '@/utils/result';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { toMessage } from '@/utils/error-message';

// ---------------------------------------------------------------------------
// Yardımcılar
// ---------------------------------------------------------------------------

function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const { theme } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={[
        styles.chip,
        {
          backgroundColor: active ? theme.colors.primarySoft : theme.colors.surfaceMuted,
          borderColor: active ? theme.colors.primary : 'transparent',
        },
      ]}
    >
      <AppText variant="caption" color={active ? 'primaryDeep' : 'textSecondary'}>
        {label}
      </AppText>
    </Pressable>
  );
}

function ToggleRow({
  label,
  hint,
  value,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.toggleRow}>
      <View style={adminStyles.flex}>
        <AppText variant="bodyStrong">{label}</AppText>
        {hint ? (
          <AppText variant="caption" color="textTertiary">
            {hint}
          </AppText>
        ) : null}
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          haptics.selection();
          onChange(next);
        }}
        trackColor={{ true: theme.colors.primary }}
      />
    </View>
  );
}

function NumField({
  label,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
}) {
  const { theme } = useTheme();
  return (
    <View style={styles.numField}>
      <AppText variant="caption" color="textSecondary">
        {label}
      </AppText>
      <TextInput
        value={String(value)}
        onChangeText={(text) => {
          const parsed = Number.parseInt(text.replace(/[^0-9]/g, ''), 10);
          if (Number.isFinite(parsed)) {
            onChange(Math.min(max, Math.max(min, parsed)));
          }
        }}
        keyboardType="number-pad"
        style={[
          styles.numInput,
          {
            color: theme.colors.text,
            backgroundColor: theme.colors.surfaceMuted,
            borderColor: theme.colors.border,
          },
        ]}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Ayarlar formu
// ---------------------------------------------------------------------------

type SettingsDraft = {
  enabled: boolean;
  composer_icon_enabled: boolean;
  default_instruction: string;
  writing_style: string;
  default_body_format: AiEditorSettings['default_body_format'];
  default_language: string;
  source_display_mode: AiEditorSettings['source_display_mode'];
  min_sources_per_article: number;
  max_sources_per_article: number;
  max_articles_per_job: number;
  max_searches_per_job: number;
  max_active_jobs_per_user: number;
  daily_jobs_per_user: number;
  research_categories: string[];
  quick_instructions: string;
};

function toDraft(settings: AiEditorSettings): SettingsDraft {
  return {
    enabled: settings.enabled !== false,
    composer_icon_enabled: settings.composer_icon_enabled !== false,
    default_instruction: settings.default_instruction ?? '',
    writing_style: settings.writing_style ?? '',
    default_body_format: settings.default_body_format ?? 'auto',
    default_language: settings.default_language ?? 'tr',
    source_display_mode: settings.source_display_mode ?? 'card',
    min_sources_per_article: settings.min_sources_per_article ?? 2,
    max_sources_per_article: settings.max_sources_per_article ?? 6,
    max_articles_per_job: settings.max_articles_per_job ?? 3,
    max_searches_per_job: settings.max_searches_per_job ?? 4,
    max_active_jobs_per_user: settings.max_active_jobs_per_user ?? 2,
    daily_jobs_per_user: settings.daily_jobs_per_user ?? 20,
    research_categories: settings.research_categories ?? [],
    quick_instructions: (settings.quick_instructions ?? [])
      .map((item) =>
        typeof item === 'string'
          ? item
          : String(
              (item as Record<string, unknown>)?.text ??
                (item as Record<string, unknown>)?.label ??
                '',
            ),
      )
      .filter(Boolean)
      .join('\n'),
  };
}

function SettingsForm() {
  const { theme } = useTheme();
  const toast = useAdminToast();
  const settingsQuery = useAdminAiEditorSettings();
  const publicSettings = useAiEditorSettings();
  const save = useSaveAdminAiEditorSettings();
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [reason, setReason] = useState('');

  // Ayarlar yüklenince formu doldur (render sırasında ayar kalıbı).
  if (settingsQuery.data && !draft) {
    setDraft(toDraft(settingsQuery.data));
  }

  const categories = publicSettings.data?.categories ?? [];
  const availableCategories = categories.length
    ? categories
    : (settingsQuery.data?.research_categories ?? []).map((slug) => ({
        slug,
        name: slug,
        priority: 0,
      }));

  const patch = (partial: Partial<SettingsDraft>) =>
    setDraft((current) => (current ? { ...current, ...partial } : current));

  const toggleCategory = (slug: string) => {
    if (!draft) return;
    const set = new Set(draft.research_categories);
    if (set.has(slug)) {
      set.delete(slug);
    } else {
      set.add(slug);
    }
    patch({ research_categories: [...set] });
  };

  const submit = () => {
    if (!draft) return;
    const quickInstructions = draft.quick_instructions
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 12);
    save.mutate(
      {
        payload: {
          enabled: draft.enabled,
          composer_icon_enabled: draft.composer_icon_enabled,
          default_instruction: draft.default_instruction.trim() || null,
          writing_style: draft.writing_style.trim() || null,
          default_body_format: draft.default_body_format,
          default_language: draft.default_language.trim() || 'tr',
          source_display_mode: draft.source_display_mode,
          min_sources_per_article: draft.min_sources_per_article,
          max_sources_per_article: draft.max_sources_per_article,
          max_articles_per_job: draft.max_articles_per_job,
          max_searches_per_job: draft.max_searches_per_job,
          max_active_jobs_per_user: draft.max_active_jobs_per_user,
          daily_jobs_per_user: draft.daily_jobs_per_user,
          research_categories: draft.research_categories,
          quick_instructions: quickInstructions,
        } as Partial<AiEditorSettings>,
        reason: reason.trim() || null,
      },
      {
        onSuccess: () => {
          toast.success('Ayarlar kaydedildi.');
          setReason('');
        },
        onError: (error) => toast.error(toMessage(error)),
      },
    );
  };

  if (settingsQuery.isLoading || !draft) {
    return (
      <AdminSection title="Özellik ayarları">
        <ActivityIndicator color={theme.colors.primaryDeep} />
      </AdminSection>
    );
  }

  return (
    <AdminSection
      title="Özellik ayarları"
      subtitle="Yayında olan son kayıt: DeepSeek anahtarı Haber Merkezi ayarlarından yönetilir."
      action={
        <Button
          label={save.isPending ? 'Kaydediliyor…' : 'Kaydet'}
          size="sm"
          onPress={submit}
          loading={save.isPending}
        />
      }
    >
      <ToggleRow
        label="AI Haber Editörü açık"
        hint="Kapalıyken simge gizlenir ve API çağrıları reddedilir."
        value={draft.enabled}
        onChange={(enabled) => patch({ enabled })}
      />
      <ToggleRow
        label="Gönderi alanında simge göster"
        hint="Yetkili hesaplarda composer'da küçük AI simgesi görünür."
        value={draft.composer_icon_enabled}
        onChange={(composer_icon_enabled) => patch({ composer_icon_enabled })}
      />

      <View style={styles.formGrid}>
        <View style={styles.formField}>
          <AppText variant="caption" color="textSecondary">
            Varsayılan haber dili
          </AppText>
          <TextInput
            value={draft.default_language}
            onChangeText={(v) => patch({ default_language: v })}
            placeholder="tr"
            maxLength={12}
            style={[
              styles.textInput,
              { color: theme.colors.text, backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
            ]}
          />
        </View>
        <View style={styles.formField}>
          <AppText variant="caption" color="textSecondary">
            Yazım uzunluğu
          </AppText>
          <View style={styles.chipWrap}>
            {(['auto', 'short', 'standard', 'extended'] as const).map((key) => (
              <Chip
                key={key}
                label={
                  key === 'auto'
                    ? 'Otomatik'
                    : key === 'short'
                      ? 'Kısa'
                      : key === 'standard'
                        ? 'Standart'
                        : 'Ayrıntılı'
                }
                active={draft.default_body_format === key}
                onPress={() => patch({ default_body_format: key })}
              />
            ))}
          </View>
        </View>
        <View style={styles.formField}>
          <AppText variant="caption" color="textSecondary">
            Kaynak gösterim biçimi
          </AppText>
          <View style={styles.chipWrap}>
            {(
              [
                { key: 'card', label: 'Kart' },
                { key: 'inline', label: 'Satır içi' },
                { key: 'both', label: 'İkisi' },
              ] as const
            ).map((option) => (
              <Chip
                key={option.key}
                label={option.label}
                active={draft.source_display_mode === option.key}
                onPress={() => patch({ source_display_mode: option.key })}
              />
            ))}
          </View>
        </View>
      </View>

      <TextField
        label="Varsayılan editoryal kural"
        value={draft.default_instruction}
        onChangeText={(v) => patch({ default_instruction: v })}
        placeholder="Örn: Trabzon haberlerini yerel halkın anlayacağı, tarafsız ve ayrıntılı bir dille hazırla."
        multiline
        maxLength={600}
      />
      <TextField
        label="Yazım tarzı talimatı"
        value={draft.writing_style}
        onChangeText={(v) => patch({ writing_style: v })}
        placeholder="Ek üslup kuralları (isteğe bağlı)"
        multiline
        maxLength={1200}
      />
      <TextField
        label="Hızlı talimatlar (her satıra bir tane)"
        value={draft.quick_instructions}
        onChangeText={(v) => patch({ quick_instructions: v })}
        placeholder={'Haberleri daha ayrıntılı hazırla\nResmî açıklamaları öne çıkar'}
        multiline
        maxLength={2000}
      />

      <AppText variant="label" color="textSecondary">
        Araştırma kategorileri
      </AppText>
      <AppText variant="caption" color="textTertiary">
        Seçim boşsa tüm kategoriler açık demektir.
      </AppText>
      <View style={styles.chipWrap}>
        {availableCategories.map((category) => (
          <Chip
            key={category.slug}
            label={category.name}
            active={draft.research_categories.includes(category.slug)}
            onPress={() => toggleCategory(category.slug)}
          />
        ))}
      </View>

      <View style={styles.numGrid}>
        <NumField
          label="Haber başına min kaynak"
          value={draft.min_sources_per_article}
          min={0}
          max={10}
          onChange={(v) => patch({ min_sources_per_article: v })}
        />
        <NumField
          label="Haber başına max kaynak"
          value={draft.max_sources_per_article}
          min={1}
          max={12}
          onChange={(v) => patch({ max_sources_per_article: v })}
        />
        <NumField
          label="İş başına max haber"
          value={draft.max_articles_per_job}
          min={1}
          max={5}
          onChange={(v) => patch({ max_articles_per_job: v })}
        />
        <NumField
          label="İş başına max arama"
          value={draft.max_searches_per_job}
          min={1}
          max={8}
          onChange={(v) => patch({ max_searches_per_job: v })}
        />
        <NumField
          label="Kullanıcı başına aktif iş"
          value={draft.max_active_jobs_per_user}
          min={1}
          max={5}
          onChange={(v) => patch({ max_active_jobs_per_user: v })}
        />
        <NumField
          label="Kullanıcı başına günlük iş"
          value={draft.daily_jobs_per_user}
          min={1}
          max={100}
          onChange={(v) => patch({ daily_jobs_per_user: v })}
        />
      </View>

      <TextField
        label="Değişiklik gerekçesi (denetim kaydı)"
        value={reason}
        onChangeText={setReason}
        placeholder="İsteğe bağlı"
        maxLength={300}
      />
    </AdminSection>
  );
}

// ---------------------------------------------------------------------------
// Yetkiler
// ---------------------------------------------------------------------------

function GrantsSection() {
  const { theme } = useTheme();
  const toast = useAdminToast();
  const grantsQuery = useAdminAiEditorGrants();
  const setGrant = useSetAdminAiEditorGrant();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<FoundUser | null>(null);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState('');

  const grants = grantsQuery.data?.grants ?? [];
  const roleEditors = grantsQuery.data?.role_editors ?? [];

  const search = async () => {
    const text = query.trim();
    if (text.length < 2) return;
    setSearching(true);
    setFound(null);
    try {
      const result = await unwrap(findUser(text));
      setFound(result[0] ?? null);
      if (!result[0]) toast.error('Kullanıcı bulunamadı.');
    } catch (error) {
      toast.error(toMessage(error));
    } finally {
      setSearching(false);
    }
  };

  const grant = (userId: string, canUse: boolean) => {
    setGrant.mutate(
      { userId, canUse, note: note.trim() || null, reason: 'admin panel' },
      {
        onSuccess: () => {
          toast.success(canUse ? 'Yetki verildi.' : 'Yetki kaldırıldı.');
          setFound(null);
          setQuery('');
          setNote('');
        },
        onError: (error) => toast.error(toMessage(error)),
      },
    );
  };

  return (
    <AdminSection
      title="Editör yetkileri"
      subtitle="Yönetici rolleri ve Trabzone Haber hesabı otomatik yetkilidir; burada tek tek hesap yetkisi verilir."
    >
      <View style={styles.grantBox}>
        <AppText variant="label" color="textSecondary">
          Yeni yetki
        </AppText>
        <View style={adminStyles.row}>
          <View style={adminStyles.flex}>
            <TextField
              value={query}
              onChangeText={setQuery}
              placeholder="Kullanıcı adı veya e-posta"
              autoCapitalize="none"
            />
          </View>
          <Button
            label={searching ? '…' : 'Bul'}
            size="sm"
            variant="secondary"
            onPress={() => void search()}
            loading={searching}
          />
        </View>
        {found ? (
          <View style={[styles.foundRow, { borderColor: theme.colors.border }]}>
            <View style={adminStyles.flex}>
              <AppText variant="bodyStrong">
                {found.display_name} @{found.username}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {found.email}
              </AppText>
            </View>
            <Button
              label="Yetki ver"
              size="sm"
              onPress={() => grant(found.user_id, true)}
              loading={setGrant.isPending}
            />
          </View>
        ) : null}
        <TextField
          value={note}
          onChangeText={setNote}
          placeholder="Not (isteğe bağlı): örn. hafta sonu editörü"
          maxLength={300}
        />
      </View>

      {roleEditors.length > 0 ? (
        <View style={styles.listWrap}>
          <AppText variant="label" color="textSecondary">
            Rol / yayıncı tabanlı erişim
          </AppText>
          {roleEditors.map((editor) => (
            <View key={editor.user_id} style={styles.rowItem}>
              <Ionicons name="shield-checkmark-outline" size={16} color={theme.colors.success} />
              <View style={adminStyles.flex}>
                <AppText variant="body">
                  {editor.display_name ?? editor.username}
                  {editor.username ? ` @${editor.username}` : ''}
                </AppText>
                <AppText variant="caption" color="textTertiary">
                  {editor.via === 'publisher' ? 'Trabzone Haber hesabı' : `Rol: ${editor.role_key}`}
                </AppText>
              </View>
              <Badge label="Otomatik" tone="success" />
            </View>
          ))}
        </View>
      ) : null}

      <View style={styles.listWrap}>
        <AppText variant="label" color="textSecondary">
          Tek tek verilen yetkiler
        </AppText>
        {grants.length === 0 ? (
          <AppText variant="caption" color="textTertiary">
            Henüz tek tek yetki verilmedi.
          </AppText>
        ) : (
          grants.map((item) => (
            <View key={item.user_id} style={styles.rowItem}>
              <Ionicons
                name={item.can_use && !item.revoked_at ? 'person-circle-outline' : 'person-outline'}
                size={18}
                color={theme.colors.textSecondary}
              />
              <View style={adminStyles.flex}>
                <AppText variant="body">
                  {item.display_name ?? item.username ?? item.user_id.slice(0, 8)}
                  {item.username ? ` @${item.username}` : ''}
                </AppText>
                <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                  {item.note ?? 'Not yok'} · {formatRelativeTr(item.created_at)}
                </AppText>
              </View>
              <Button
                label={item.can_use && !item.revoked_at ? 'Kaldır' : 'Ver'}
                size="sm"
                variant={item.can_use && !item.revoked_at ? 'outline' : 'primary'}
                onPress={() =>
                  grant(item.user_id, !(item.can_use && !item.revoked_at))
                }
                loading={setGrant.isPending}
              />
            </View>
          ))
        )}
      </View>
    </AdminSection>
  );
}

// ---------------------------------------------------------------------------
// Kaynaklar
// ---------------------------------------------------------------------------

const SOURCE_KINDS: { key: string; label: string }[] = [
  { key: 'official', label: 'Resmî kurum' },
  { key: 'trusted_media', label: 'Güvenilir medya' },
  { key: 'unknown', label: 'Diğer' },
  { key: 'low_trust', label: 'Düşük güven' },
];

function SourcesSection() {
  const { theme } = useTheme();
  const toast = useAdminToast();
  const sourcesQuery = useAdminAiEditorSources();
  const saveSource = useSaveAdminAiEditorSource();
  const sourceCheck = useAiEditorSourceCheck();

  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [kind, setKind] = useState('unknown');
  const [editorCategory, setEditorCategory] = useState('');
  const [reliability, setReliability] = useState('50');
  const [notes, setNotes] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);

  const items = sourcesQuery.data?.items ?? [];
  const categories = sourcesQuery.data?.categories ?? [];

  const resetForm = () => {
    setName('');
    setDomain('');
    setKind('unknown');
    setEditorCategory('');
    setReliability('50');
    setNotes('');
    setEditingId(null);
  };

  const startEdit = (source: AiEditorSource) => {
    setEditingId(source.id);
    setName(source.name ?? '');
    setDomain(source.domain ?? '');
    setKind(source.kind ?? 'unknown');
    setEditorCategory(source.editor_category ?? '');
    setReliability(String(Math.round((source.reliability ?? 0.5) * 100)));
    setNotes(source.notes_tr ?? '');
  };

  const submit = () => {
    const reliabilityNum = Math.min(100, Math.max(0, Number(reliability) || 50)) / 100;
    saveSource.mutate(
      {
        id: editingId,
        payload: {
          name: name.trim(),
          domain: domain.trim().toLowerCase(),
          kind,
          editor_category: editorCategory.trim() || null,
          reliability: reliabilityNum,
          notes_tr: notes.trim() || null,
          editor_enabled: true,
        },
        reason: 'admin panel',
      },
      {
        onSuccess: () => {
          toast.success(editingId ? 'Kaynak güncellendi.' : 'Kaynak eklendi.');
          resetForm();
        },
        onError: (error) => toast.error(toMessage(error)),
      },
    );
  };

  const toggleEditor = (source: AiEditorSource) => {
    saveSource.mutate(
      {
        id: source.id,
        payload: {
          editor_enabled: !(source.editor_enabled ?? source.active),
          name: source.name,
          kind: source.kind,
          editor_category: source.editor_category,
          reliability: source.reliability,
        },
        reason: 'admin panel',
      },
      {
        onSuccess: () => toast.success('Kaynak durumu güncellendi.'),
        onError: (error) => toast.error(toMessage(error)),
      },
    );
  };

  const checkSource = (sourceId: string) => {
    sourceCheck.mutate(sourceId, {
      onSuccess: (result) => {
        toast.success(
          result?.reachable === false
            ? 'Kaynağa erişilemedi; kayıt kontrol tarihine işlendi.'
            : 'Kaynak erişilebilir.',
        );
        void sourcesQuery.refetch();
      },
      onError: (error) => toast.error(toMessage(error)),
    });
  };

  return (
    <AdminSection
      title="Haber kaynakları"
      subtitle="AI yalnızca editör kapsamı açık ve erişilebilir kaynakları tarar. Görsel indirilmez; yalnızca metin incelenir."
    >
      <View style={styles.sourceForm}>
        <AppText variant="label" color="textSecondary">
          {editingId ? 'Kaynağı düzenle' : 'Yeni kaynak'}
        </AppText>
        <View style={adminStyles.row}>
          <View style={adminStyles.flex}>
            <TextField value={name} onChangeText={setName} placeholder="Kaynak adı" maxLength={160} />
          </View>
          <View style={adminStyles.flex}>
            <TextField
              value={domain}
              onChangeText={setDomain}
              placeholder="ornek.com"
              autoCapitalize="none"
              editable={!editingId}
              maxLength={120}
            />
          </View>
        </View>
        <View style={styles.chipWrap}>
          {SOURCE_KINDS.map((option) => (
            <Chip
              key={option.key}
              label={option.label}
              active={kind === option.key}
              onPress={() => setKind(option.key)}
            />
          ))}
        </View>
        <View style={adminStyles.row}>
          <View style={adminStyles.flex}>
            <TextField
              value={editorCategory}
              onChangeText={setEditorCategory}
              placeholder="Kategori (örn. yerel, spor, resmi)"
              maxLength={60}
            />
          </View>
          <View style={styles.reliabilityWrap}>
            <AppText variant="caption" color="textSecondary">
              Güvenilirlik {reliability}%
            </AppText>
            <TextInput
              value={reliability}
              onChangeText={(text) =>
                setReliability(text.replace(/[^0-9]/g, '').slice(0, 3))
              }
              keyboardType="number-pad"
              maxLength={3}
              style={[
                styles.numInput,
                {
                  color: theme.colors.text,
                  backgroundColor: theme.colors.surfaceMuted,
                  borderColor: theme.colors.border,
                },
              ]}
            />
          </View>
        </View>
        {categories.length > 0 ? (
          <View style={styles.chipWrap}>
            {categories.map((cat) => (
              <Chip
                key={cat}
                label={cat}
                active={editorCategory === cat}
                onPress={() => setEditorCategory(cat)}
              />
            ))}
          </View>
        ) : null}
        <TextField
          value={notes}
          onChangeText={setNotes}
          placeholder="Not (RSS adresi, kapsam, uyarı…)"
          multiline
          maxLength={600}
        />
        <View style={adminStyles.row}>
          <Button
            label={saveSource.isPending ? 'Kaydediliyor…' : editingId ? 'Güncelle' : 'Kaynak ekle'}
            size="sm"
            onPress={submit}
            loading={saveSource.isPending}
            disabled={name.trim().length < 2 || domain.trim().length < 4}
          />
          {editingId ? (
            <Button label="Vazgeç" size="sm" variant="ghost" onPress={resetForm} />
          ) : null}
        </View>
      </View>

      <View style={styles.listWrap}>
        {items.map((source) => {
          const editorOn = source.editor_enabled ?? source.active ?? false;
          return (
            <View key={source.id} style={[styles.sourceRow, { borderColor: theme.colors.border }]}>
              <View style={adminStyles.flex}>
                <View style={adminStyles.row}>
                  <AppText variant="bodyStrong" numberOfLines={1}>
                    {source.name}
                  </AppText>
                  {!source.active ? <Badge label="Pasif" tone="neutral" /> : null}
                  {source.editor_enabled === false ? <Badge label="Editörde kapalı" tone="warning" /> : null}
                </View>
                <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                  {source.domain} · {SOURCE_KINDS.find((k) => k.key === source.kind)?.label ?? source.kind}
                  {source.editor_category ? ` · ${source.editor_category}` : ''} · güven{' '}
                  {Math.round((source.reliability ?? 0) * 100)}%
                </AppText>
                <AppText variant="caption" color={source.last_error ? 'danger' : 'textTertiary'} numberOfLines={1}>
                  {source.last_checked_at
                    ? `Son kontrol: ${formatRelativeTr(source.last_checked_at)}`
                    : 'Henüz kontrol edilmedi'}
                  {source.last_error ? ` · ${source.last_error}` : ''}
                </AppText>
              </View>
              <View style={adminStyles.row}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Kaynağı test et"
                  disabled={sourceCheck.isPending}
                  onPress={() => checkSource(source.id)}
                  hitSlop={6}
                  style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
                >
                  <Ionicons name="pulse-outline" size={18} color={theme.colors.primaryDeep} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Düzenle"
                  onPress={() => startEdit(source)}
                  hitSlop={6}
                  style={({ pressed }) => [{ opacity: pressed ? 0.6 : 1 }]}
                >
                  <Ionicons name="create-outline" size={18} color={theme.colors.textSecondary} />
                </Pressable>
                <Switch
                  value={editorOn}
                  onValueChange={() => toggleEditor(source)}
                  trackColor={{ true: theme.colors.primary }}
                />
              </View>
            </View>
          );
        })}
        {items.length === 0 ? (
          <AppText variant="caption" color="textTertiary">
            Kayıtlı kaynak yok.
          </AppText>
        ) : null}
      </View>
    </AdminSection>
  );
}

// ---------------------------------------------------------------------------
// Son araştırmalar
// ---------------------------------------------------------------------------

const JOB_STATUS_LABEL: Record<string, string> = {
  queued: 'Kuyrukta',
  running: 'Çalışıyor',
  completed: 'Tamamlandı',
  failed: 'Başarısız',
  cancelled: 'İptal',
};

function RecentJobsSection() {
  const jobsQuery = useAiEditorJobs(20);
  const items = jobsQuery.data?.items ?? [];

  return (
    <AdminSection
      title="Son araştırmalar"
      subtitle="Tüm editörlerin işleri (yönetici görünümü)."
    >
      {items.length === 0 ? (
        <AppText variant="caption" color="textTertiary">
          Henüz araştırma yok.
        </AppText>
      ) : (
        <View style={styles.listWrap}>
          {items.map((job) => (
            <JobRow key={job.id} job={job} />
          ))}
        </View>
      )}
    </AdminSection>
  );
}

function JobRow({ job }: { job: AiEditorJob }) {
  const { theme } = useTheme();
  const stats = job.stats ?? {};
  const active = job.status === 'queued' || job.status === 'running';
  return (
    <View style={[styles.sourceRow, { borderColor: theme.colors.border }]}>
      <View style={adminStyles.flex}>
        <View style={adminStyles.row}>
          <AppText variant="body" numberOfLines={1}>
            {job.kind === 'category'
              ? `Kategori: ${job.category_slug ?? ''}`
              : job.kind === 'article_refresh'
                ? 'Haber yenileme'
                : job.query || 'Serbest araştırma'}
          </AppText>
          {active ? <ActivityIndicator size={12} color={theme.colors.primaryDeep} /> : null}
        </View>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {job.owner?.username ? `@${job.owner.username}` : '—'} · {formatRelativeTr(job.created_at)}
          {stats.articles_created ? ` · ${stats.articles_created} haber` : ''}
          {stats.cost_usd ? ` · $${Number(stats.cost_usd).toFixed(4)}` : ''}
        </AppText>
        {job.error ? (
          <AppText variant="caption" color="danger" numberOfLines={1}>
            {job.error}
          </AppText>
        ) : null}
      </View>
      <Badge
        label={JOB_STATUS_LABEL[job.status] ?? job.status}
        tone={
          job.status === 'completed'
            ? 'success'
            : job.status === 'failed'
              ? 'danger'
              : 'neutral'
        }
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Sayfa
// ---------------------------------------------------------------------------

export default function AdminAiEditorScreen() {
  const statsQuery = useAdminAiEditorStats();
  const stats = statsQuery.data;

  const byStatus = stats?.articles_by_status ?? {};
  const totalArticles = stats?.articles_total ?? 0;

  return (
    <AdminPage
      title="AI Haber Editörü"
      subtitle="DeepSeek destekli araştırma, doğrulama ve taslak yönetimi — yayın her zaman editör onayıyla."
      refreshing={statsQuery.isFetching}
      onRefresh={() => void statsQuery.refetch()}
    >
      <StatGrid>
        <StatCard
          label="Bugünkü araştırma"
          value={String(stats?.jobs_today ?? 0)}
          icon="search-outline"
          hint={`${stats?.jobs_running ?? 0} aktif iş`}
        />
        <StatCard
          label="Hazırlanan haber"
          value={String(totalArticles)}
          icon="document-text-outline"
          hint={`${byStatus.publish_ready ?? 0} yayına hazır · ${byStatus.published ?? 0} yayımlanmış`}
        />
        <StatCard
          label="Aktif editör yetkisi"
          value={String(stats?.grants_active ?? 0)}
          icon="person-add-outline"
          hint={`${stats?.sources_editor_enabled ?? 0} editör kaynağı`}
        />
        <StatCard
          label="30 günlük maliyet"
          value={`$${(stats?.cost_usd_30d ?? 0).toFixed(3)}`}
          icon="cash-outline"
          tone="accent"
          hint={`Toplam $${(stats?.cost_usd_total ?? 0).toFixed(3)}`}
        />
      </StatGrid>

      <SettingsForm />
      <GrantsSection />
      <SourcesSection />
      <RecentJobsSection />
    </AdminPage>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  formGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  formField: { flexGrow: 1, flexBasis: 220, gap: 6 },
  numGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  numField: { gap: 4, minWidth: 140 },
  numInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 15,
  },
  textInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  grantBox: { gap: 10 },
  foundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 10,
  },
  listWrap: { gap: 8 },
  rowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  sourceForm: { gap: 10, paddingBottom: 8 },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 10,
  },
  reliabilityWrap: { gap: 4, minWidth: 160 },
});
