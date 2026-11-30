import type { CapitalStatus, HistoryPeriod } from './types';

/** Harita ve atlas ekranındaki dönem filtre çipleri (sıra = kronolojik akış değil, tematik). */
export const HISTORY_PERIODS: HistoryPeriod[] = [
  { key: 'eski', label: 'Eski Türk devletleri' },
  { key: 'gokturk', label: 'Göktürk dönemi' },
  { key: 'uygur', label: 'Uygur dönemi' },
  { key: 'karakhanli', label: 'Karahanlı dönemi' },
  { key: 'selcuklu', label: 'Selçuklu dönemi' },
  { key: 'mogol', label: 'Moğol ve İlhanlı' },
  { key: 'timur', label: 'Timur dönemi' },
  { key: 'osmanli', label: 'Osmanlı dönemi' },
  { key: 'hanliklar', label: 'Türk hanlıkları' },
];

export const HISTORY_PERIOD_LABEL: Record<string, string> = Object.fromEntries(
  HISTORY_PERIODS.map((period) => [period.key, period.label]),
);

export const CAPITAL_STATUS_LABEL: Record<CapitalStatus, string> = {
  capital: 'Tarihî başkent',
  seat: 'Dönemsel / alternatif başkent',
  center: 'Önemli yönetim merkezi',
};

export const CAPITAL_STATUS_TONE: Record<CapitalStatus, 'warning' | 'info' | 'accent'> = {
  capital: 'warning',
  seat: 'info',
  center: 'accent',
};

/** Altın vurgu — tarihî işaretlerde tema bağımsız sabit renk. */
export const HISTORY_GOLD = '#F5B301';
export const HISTORY_GOLD_DEEP = '#B8860B';
export const HISTORY_INK = '#101A2E';
