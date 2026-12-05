/** KONSEY — akış içi tek canlı topluluk için paylaşılan tipler. */

export type KonseyMember = {
  user_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified: boolean | null;
  joined_at: string;
  /** Şu an söz hakkı (basılı tut & konuş) açık mı? Rail animasyonu buna bağlanır. */
  speaking: boolean;
  /**
   * Kalp atışı taze mi? Üyelik kalıcıdır (manuel çıkışa kadar); uygulama
   * arka planda kalan üye listede "baygın" (sönük) görünür, söz/kuyruk
   * tutamaz. `undefined` gelirse aktif sayılır (geriye uyumluluk).
   */
  active?: boolean;
  /**
   * Sözün verilme zamanı (speaking=true iken dolu). En erken söz alan
   * "birincil konuşmacı" sayılır — istemci onu tam ses, diğerlerini
   * kısık çalar (ducking).
   */
  floor_granted_at: string | null;
};

/** konsey-token edge function'ının döndürdüğü erişim paketi. */
export type KonseyAccess = {
  token: string;
  url: string;
  room: string;
  identity: string;
  /** 'speak' banı olan üye dinleyebilir ama mikrofon yayınlayamaz. */
  canPublish: boolean;
  expiresIn: number;
};

export type KonseyFloorStatus = 'idle' | 'queued' | 'granted';

/** konsey-mod edge function'ının desteklediği yetkili işlemler. */
export type KonseyModAction =
  | 'cut_speech'
  | 'ban_speak'
  | 'unban_speak'
  | 'kick'
  | 'ban_join'
  | 'unban_join';

export type KonseyReportCategory =
  | 'inappropriate'
  | 'harassment'
  | 'hate'
  | 'violence'
  | 'sexual'
  | 'spam'
  | 'copyright'
  | 'other';

/** Kısa ekran üstü bilgilendirme kartı (KonseyHost gösterir). */
export type KonseyNotice = {
  id: number;
  text: string;
  tone: 'success' | 'info' | 'error';
};

export function konseyDisplayName(member: {
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
}): string {
  const full = `${member.first_name ?? ''} ${member.last_name ?? ''}`.trim();
  return full || member.username || 'Kullanıcı';
}
