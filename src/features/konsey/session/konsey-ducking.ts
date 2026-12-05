/**
 * KONSEY konuşan önceliği (ducking) — saf, yan etkisiz mantık.
 *
 * Kural: aynı anda az sayıda kişi konuşuyorsa EN ERKEN söz alan tam ses,
 * diğerleri kısık çalar; ilk konuşan bırakınca sıradaki tam sese döner.
 * Çok kalabalık anda (eşik üstü) tek kişiyi öne çıkarmak adaletsizdir —
 * kural kapanır, herkes eşit duyulur.
 *
 * Bu modül bilinçli olarak bağımsız tutulur (import yok) — oturum
 * katmanının realtime verisiyle beslenir ve doğrudan test edilebilir.
 */

/** Bu sayıdan fazla eşzamanlı konuşmacıda ducking kapanır — herkes eşit duyulur. */
export const KONSEY_DUCK_MAX_SPEAKERS = 5;

/**
 * Senkron yarışı koruması: realtime INSERT'in üye listesine yansımasından
 * önce gelen bir fetch "konuşmuyor" derse taze kayıt düşürülmesin.
 */
export const RECENT_EVENT_MS = 3000;

export type FloorEntry = {
  /** Sözün verilme zamanı (ISO) — sıralama anahtarı. */
  grantedAt: string;
  /** Kaydın son doğrulandığı yerel zaman (ms) — reconcile yarışı için. */
  seenAt: number;
};

/** Üye listesinden türetilen minimal satır (KonseyMember'ın ihtiyacı kadar). */
export type SpeakerRow = {
  user_id: string;
  speaking: boolean;
  floor_granted_at: string | null;
};

/**
 * Birincil konuşmacı: en erken `grantedAt`'a sahip söz sahibi.
 * Konuşan yoksa veya sayı eşiği aşıyorsa null — ducking uygulanmaz.
 */
export function computePrimarySpeaker(
  floors: ReadonlyMap<string, FloorEntry>,
  maxSpeakers = KONSEY_DUCK_MAX_SPEAKERS,
): string | null {
  if (floors.size === 0 || floors.size > maxSpeakers) {
    return null;
  }
  let primary: string | null = null;
  let earliest = '';
  for (const [userId, entry] of floors) {
    if (!primary || entry.grantedAt < earliest) {
      primary = userId;
      earliest = entry.grantedAt;
    }
  }
  return primary;
}

/** Bir katılımcının uygulanacak çalma seviyesi (0–1). */
export function computeSpeakerVolume(
  identity: string,
  primary: string | null,
  prefs: { duckEnabled: boolean; duckLevel: number; masterVolume: number },
): number {
  const duck =
    prefs.duckEnabled && primary !== null && identity !== primary ? prefs.duckLevel : 1;
  const master = Math.min(1, Math.max(0, prefs.masterVolume));
  return master * duck;
}

/**
 * Üye listesiyle söz tablosunu uzlaştırır.
 *
 * Realtime olaylar haritayı anında günceller; üye fetch'leri ise sunucu
 * gerçeğiyle düzeltir (baygın üyenin arta kalan floor satırı, kaçırılmış
 * DELETE olayı, kanal kopmasındaki hayalet kayıtlar). Taze olayla eklenen
 * kayıtlar — fetch'in henüz görmediği gerçek sözler — grace penceresiyle
 * korunur; aksi halde her listede kısa ses titremeleri olurdu.
 */
export function reconcileFloorMap(
  floors: ReadonlyMap<string, FloorEntry>,
  members: readonly SpeakerRow[],
  now: number,
): Map<string, FloorEntry> {
  const next = new Map(floors);
  const memberIds = new Set<string>();
  for (const member of members) {
    memberIds.add(member.user_id);
    if (member.speaking && member.floor_granted_at) {
      const existing = next.get(member.user_id);
      next.set(member.user_id, {
        grantedAt: member.floor_granted_at,
        seenAt: existing?.seenAt ?? now,
      });
    }
  }
  for (const [userId, entry] of next) {
    if (now - entry.seenAt < RECENT_EVENT_MS) {
      continue;
    }
    // Üye ayrıldıysa floor satırı da silinir (konsey_leave); listede ama
    // konuşmuyor işaretli ise satır sunucuda artık geçerli değil.
    const member = members.find((item) => item.user_id === userId);
    if (!memberIds.has(userId) || !member?.speaking || !member.floor_granted_at) {
      next.delete(userId);
    }
  }
  return next;
}
