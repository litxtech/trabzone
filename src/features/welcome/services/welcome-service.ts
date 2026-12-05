import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

export type WeeklyMember = {
  id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  city: string | null;
  created_at: string;
};

export const welcomeQueryKeys = {
  weekly: ['welcome', 'weekly'] as const,
};

export async function fetchWeeklyMembers(): Promise<Result<WeeklyMember[]>> {
  const { data, error } = await supabase.rpc('welcome_weekly_members');
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data ?? []) as WeeklyMember[]);
}
