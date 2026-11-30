import type { CallSession } from '@/features/messaging/services/messaging-service';

export const FINISHED_CALL_STATUSES: CallSession['status'][] = [
  'ended',
  'declined',
  'missed',
  'failed',
];

export function isCallFinished(status: CallSession['status'] | null | undefined): boolean {
  return Boolean(status && FINISHED_CALL_STATUSES.includes(status));
}

/** 00:42 biçiminde görüşme süresi. */
export function formatCallElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes.toString().padStart(2, '0')}:${rest.toString().padStart(2, '0')}`;
}

/** Geçmiş satırlarında okunabilir süre: "42 sn", "3 dk 5 sn", "1 sa 2 dk". */
export function formatCallDuration(seconds: number): string | null {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe <= 0) {
    return null;
  }
  if (safe < 60) {
    return `${safe} sn`;
  }
  const minutes = Math.floor(safe / 60);
  if (minutes < 60) {
    const rest = safe % 60;
    return rest > 0 ? `${minutes} dk ${rest} sn` : `${minutes} dk`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} sa ${rest} dk` : `${hours} sa`;
}
