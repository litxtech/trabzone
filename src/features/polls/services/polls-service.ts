import { supabase } from '@/services/supabase/client';
import { rpcError } from '@/services/rpc';
import { fail, ok, type Result } from '@/utils/result';

import type { Poll } from '../types';

export const pollQueryKeys = {
  active: ['polls', 'active'] as const,
  admin: ['polls', 'admin'] as const,
  canManage: ['polls', 'can-manage'] as const,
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

export function pollAdminAction(pollId: string, action: PollAdminAction): Promise<Result<unknown>> {
  return callPollsRpc<unknown>('poll_admin_action', { p_poll: pollId, p_action: action });
}
