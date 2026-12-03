/**
 * Uygulama içi moderasyon hedefi. `ownerId` verilirse içerik işlemlerinin
 * yanında sahibine yönelik hesap yaptırımları da listelenir.
 */
export type ModerationTarget = {
  kind:
    | 'post'
    | 'reel'
    | 'story'
    | 'comment'
    | 'listing'
    | 'real_estate'
    | 'ride_offer'
    | 'live_stream'
    | 'user';
  id: string;
  /** Menü başlığında gösterilen kısa etiket (gönderi metni, ilan adı vb.) */
  label?: string | null;
  ownerId?: string | null;
  ownerName?: string | null;
};
