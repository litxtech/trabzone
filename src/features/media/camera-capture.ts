import type { PickedAsset } from './media-picker';

/**
 * Story kamerasi ile composer arasindaki kopru.
 *
 * `/compose/story-camera?target=post` acildiginda cekilen medya hikaye
 * akisina degil, bekleyen bu promise'e yazilir; cekim ekrani kapaninca
 * (veya iptal edilince) null ile cozulur. Router parametreleriyle geri
 * donus mumkun olmadigi icin kucuk bir modul-seviyesi resolver kullanilir.
 */
let pending: ((asset: PickedAsset | null) => void) | null = null;

/** Yeni bir kamera yakalama istegi baslatir; medya veya null ile cozulur. */
export function captureWithCamera(): Promise<PickedAsset | null> {
  // Askida kalan onceki istek varsa once onu kapat: baska bir kamera
  // oturumu actigimizda eski promise sonsuza dek beklemesin.
  pending?.(null);
  return new Promise((resolve) => {
    pending = resolve;
  });
}

/** Bekleyen istegi sonuclandirir; ikinci cagri etkisizdir. */
export function settleCameraCapture(asset: PickedAsset | null) {
  const resolve = pending;
  pending = null;
  resolve?.(asset);
}
