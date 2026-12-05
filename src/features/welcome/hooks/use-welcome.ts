import { useQuery } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';
import { fetchWeeklyMembers, welcomeQueryKeys } from '../services/welcome-service';

export function useWeeklyMembers(enabled = true) {
  return useQuery({
    queryKey: welcomeQueryKeys.weekly,
    queryFn: () => unwrap(fetchWeeklyMembers()),
    enabled,
    staleTime: 5 * 60_000,
  });
}
