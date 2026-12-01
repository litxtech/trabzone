// Anket yönetim ekranlarının (web admin + mobil maç sayfası) paylaştığı
// durum etiketleri ve geçiş tanımları. Sunucu tarafındaki geçiş kuralları
// sports_poll_transition_allowed ile aynıdır; burada yalnızca gösterim için
// hangi aksiyonların sunulacağı belirlenir.

export type PollUiAction = {
  key: string;
  label: string;
  action:
    | 'close' | 'disable' | 'activate'
    | 'end' | 'pause' | 'resume' | 'unhide' | 'hide' | 'cancel' | 'delete_request';
  destructive?: boolean;
};

export const POLL_STATUS_META: Record<string, { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' }> = {
  draft: { label: 'Taslak', tone: 'neutral' },
  scheduled: { label: 'Planlandı', tone: 'neutral' },
  active: { label: 'Aktif', tone: 'success' },
  paused: { label: 'Duraklatıldı', tone: 'warning' },
  completed: { label: 'Tamamlandı', tone: 'success' },
  hidden: { label: 'Gizli', tone: 'danger' },
  cancelled: { label: 'İptal', tone: 'neutral' },
  deletion_requested: { label: 'Silme talebi', tone: 'warning' },
  deleted: { label: 'Silindi', tone: 'danger' },
  closed: { label: 'Tamamlandı', tone: 'success' },
  disabled: { label: 'Gizli', tone: 'danger' },
};

export const POLL_ACTION_COPY: Record<string, { title: string; description?: string }> = {
  end: { title: 'Anket erken bitirilsin mi?', description: 'Mevcut oylar kesinleşir, sonuçlar arşive kaydedilir; durum completed olur.' },
  pause: { title: 'Anket duraklatılsın mı?', description: 'Yeni oy kabul edilmez; kalan süre korunur, sayaç işlemez.' },
  resume: { title: 'Anket yeniden açılsın mı?', description: 'Kalan süre kaldığı yerden devam eder.' },
  hide: { title: 'Anket yayından kaldırılsın mı?', description: 'Feed ve maç sayfasından gizlenir; oylar, yorumlar ve sonuçlar silinmez.' },
  unhide: { title: 'Anket yeniden yayınlansın mı?', description: 'Anket tekrar görünür olur.' },
  cancel: { title: 'Anket iptal edilsin mi?', description: 'Kazanan açıklanmaz; sonuçlar iptal edilmiş olarak saklanır.' },
  delete_request: { title: 'Anket için silme talebi gönderilsin mi?', description: 'Talep merkez yönetimi onayına gider; anket hemen silinmez.' },
  activate: { title: 'Taslak anket yayınlansın mı?' },
};

export function pollUiActions(status: string): PollUiAction[] {
  const del: PollUiAction = { key: 'delete_request', label: 'Silme talebi', action: 'delete_request', destructive: true };
  switch (status) {
    case 'active':
      return [
        { key: 'end', label: 'Erken bitir', action: 'end', destructive: true },
        { key: 'pause', label: 'Duraklat', action: 'pause' },
        { key: 'hide', label: 'Yayından kaldır', action: 'hide', destructive: true },
        { key: 'cancel', label: 'İptal et', action: 'cancel', destructive: true },
        del,
      ];
    case 'paused':
      return [
        { key: 'resume', label: 'Yeniden aç', action: 'resume' },
        { key: 'end', label: 'Erken bitir', action: 'end', destructive: true },
        { key: 'hide', label: 'Yayından kaldır', action: 'hide', destructive: true },
        { key: 'cancel', label: 'İptal et', action: 'cancel', destructive: true },
        del,
      ];
    case 'completed':
      return [
        { key: 'hide', label: 'Yayından kaldır', action: 'hide', destructive: true },
        del,
      ];
    case 'hidden':
      return [
        { key: 'unhide', label: 'Yeniden yayınla', action: 'unhide' },
        del,
      ];
    case 'cancelled':
      return [del];
    case 'draft':
      return [
        { key: 'activate', label: 'Yayınla', action: 'activate' },
        del,
      ];
    default:
      return [];
  }
}
