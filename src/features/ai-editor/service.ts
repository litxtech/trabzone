import type { PostgrestError } from '@supabase/supabase-js';

import { appError } from '@/services/errors';
import { supabase } from '@/services/supabase/client';
import { rpcError } from '@/services/rpc';
import { fail, ok, type Result } from '@/utils/result';

import type {
  AiEditMode,
  AiEditorAccess,
  AiEditorArticle,
  AiEditorArticleListItem,
  AiEditorGrantsResponse,
  AiEditorJob,
  AiEditorPublicSettings,
  AiEditorRevision,
  AiEditorSection,
  AiEditorSettings,
  AiEditorSource,
  AiEditorSourcesResponse,
  AiEditorStats,
  AiEditorStatus,
} from './types';

export const aiEditorKeys = {
  access: ['ai-editor', 'access'] as const,
  status: ['ai-editor', 'status'] as const,
  settings: ['ai-editor', 'public-settings'] as const,
  sources: ['ai-editor', 'sources'] as const,
  jobs: ['ai-editor', 'jobs'] as const,
  job: (id: string) => ['ai-editor', 'job', id] as const,
  articles: (section: AiEditorSection) => ['ai-editor', 'articles', section] as const,
  article: (id: string | null) => ['ai-editor', 'article', id ?? ''] as const,
  revisions: (id: string | null) => ['ai-editor', 'revisions', id ?? ''] as const,
  adminSettings: ['ai-editor', 'admin', 'settings'] as const,
  adminGrants: ['ai-editor', 'admin', 'grants'] as const,
  adminSources: ['ai-editor', 'admin', 'sources'] as const,
  adminStats: ['ai-editor', 'admin', 'stats'] as const,
};

function mapEditorRpcError(error: PostgrestError | Error | null | undefined) {
  const message = error && 'message' in error ? String(error.message ?? '') : '';
  const token = message.split(/\s/)[0] ?? '';
  switch (token) {
    case 'ai_editor_forbidden':
    case 'article_forbidden':
    case 'job_forbidden':
      return appError('forbidden', 'Bu işlem için AI Haber Editörü yetkisi gerekiyor.');
    case 'article_not_found':
    case 'job_not_found':
    case 'revision_not_found':
      return appError('not_found');
    case 'article_locked':
      return appError('invalid_input', 'Yayımlanmış/arşivlenmiş haber düzenlenemez.');
    case 'too_many_active_jobs':
      return appError('rate_limited', 'Çok fazla aktif araştırma var. Bitmesini bekle.');
    case 'daily_job_limit':
      return appError('rate_limited', 'Günlük araştırma limitine ulaştın.');
    case 'category_disabled':
      return appError('invalid_input', 'Bu kategori araştırmaya kapalı.');
    case 'invalid_category':
    case 'invalid_kind':
    case 'invalid_action':
    case 'query_required':
    case 'category_required':
    case 'article_required':
    case 'instruction_required':
      return appError('invalid_input');
    default:
      return rpcError(error as PostgrestError);
  }
}

async function rpcEditor<T>(fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn as never, args as never);
  if (error) return fail(mapEditorRpcError(error as PostgrestError));
  return ok(data as unknown as T);
}

// ---------------------------------------------------------------------------
// Erişim ve genel veriler
// ---------------------------------------------------------------------------
export const fetchAiEditorAccess = () => rpcEditor<AiEditorAccess>('ai_editor_access');

export const fetchAiEditorPublicSettings = () =>
  rpcEditor<AiEditorPublicSettings>('ai_editor_public_settings');

export const fetchAiEditorSources = () =>
  rpcEditor<{ items: AiEditorSource[]; total_active: number }>('ai_editor_sources');

export const fetchAiEditorJobs = (limit = 20) =>
  rpcEditor<{ items: AiEditorJob[] }>('ai_editor_jobs_list', { p_limit: limit });

export const fetchAiEditorJob = (jobId: string) =>
  rpcEditor<AiEditorJob>('ai_editor_job_get', { p_job_id: jobId });

// ---------------------------------------------------------------------------
// Makaleler
// ---------------------------------------------------------------------------
export const fetchAiEditorArticles = (section: AiEditorSection, limit = 50, offset = 0) =>
  rpcEditor<{ items: AiEditorArticleListItem[]; section: string }>(
    'ai_editor_articles_list',
    { p_section: section, p_limit: limit, p_offset: offset },
  );

export const fetchAiEditorArticle = (articleId: string) =>
  rpcEditor<AiEditorArticle>('ai_editor_article_get', { p_article_id: articleId });

export const saveAiEditorArticle = (articleId: string, payload: Record<string, unknown>) =>
  rpcEditor<{ id: string; version: number }>('ai_editor_article_save', {
    p_article_id: articleId,
    p_payload: payload,
  });

