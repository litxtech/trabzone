/**
 * Mekân kartlarına kimliğe göre sabit, canlı gradyan atar.
 *
 * Aynı mekân her render'da aynı rengi alır (liste kaydırınca renk
 * değişmez); farklı mekânlar palet boyunca dağılır. "Ben Buradayım"
 * ekranındaki seçim/keşif kartları ve Canlı Mekânlar listesi kullanır.
 */
export const VENUE_GRADIENTS: readonly (readonly [string, string])[] = [
  ['#6284FF', '#8057F4'],
  ['#0EA5E9', '#16A34A'],
  ['#F59E0B', '#E5484D'],
  ['#8057F4', '#FF6B70'],
  ['#06B6D4', '#6366F1'],
];

export function venueGradient(key: string): readonly [string, string] {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) | 0;
  }
  return VENUE_GRADIENTS[Math.abs(hash) % VENUE_GRADIENTS.length] ?? VENUE_GRADIENTS[0]!;
}
