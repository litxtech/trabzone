/**
 * AI editör makalesi → gönderi oluşturma ekranı geçişi.
 *
 * Metin modül düzeyinde tutulur: router parametresi yerine bellekte
 * taşınır, böylece uzun haber metinleri URL'ye sığmaz. Gönderi
 * paylaşıldığında makale `mark_published` ile ilişkilendirilebilir.
 */
export type ComposerPrefill = {
  text: string;
  articleId: string | null;
};

let pendingPrefill: ComposerPrefill | null = null;

export function setComposerPrefill(text: string, articleId: string | null = null): void {
  pendingPrefill = { text: text.slice(0, 4000), articleId };
}

/** Tüketmeden okur; bileşen mount'unda bir kez çağrılır. */
export function peekComposerPrefill(): ComposerPrefill | null {
  return pendingPrefill;
}

export function consumeComposerPrefill(): ComposerPrefill | null {
  const value = pendingPrefill;
  pendingPrefill = null;
  return value;
}
