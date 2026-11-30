/** Haber okuyucu sorgu anahtarları. Ön yükleme (`prefetch`) da aynı anahtarı kullanır. */
export const newsReaderKeys = {
  detail: (postId: string) => ['news', 'detail', postId] as const,
  related: (postId: string) => ['news', 'related', postId] as const,
  notifications: ['news', 'notifications'] as const,
  publicList: (citySlug: string) => ['news', 'public-list', citySlug] as const,
};