export const actOnAiEditorArticle = (
  articleId: string,
  action:
    | 'like'
    | 'unlike'
    | 'reject'
    | 'restore'
    | 'ready'
    | 'unready'
    | 'archive'
    | 'unarchive'
    | 'delete'
    | 'mark_published',
  note: string | null = null,
  postId: string | null = null,
) =>
  rpcEditor<{ id: string; status?: string; deleted?: boolean }>(
    'ai_editor_article_action',
    { p_article_id: articleId, p_action: action, p_note: note, p_post_id: postId },
  );

export const fetchAiEditorRevisions = (articleId: string) =>
  rpcEditor<{ items: AiEditorRevision[] }>('ai_editor_revisions_list', {
    p_article_id: articleId,
  });

export const restoreAiEditorRevision = (articleId: string, revisionId: string) =>
  rpcEditor<{ id: string; version: number }>('ai_editor_revision_restore', {
    p_article_id: articleId,
    p_revision_id: revisionId,
  });

export const shareMarkAiEditorArticle = (articleId: string) =>
  rpcEditor<{ id: string; shared_at: string }>('ai_editor_article_share_mark', {
    p_article_id: articleId,
  });

// ---------------------------------------------------------------------------
// Edge function çağrıları
// ---------------------------------------------------------------------------
async function invokeEditor<T extends Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<Result<T>> {
  const { data, error } = await supabase.functions.invoke('ai-news-editor', { body });
  if (error) {
    let detail = error.message;
    const context = (error as { context?: Response }).context;
    if (context) {
      try {
        const parsed = (await context.json()) as { error?: string };
        detail = parsed.error || detail;
      } catch {
        // Ham mesaj kullanılır.
      }
    }
    if (/forbidden|unauthorized/i.test(detail)) {
      return fail(appError('forbidden', 'Bu işlem için AI Haber Editörü yetkisi gerekiyor.'));
    }
    if (/deepseek_key_missing/i.test(detail)) {
      return fail(appError('unknown', 'DeepSeek API anahtarı tanımlı değil.'));
    }
    return fail(appError('unknown', detail.slice(0, 240)));
  }
  if (!data || typeof data !== 'object') {
    return fail(appError('unknown', 'AI yanıtı işlenemedi.'));
  }
  const payload = data as T & { ok?: boolean; error?: string };
  if (payload.ok === false) {
    return fail(appError('unknown', (payload.error ?? 'İşlem başarısız.').slice(0, 240)));
  }
  return ok(payload as T);
}

export type AiEditorStatusResponse = AiEditorStatus;

export const invokeAiEditorStatus = () =>
  invokeEditor<AiEditorStatusResponse>({ action: 'status' });

export const startAiEditorResearch = (input: {
  kind: 'category' | 'custom' | 'article_refresh';
  category_slug?: string | null;
  query?: string | null;
  instruction?: string | null;
  article_id?: string | null;
}) =>
  invokeEditor<{ ok: boolean; job: { id: string; status: string } }>({
    action: 'research_start',
    ...input,
  });

export const retryAiEditorJob = (jobId: string) =>
  invokeEditor<{ ok: boolean; job_id: string; status?: string }>({
    action: 'job_retry',
    job_id: jobId,
  });

export const invokeAiEditorEdit = (input: {
  article_id: string;
  mode: AiEditMode;
  instruction?: string;
}) =>
  invokeEditor<{ ok: boolean; article: AiEditorArticle; error?: string }>({
    action: 'ai_edit',
    ...input,
  });

export const invokeAiEditorSourceCheck = (sourceId: string) =>
  invokeEditor<{ ok: boolean; reachable?: boolean }>({
    action: 'source_check',
    source_id: sourceId,
  });

// ---------------------------------------------------------------------------
// Admin RPC'leri
// ---------------------------------------------------------------------------
export const fetchAdminAiEditorSettings = () =>
  rpcEditor<AiEditorSettings>('admin_ai_editor_settings_get');

export const saveAdminAiEditorSettings = (payload: Partial<AiEditorSettings>, reason: string | null = null) =>
  rpcEditor<AiEditorSettings>('admin_ai_editor_settings_save', {
    p_payload: payload,
    p_reason: reason,
  });

export const fetchAdminAiEditorGrants = () =>
  rpcEditor<AiEditorGrantsResponse>('admin_ai_editor_grants_list');

export const setAdminAiEditorGrant = (
  userId: string,
  canUse: boolean,
  note: string | null = null,
  reason: string | null = null,
) =>
  rpcEditor<{ user_id: string; can_use: boolean }>('admin_ai_editor_grant_set', {
    p_user_id: userId,
    p_can_use: canUse,
    p_note: note,
    p_reason: reason,
  });

export const fetchAdminAiEditorSources = () =>
  rpcEditor<AiEditorSourcesResponse>('admin_ai_editor_sources_list');

export const saveAdminAiEditorSource = (
  id: string | null,
  payload: Partial<AiEditorSource> & { domain?: string; name?: string },
  reason: string | null = null,
) =>
  rpcEditor<{ id: string }>('admin_ai_editor_source_save', {
    p_id: id,
    p_payload: payload,
    p_reason: reason,
  });

export const fetchAdminAiEditorStats = () =>
  rpcEditor<AiEditorStats>('admin_ai_editor_stats');
