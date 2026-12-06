import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { fail, ok, type Result } from '@/utils/result';

/** Öneri kartında ortak arkadaş kanıtı için ilk 3 ortak. */
export type MutualPreview = {
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified: boolean;
};

export type SuggestedProfile = {
  id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  bio: string | null;
  city: string | null;
  avatar_path: string | null;
  is_verified: boolean;
  is_supporter?: boolean;
  is_founder?: boolean;
  followers_count: number;
  /** Benimle ortak arkadaşı olan kişi sayısı. */
  mutual_count: number;
  /** İlk 3 ortak arkadaş (avatar yığını için). */
  mutuals: MutualPreview[];
  created_at: string;
  is_following: boolean;
  profile_visibility: 'public' | 'followers' | 'private';
};

export const suggestionsQueryKeys = {
  list: () => ['discover', 'suggestions'] as const,
  tanis: (gender: string) => ['discover', 'tanis', gender] as const,
};

/**
 * Akıştaki "Seni tanıyabilecekler" kartının aday havuzu. Sunucu bağlantısı
 * olmayan keşfedilebilir üyeleri ortak arkadaş sayısına göre sıralar;
 * istemci havuzu karıştırıp 10 kişilik listeyi gösterir.
 */
export async function fetchPeopleSuggestions(
  pool = 40,
): Promise<Result<SuggestedProfile[]>> {
  const { data, error } = await supabase.rpc('people_suggestions', {
    p_pool: pool,
  });

  if (error) {
    return fail(rpcError(error));
  }

  return ok(((data as { items?: SuggestedProfile[] } | null)?.items ?? []) as SuggestedProfile[]);
}

/**
 * Tanış sayfası adayları: people_suggestions'ın aynısı + cinsiyet filtresi
 * (0408 tanis_candidates RPC). 'any' herkesi listeler; 'female'/'male'
 * yalnızca o cinsiyeti belirten üyeleri getirir.
 */
export async function fetchTanisCandidates(
  gender: 'female' | 'male' | 'any',
  pool = 60,
): Promise<Result<SuggestedProfile[]>> {
  const { data, error } = await supabase.rpc('tanis_candidates', {
    p_gender: gender,
    p_pool: pool,
  });

  if (error) {
    return fail(rpcError(error));
  }

  return ok(((data as { items?: SuggestedProfile[] } | null)?.items ?? []) as SuggestedProfile[]);
}
