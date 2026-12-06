export const POLL_STATE_META: Record<
  string,
  { label: string; tone: 'primary' | 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  draft: { label: 'Taslak', tone: 'neutral' },
  scheduled: { label: 'Planlandı', tone: 'primary' },
  active: { label: 'Aktif', tone: 'success' },
  paused: { label: 'Duraklatıldı', tone: 'warning' },
  closed: { label: 'Kapandı', tone: 'neutral' },
  cancelled: { label: 'İptal', tone: 'danger' },
};

export const POLL_VISIBILITY_OPTIONS: {
  key: 'always' | 'after_vote' | 'after_close';
  label: string;
}[] = [
  { key: 'always', label: 'Her zaman görünür' },
  { key: 'after_vote', label: 'Oy verince görünür' },
  { key: 'after_close', label: 'Kapanınca görünür' },
];

export const POLL_CLOSE_OPTIONS: { key: string; label: string; hours: number | null }[] = [
  { key: 'none', label: 'Süresiz', hours: null },
  { key: '24h', label: '24 saat', hours: 24 },
  { key: '3d', label: '3 gün', hours: 72 },
  { key: '7d', label: '7 gün', hours: 168 },
];
