import { useMutation, useQueryClient } from '@tanstack/react-query';

import { useMyRoles } from '@/features/profile/hooks/use-my-profile';
import { unwrap } from '@/utils/result';

import {
  modContentAction,
  modLiveStreamEnd,
  modMarketListingAction,
  modRealEstateDelete,
  modRideOfferAction,
  modUserAction,
  type ModUserAction,
  type ModerationContentAction,
  type ModerationContentKind,
} from '../services/moderation-service';
import type { ModerationTarget } from '../types';

/**
 * Uygulama içi moderasyon menüsünü görebilecek roller. İzinler sunucuda ayrıca
 * denetlenir; buradaki liste yalnızca menü görünürlüğünü belirler.
 */
const MOD_ROLES = [
  'admin',
  'super_admin',
  'moderator',
  'security_officer',
  'market_manager',
  'ride_manager',
];

/** Hesabın uygulama içi moderasyon yetkisi var mı? */
export function useCanModerate() {
  const { data: roles } = useMyRoles();
  return (roles ?? []).some((role) => MOD_ROLES.includes(role));
}

export type ModerationCall =
  | { kind: 'content'; targetKind: ModerationContentKind; action: ModerationContentAction }
  | { kind: 'user'; action: ModUserAction; days?: number | null; hours?: number | null }
  | { kind: 'ride_offer'; action: 'cancel' | 'suspend_driver' }
  | { kind: 'listing'; action: 'remove' | 'restore' | 'expire' | 'reject' }
  | { kind: 'real_estate' }
  | { kind: 'live_stream' };

/**
 * Moderasyon işlemini çalıştırır. Başarılı olunca aktif sorgular tazelenir
 * (react-query yalnızca ekranda açık olanları yeniden çeker).
 */
export function useModerationAction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { target: ModerationTarget; call: ModerationCall; reason: string | null }) => {
      const { target, call, reason } = input;
      switch (call.kind) {
        case 'content':
          return unwrap(modContentAction(call.targetKind, target.id, call.action, reason));
        case 'user':
          return unwrap(
            modUserAction(target.ownerId ?? target.id, call.action, reason, {
              days: call.days ?? null,
              hours: call.hours ?? null,
            }),
          );
        case 'ride_offer':
          return unwrap(modRideOfferAction(target.id, call.action, reason));
        case 'listing':
          return unwrap(modMarketListingAction(target.id, call.action, reason));
        case 'real_estate':
          return unwrap(modRealEstateDelete(target.id));
        case 'live_stream':
          return unwrap(modLiveStreamEnd(target.id));
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries();
    },
  });
}
