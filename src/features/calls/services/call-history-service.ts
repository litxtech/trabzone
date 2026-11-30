import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

export type CallHistoryStatus = 'ended' | 'declined' | 'missed' | 'failed';

export type CallHistoryItem = {
  id: string;
  conversation_id: string;
  kind: 'audio' | 'video';
  status: CallHistoryStatus;
  direction: 'incoming' | 'outgoing';
  is_caller: boolean;
  peer_id: string;
  peer_username: string;
  peer_first_name: string | null;
  peer_last_name: string | null;
  peer_avatar_path: string | null;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  duration_seconds: number;
  /** Karşı tarafın aramaları bu kullanıcı tarafından engellendi mi? */
  peer_call_blocked: boolean;
};

export type CallHistoryPage = {
  items: CallHistoryItem[];
  next_before: string | null;
};

export type CallBlockedUser = {
  user_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  blocked_at: string;
};

export const callHistoryQueryKeys = {
  history: ['calls', 'history'] as const,
  blocks: ['calls', 'blocks'] as const,
};

type ItemsResponse<T> = { items?: T[]; next_before?: string | null };

export async function fetchCallHistory(input: {
  limit?: number;
  before?: string | null;
}): Promise<Result<CallHistoryPage>> {
  const { data, error } = await supabase.rpc('call_history_list', {
    p_limit: input.limit ?? 30,
    p_before: input.before ?? null,
  });

  if (error) {
    return fail(rpcError(error));
  }

  const payload = (data ?? {}) as ItemsResponse<CallHistoryItem>;
  return ok({
    items: Array.isArray(payload.items) ? payload.items : [],
    next_before: payload.next_before ?? null,
  });
}

export async function hideCallHistoryItem(callId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('call_history_hide', { p_call_id: callId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function clearCallHistory(): Promise<Result<number>> {
  const { data, error } = await supabase.rpc('call_history_clear');
  if (error) {
    return fail(rpcError(error));
  }
  return ok(typeof data === 'number' ? data : 0);
}

export async function fetchCallBlocks(): Promise<Result<CallBlockedUser[]>> {
  const { data, error } = await supabase.rpc('call_block_list');
  if (error) {
    return fail(rpcError(error));
  }

  const payload = (data ?? {}) as ItemsResponse<CallBlockedUser>;
  return ok(Array.isArray(payload.items) ? payload.items : []);
}

export async function blockCallsFrom(userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('call_block_add', { p_user_id: userId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}

export async function unblockCallsFrom(userId: string): Promise<Result<null>> {
  const { error } = await supabase.rpc('call_block_remove', { p_user_id: userId });
  if (error) {
    return fail(rpcError(error));
  }
  return ok(null);
}
