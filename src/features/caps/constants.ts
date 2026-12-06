import type { CapsZone } from './types';

/**
 * Dışa aktarılan caps PNG uzun kenarı. Görsel ve video caps'ler 720p
 * (uzun kenar 720px) yayınlanır — kartlarda 4'lü ızgarada da yeterlidir.
 */
export const CAPS_EXPORT_SIZE = 720;

/** Yazı sınırları — RPC tarafında da aynı limitler zorlanır. */
export const CAPS_TEXT_MAX = 160;
export const CAPS_CAPTION_MAX = 500;

/** Şablonda alan tanımlı değilse klasik caps düzeni kullanılır. */
export const CAPS_DEFAULT_ZONES: CapsZone[] = [
  { key: 'top', x: 0.06, y: 0.03, w: 0.88, h: 0.24 },
  { key: 'bottom', x: 0.06, y: 0.72, w: 0.88, h: 0.24 },
];

export const CAPS_SORTS = [
  { key: 'explore' as const, label: 'Keşfet' },
  { key: 'new' as const, label: 'Yeni' },
  { key: 'top' as const, label: 'Popüler' },
];

/** Editörde sunulan hazır yazı stilleri. */
export const CAPS_TEXT_PRESETS = [
  { key: 'classic', label: 'Klasik', fill: '#FFFFFF', stroke: '#000000' },
  { key: 'gold', label: 'Altın', fill: '#FFD34D', stroke: '#1B1B1B' },
  { key: 'accent', label: 'Vurgu', fill: '#7FD1FF', stroke: '#06283D' },
  { key: 'soft', label: 'Sade', fill: '#F5F7FF', stroke: 'rgba(0,0,0,0.55)' },
  { key: 'alert', label: 'Dikkat', fill: '#FF6B70', stroke: '#FFFFFF' },
] as const;

export type CapsTextPresetKey = (typeof CAPS_TEXT_PRESETS)[number]['key'];

export function capsZoneFor(zones: CapsZone[] | null | undefined, key: 'top' | 'bottom'): CapsZone {
  const found = zones?.find((zone) => zone.key === key);
  return found ?? CAPS_DEFAULT_ZONES.find((zone) => zone.key === key)!;
}
