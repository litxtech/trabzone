import { useQuery } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';
import {
  fetchWelcomeStatus,
  fetchWeeklyMembers,
  welcomeQueryKeys,
} from '../services/welcome-service';

export function useWelcomeStatus(enabled = true) {
  return useQuery({
    queryKey: welcomeQueryKeys.status,
    queryFn: () => unwrap(fetchWelcomeStatus()),
    enabled,
    staleTime: 60_000,
  });
}

export function useWeeklyMembers(enabled = true) {
  return useQuery({
    queryKey: welcomeQueryKeys.weekly,
    queryFn: () => unwrap(fetchWeeklyMembers()),
    enabled,
    staleTime: 5 * 60_000,
  });
}
