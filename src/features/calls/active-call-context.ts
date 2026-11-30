import { createContext, useContext } from 'react';

import type { CallSession } from '@/features/messaging/services/messaging-service';

import type { CallMediaState } from './components/call-media-types';

/**
 * Arama eylemleri. Ekranlar (sohbet, geçmiş) yalnızca bunu tüketir; saniyelik
 * süre tikinden etkilenmez.
 */
export type ActiveCallActions = {
  callId: string | null;
  /** Devam eden (henüz bitmemiş) bir arama var mı? */
  hasActiveCall: boolean;
  /** Aramayı küresel katmana açar ve /call/:id rotasına gider. */
  open: (callId: string) => void;
  /** Push bildirimiyle gelen aramayı mevcut ekranın üstüne bağlar. */
  attach: (callId: string) => void;
  minimize: () => void;
  expand: () => void;
  close: () => void;
  hangUp: () => void;
  respond: (accept: boolean) => void;
  toggleMic: () => void;
  toggleCamera: () => void;
  retryToken: () => void;
};

/** Kart/baloncuk çizimi için canlı durum. */
export type ActiveCallState = {
  callId: string | null;
  data: CallSession | undefined;
  minimized: boolean;
  media: CallMediaState;
  elapsed: number;
  live: boolean;
  mediaMessage: string | null;
  tokenError: boolean;
  respondPending: boolean;
  endPending: boolean;
  hasActiveCall: boolean;
};

export const ActiveCallActionsContext = createContext<ActiveCallActions | null>(null);
export const ActiveCallStateContext = createContext<ActiveCallState | null>(null);

export function useActiveCall(): ActiveCallActions {
  const value = useContext(ActiveCallActionsContext);
  if (!value) {
    throw new Error('useActiveCall must be used inside <ActiveCallProvider>');
  }
  return value;
}

export function useActiveCallState(): ActiveCallState {
  const value = useContext(ActiveCallStateContext);
  if (!value) {
    throw new Error('useActiveCallState must be used inside <ActiveCallProvider>');
  }
  return value;
}
