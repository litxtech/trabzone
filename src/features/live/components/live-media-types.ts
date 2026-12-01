/** Canlı yayın medya katmanının paylaşılan tipleri (native + web). */

export type LiveMediaRole = 'host' | 'guest' | 'viewer';

/** Odadaki bir katılımcı (host, konuk veya izleyici). */
export type LiveParticipant = {
  /** Kullanıcı id'si (LiveKit identity). */
  identity: string;
  /** Token'daki görünen ad. */
  name: string;
  /** Kamera izi yayınlıyor mu? Konuk (yayıncı) ayırt etmek için. */
  hasVideo?: boolean;
  /** Mikrofon/kamera izleri sunucu tarafından susturulmuş mu? */
  micMuted?: boolean;
  camMuted?: boolean;
};

export type LiveMediaState = {
  /** Sunucuya bağlantı kuruldu mu? */
  connected: boolean;
  /** Yalnızca host için anlamlı: mikrofon yayında mı? */
  micEnabled: boolean;
  /** Yalnızca host için anlamlı: kamera yayında mı? */
  cameraEnabled: boolean;
  /** Odadaki uzak katılımcı sayısı (viewer için host dahil). */
  remoteCount: number;
  /** Viewer için: uzaktaki ilk kamera izi etkin mi? */
  hostCameraEnabled: boolean;
  /** Odadaki tüm katılımcılar (yerel dahil değil — remoteParticipants). */
  participants: LiveParticipant[];
  error: string | null;
};

export type LiveMediaHandle = {
  setMicrophoneEnabled: (enabled: boolean) => Promise<void>;
  setCameraEnabled: (enabled: boolean) => Promise<void>;
  /** Host kamerasını ön/arka arasında değiştirir. */
  switchCamera: () => Promise<void>;
  disconnect: () => Promise<void>;
};

export type LiveMediaProps = {
  serverUrl: string;
  token: string;
  role: LiveMediaRole;
  /**
   * Sessiz önizleme (feed kartı): uzaktaki ses izleri abone edilmez,
   * ses oturumu açılmaz. Yalnızca `viewer` rolüyle anlamlıdır.
   */
  muted?: boolean;
  onStateChange: (state: LiveMediaState) => void;
};

export const INITIAL_LIVE_MEDIA_STATE: LiveMediaState = {
  connected: false,
  micEnabled: true,
  cameraEnabled: true,
  remoteCount: 0,
  hostCameraEnabled: false,
  participants: [],
  error: null,
};
