/**
 * Dev-yalnız render sayacı. `trackRender(id)` her bileşen render'ında
 * çağrılır; 10 sn'lik pencerede artışları console'a basar. Metro/logcat
 * üzerinden "odak değişimi → kaç render" sorusunun ölçülmesini sağlar.
 *
 * `__DEV__` dışında tüm çağrılar no-op'tur; üretim build'ine hiçbir
 * kod girmez (import sonrası ağaç titremesi de olmaz — fonksiyonlar
 * boş gövdeli erken return ile korunur).
 */

const counts = new Map<string, number>();
let reporterStarted = false;

function ensureReporter() {
  if (reporterStarted) {
    return;
  }
  reporterStarted = true;
  let last = new Map<string, number>();
  setInterval(() => {
    const parts: string[] = [];
    let total = 0;
    for (const [id, n] of counts) {
      const delta = n - (last.get(id) ?? 0);
      if (delta > 0) {
        parts.push(`${id}×${delta}`);
        total += delta;
      }
    }
    last = new Map(counts);
    if (total > 0) {
      // Tek satır: logcat'te kolay süzülür, çok sayıda id kesilmez.
      console.log(`[renders +${total}]`, parts.join(' '));
    }
  }, 10_000);
}

export function trackRender(id: string): void {
  if (!__DEV__) {
    return;
  }
  counts.set(id, (counts.get(id) ?? 0) + 1);
  ensureReporter();
}

/** Test/diagnostik: tüm sayaçları sıfırlar. */
export function resetRenderCounts(): void {
  counts.clear();
}
