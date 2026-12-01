/** Ses odası medya katmanının paylaşılan tipleri (native + web). */

export type AudioRoomMediaSeat = 'owner' | 'cohost' | 'speaker' | 'listener';

/** Odadaki bir ses katılımcısı. */
export type AudioRoomMediaParticipant = {
  /** Kullanıcı id'si (LiveKit identity). */
  identity: string;
  /** Token'daki görünen ad. */
  name: string;
  /** Mikrofon izi yayınlıyor ve susturulmamış mı? */
  micMuted?: boolean;
  /** Şu an konuşuyor mu? (ActiveSpeakersChanged) */
  speaking?: boolean;
};

export type AudioRoomMediaState = {
  /** Sunucuya bağlantı kuruldu mu? */
  connected: boolean;
  /** Mikrofon yayında mı? (yalnızca yayıncılar için anlamlı) */
  micEnabled: boolean;
  /** Odadaki tüm katılımcılar (yerel dahil — sahne eşlemesi için). */
  participants: AudioRoomMediaParticipant[];
  error: string | null;
};

export type AudioRoomMediaHandle = {
  setMicrophoneEnabled: (enabled: boolean) => Promise<void>;
  /** 'standard' → speech preset, 'high' → yüksek bitrate preset.
   *  Yalnızca yayıncılarda anlamlı; mikrofonsuz kullanıcıda no-op. */
  setAudioQuality: (quality: 'standard' | 'high') => Promise<void>;
  disconnect: () => Promise<void>;
};

export type AudioRoomMediaProps = {
  serverUrl: string;
  token: string;
  /** canPublish: sahnedeki (owner/cohost/speaker) kullanıcılar true. */
  canPublish: boolean;
  /** DB'deki başlangıç mikrofon durumu (yeni konuşmacılar kapalı başlar). */
  initialMicMuted?: boolean;
  onStateChange: (state: AudioRoomMediaState) => void;
};

export const INITIAL_AUDIO_ROOM_MEDIA_STATE: AudioRoomMediaState = {
  connected: false,
  micEnabled: false,
  participants: [],
  error: null,
};
