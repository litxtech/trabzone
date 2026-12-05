import type { LatLng, MapCamera, MapPoint } from '../types';

export type MapFocus = { camera: MapCamera; nonce: number };

/**
 * Platformdan bağımsız harita yüzeyi sözleşmesi.
 *
 * iOS (Apple Maps), Android (Mapbox) ve web (statik Mapbox) uygulamaları bu
 * propları birebir uygular. Ekranlar hangi motorun çalıştığını bilmez.
 */
export type MapCanvasProps = {
  /** Harita ilk açıldığında kullanılacak kamera. */
  initialCamera: MapCamera;
  /** Programatik kamera hareketleri (arama sonucu, konumum, rota). */
  focus?: MapFocus | null;
  markers: MapPoint[];
  route?: LatLng[] | null;
  /** Çizilen arama alanı (kapalı polygon). */
  polygon?: LatLng[] | null;
  /** Isı haritası daireleri — anonim yoğunluk hücreleri. */
  heat?: { lat: number; lng: number; intensity: number }[] | null;
  /**
   * Aynı bölgede 3+ sosyal paylaşım: işaretlerin etrafında sıcak hale.
   * Isı katmanından bağımsız her zaman çizilir.
   */
  hotspots?: { lat: number; lng: number; intensity: number; radius?: number }[] | null;
  userLocation?: LatLng | null;
  /** Cihaz konum işaretinde mavi nokta yerine kullanıcı avatarı/isim baş harfi. */
  selfAvatar?: { url?: string | null; label?: string | null } | null;
  dark: boolean;
  /** Alt panelin kapladığı alan; kamera merkezi buna göre kaydırılır. */
  bottomInset?: number;
  interactive?: boolean;
  /**
   * Kart içi küçük önizleme. Etkileşim kapatılır, harita üstü kontrol ve
   * bilgi katmanları gizlenir; dokunma çağrı ekranına bırakılır.
   */
  preview?: boolean;
  onMarkerPress: (point: MapPoint) => void;
  onCameraChange: (camera: MapCamera) => void;
  /** Haritaya kısa dokunuş (seçim temizleme gibi). */
  onMapPress?: (point: LatLng) => void;
  /**
   * Haritaya basılı tutma (~500 ms). Yanlışlıkla dokunmayla nokta bırakmayı
   * önlemek için pin bırakma bu olaya bağlanır.
   */
  onMapLongPress?: (point: LatLng) => void;
};
