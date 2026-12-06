import { useQuery } from '@tanstack/react-query';

import { unwrap } from '@/utils/result';

import { fetchAccountStatement, type WalletEntry } from '../services/wallet-service';

export const walletKeys = {
  statement: ['wallet', 'statement'] as const,
};

export function useWalletStatement() {
  return useQuery<WalletEntry[]>({
    queryKey: walletKeys.statement,
    queryFn: () => unwrap(fetchAccountStatement()),
    staleTime: 60_000,
  });
}
