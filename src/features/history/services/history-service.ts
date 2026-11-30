import { supabase } from '@/services/supabase/client';
import { rpcError } from '@/services/rpc';
import { fail, ok, type Result } from '@/utils/result';

import type { HistoryAtlas } from '../types';

export const historyQueryKeys = {
  atlas: ['history', 'atlas'] as const,
};

/** Tüm atlas tek RPC ile gelir; istemci tarafında uzun süreli önbelleklenir. */
export async function fetchHistoryAtlas(): Promise<Result<HistoryAtlas>> {
  const { data, error } = await supabase.rpc('history_atlas');
  if (error) {
    return fail(rpcError(error));
  }
  const payload = (data ?? {}) as Partial<HistoryAtlas>;
  return ok({
    states: payload.states ?? [],
    cities: payload.cities ?? [],
  });
}
