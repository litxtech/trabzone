import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

export type WelcomeSteps = {
  avatar: boolean;
  bio: boolean;
  city: boolean;
  post: boolean;
  follow: boolean;
};

export type WelcomeStatus = {
  visible: boolean;
  is_new?: boolean;
  completed?: boolean;
  steps?: WelcomeSteps;
};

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
  status: ['welcome', 'status'] as const,
  weekly: ['welcome', 'weekly'] as const,
};

export async function fetchWelcomeStatus(): Promise<Result<WelcomeStatus>> {
  const { data, error } = await supabase.rpc('welcome_my_status');
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data ?? { visible: false }) as WelcomeStatus);
}

export async function fetchWeeklyMembers(): Promise<Result<WeeklyMember[]>> {
  const { data, error } = await supabase.rpc('welcome_weekly_members');
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data ?? []) as WeeklyMember[]);
}
