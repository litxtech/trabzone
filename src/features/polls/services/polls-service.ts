import { supabase } from '@/services/supabase/client';
import { rpcError } from '@/services/rpc';
import { fail, ok, type Result } from '@/utils/result';

import type { Poll, PollVoters } from '../types';

export const pollQueryKeys = {
  active: ['polls', 'active'] as const,
  admin: ['polls', 'admin'] as const,
  mine: ['polls', 'mine'] as const,
  canManage: ['polls', 'can-manage'] as const,
  detail: (id: string) => ['polls', 'detail', id] as const,
  voters: (id: string) => ['polls', 'voters', id] as const,
};

async function callPollsRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<Result<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    return fail(rpcError(error));
  }
  return ok(data as T);
}

/** Feed'de gösterilen, şu an aktif olan genel anketler. */
export function fetchActivePolls(limit = 10): Promise<Result<Poll[]>> {
  return callPollsRpc<Poll[]>('polls_list_active', { p_limit: limit });
}

/** Yönetim listesi: tüm durumdaki anketler (admin.manage gerekir). */
export function fetchAdminPolls(limit = 100): Promise<Result<Poll[]>> {
  return callPollsRpc<Poll[]>('polls_admin_list', { p_limit: limit });
}

/** "Anketlerim": çağıranın kendi anketleri (tüm durumlar). */
export function fetchMyPolls(limit = 50): Promise<Result<Poll[]>> {
  return callPollsRpc<Poll[]>('polls_mine_list', { p_limit: limit });
}

/** Tekil anket (detay / paylaşım bağlantısı hedefi). */
export function fetchPoll(pollId: string): Promise<Result<Poll | null>> {
  return callPollsRpc<Poll | null>('poll_get', { p_poll: pollId });
}

/** Sahip/admin: oy verenlerin listesi (istatistik ekranı). */
export function fetchPollVoters(pollId: string, limit = 200): Promise<Result<PollVoters>> {
  return callPollsRpc<PollVoters>('poll_voters', { p_poll: pollId, p_limit: limit });
}

export function votePoll(pollId: string, optionId: string): Promise<Result<Poll>> {
  return callPollsRpc<Poll>('poll_vote', { p_poll: pollId, p_option: optionId });
}

export function pollsCanManage(): Promise<Result<boolean>> {
  return callPollsRpc<boolean>('polls_can_manage');
}

export type PollCreateInput = {
  question: string;
  options: string[];
  opensAt?: string | null;
  closesAt?: string | null;
  allowChange?: boolean;
  resultsVisibility?: 'always' | 'after_vote' | 'after_close';
  status?: 'draft' | 'active';
};

export type PollUpdateInput = {
  question: string;
  /** Hiç oy yokken seçenekleri değiştirir; oy varsa gönderilmemeli. */
  options?: string[];
  opensAt?: string | null;
  closesAt?: string | null;
  allowChange?: boolean;
  resultsVisibility?: 'always' | 'after_vote' | 'after_close';
};

/** Sahip/admin: soru, seçenek ve ayarları günceller. */
export function updatePoll(pollId: string, input: PollUpdateInput): Promise<Result<Poll>> {
  return callPollsRpc<Poll>('poll_update', {
    p_poll: pollId,
    p_question: input.question,
    p_options: input.options ?? null,
    p_opens_at: input.opensAt ?? null,
    p_closes_at: input.closesAt ?? null,
    p_allow_change: input.allowChange ?? false,
    p_results_visibility: input.resultsVisibility ?? 'after_vote',
  });
}

export function createPoll(input: PollCreateInput): Promise<Result<Poll>> {
  return callPollsRpc<Poll>('poll_create', {
    p_question: input.question,
    p_options: input.options,
    p_opens_at: input.opensAt ?? null,
    p_closes_at: input.closesAt ?? null,
    p_allow_change: input.allowChange ?? false,
    p_results_visibility: input.resultsVisibility ?? 'after_vote',
    p_status: input.status ?? 'active',
  });
}

export type PollAdminAction =
  | 'activate'
  | 'pause'
  | 'resume'
  | 'close'
  | 'cancel'
  | 'delete';

/** Sahip veya admin: activate | pause | resume | close | cancel | delete. */
export function pollAdminAction(pollId: string, action: PollAdminAction): Promise<Result<unknown>> {
  return callPollsRpc<unknown>('poll_admin_action', { p_poll: pollId, p_action: action });
}
