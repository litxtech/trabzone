import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useSession } from '@/stores/auth-store';
import { unwrap } from '@/utils/result';

import * as svc from './service';
import { aiEditorKeys } from './service';
import type {
  AiEditMode,
  AiEditorArticle,
  AiEditorSection,
} from './types';

/**
 * Sorgu önbelleği cihaza kalıcı yazılıyor; kullanıcıya özel veri (erişim,
 * işler, taslaklar) hesap değişiminde başka hesaba sızmasın diye tüm
 * anahtarlar oturumdaki kullanıcı kimliğiyle kapsamlanır.
 */
function useAiEditorUserId() {
  return useSession()?.user?.id ?? null;
}

// ---------------------------------------------------------------------------
// Editör (kullanıcı) hook'ları
// ---------------------------------------------------------------------------
export function useAiEditorAccess() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.access, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAiEditorAccess()),
    enabled: Boolean(userId),
    staleTime: 60_000,
    // Yetkisiz/anon çağrılarında RPC reddedilir; boşuna tekrar deneme.
    retry: false,
  });
}

export function useAiEditorStatus() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.status, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.invokeAiEditorStatus()),
    enabled: Boolean(userId),
    staleTime: 30_000,
    retry: false,
  });
}

export function useAiEditorSettings() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.settings, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAiEditorPublicSettings()),
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
}

export function useAiEditorSources() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.sources, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAiEditorSources()),
    enabled: Boolean(userId),
    staleTime: 120_000,
  });
}

export function useAiEditorJobs(limit = 20, pollActive = true) {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.jobs, userId ?? 'anon', limit],
    queryFn: async () => unwrap(await svc.fetchAiEditorJobs(limit)),
    enabled: Boolean(userId),
    staleTime: 10_000,
    refetchInterval: pollActive ? 8_000 : false,
  });
}

export function useAiEditorJob(jobId: string | null) {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.job(jobId ?? ''), userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAiEditorJob(jobId!)),
    enabled: Boolean(jobId) && Boolean(userId),
    staleTime: 5_000,
    refetchInterval: (query) => {
      const status = (query.state.data as { status?: string } | undefined)?.status;
      return status === 'queued' || status === 'running' ? 5_000 : false;
    },
  });
}

export function useAiEditorArticles(section: AiEditorSection, limit = 50) {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.articles(section), userId ?? 'anon', limit],
    queryFn: async () => unwrap(await svc.fetchAiEditorArticles(section, limit)),
    enabled: Boolean(userId),
    staleTime: 15_000,
  });
}

export function useAiEditorArticle(articleId: string | null) {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.article(articleId), userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAiEditorArticle(articleId!)),
    enabled: Boolean(articleId) && Boolean(userId),
    staleTime: 10_000,
  });
}

export function useAiEditorRevisions(articleId: string | null) {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.revisions(articleId), userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAiEditorRevisions(articleId!)),
    enabled: Boolean(articleId) && Boolean(userId),
    staleTime: 30_000,
  });
}

function useInvalidateEditor() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['ai-editor'] });
  };
}

export function useStartAiEditorResearch() {
  const invalidate = useInvalidateEditor();
  return useMutation({
    mutationFn: async (input: {
      kind: 'category' | 'custom' | 'article_refresh';
      category_slug?: string | null;
      query?: string | null;
      instruction?: string | null;
      article_id?: string | null;
    }) => unwrap(await svc.startAiEditorResearch(input)),
    onSuccess: invalidate,
  });
}

export function useRetryAiEditorJob() {
  const invalidate = useInvalidateEditor();
  return useMutation({
    mutationFn: async (jobId: string) => unwrap(await svc.retryAiEditorJob(jobId)),
    onSuccess: invalidate,
  });
}

export function useSaveAiEditorArticle() {
  const invalidate = useInvalidateEditor();
  return useMutation({
    mutationFn: async (input: { articleId: string; payload: Record<string, unknown> }) =>
      unwrap(await svc.saveAiEditorArticle(input.articleId, input.payload)),
    onSuccess: invalidate,
  });
}

export function useAiEditorArticleAction() {
  const invalidate = useInvalidateEditor();
  return useMutation({
    mutationFn: async (input: {
      articleId: string;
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
        | 'mark_published';
      note?: string | null;
      postId?: string | null;
    }) =>
      unwrap(
        await svc.actOnAiEditorArticle(
          input.articleId,
          input.action,
          input.note ?? null,
          input.postId ?? null,
        ),
      ),
    onSuccess: invalidate,
  });
}

export function useRestoreAiEditorRevision() {
  const invalidate = useInvalidateEditor();
  return useMutation({
    mutationFn: async (input: { articleId: string; revisionId: string }) =>
      unwrap(await svc.restoreAiEditorRevision(input.articleId, input.revisionId)),
    onSuccess: invalidate,
  });
}

export function useShareMarkAiEditorArticle() {
  const invalidate = useInvalidateEditor();
  return useMutation({
    mutationFn: async (articleId: string) =>
      unwrap(await svc.shareMarkAiEditorArticle(articleId)),
    onSuccess: invalidate,
  });
}

export function useAiEditorEdit() {
  const invalidate = useInvalidateEditor();
  return useMutation({
    mutationFn: async (input: {
      article_id: string;
      mode: AiEditMode;
      instruction?: string;
    }) => unwrap(await svc.invokeAiEditorEdit(input)),
    onSuccess: invalidate,
  });
}

// ---------------------------------------------------------------------------
// Admin hook'ları
// ---------------------------------------------------------------------------
export function useAdminAiEditorSettings() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.adminSettings, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAdminAiEditorSettings()),
    enabled: Boolean(userId),
    staleTime: 30_000,
  });
}

export function useSaveAdminAiEditorSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { payload: Partial<import('./types').AiEditorSettings>; reason?: string | null }) =>
      unwrap(await svc.saveAdminAiEditorSettings(input.payload, input.reason ?? null)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiEditorKeys.adminSettings });
    },
  });
}

export function useAdminAiEditorGrants() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.adminGrants, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAdminAiEditorGrants()),
    enabled: Boolean(userId),
    staleTime: 30_000,
  });
}

export function useSetAdminAiEditorGrant() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { userId: string; canUse: boolean; note?: string | null; reason?: string | null }) =>
      unwrap(
        await svc.setAdminAiEditorGrant(
          input.userId,
          input.canUse,
          input.note ?? null,
          input.reason ?? null,
        ),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiEditorKeys.adminGrants });
    },
  });
}

export function useAdminAiEditorSources() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.adminSources, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAdminAiEditorSources()),
    enabled: Boolean(userId),
    staleTime: 60_000,
  });
}

export function useSaveAdminAiEditorSource() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      id: string | null;
      payload: Parameters<typeof svc.saveAdminAiEditorSource>[1];
      reason?: string | null;
    }) => unwrap(await svc.saveAdminAiEditorSource(input.id, input.payload, input.reason ?? null)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: aiEditorKeys.adminSources });
    },
  });
}

export function useAdminAiEditorStats() {
  const userId = useAiEditorUserId();
  return useQuery({
    queryKey: [...aiEditorKeys.adminStats, userId ?? 'anon'],
    queryFn: async () => unwrap(await svc.fetchAdminAiEditorStats()),
    enabled: Boolean(userId),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

export function useAiEditorSourceCheck() {
  return useMutation({
    mutationFn: async (sourceId: string) => unwrap(await svc.invokeAiEditorSourceCheck(sourceId)),
  });
}

export type { AiEditorArticle };
