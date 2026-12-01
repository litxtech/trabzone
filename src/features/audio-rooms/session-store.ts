import { create } from 'zustand';

import {
  INITIAL_AUDIO_ROOM_MEDIA_STATE,
  type AudioRoomMediaHandle,
  type AudioRoomMediaState,
} from '@/features/audio-rooms/components/audio-media-types';
import { leaveAudioRoom } from '@/features/audio-rooms/services/audio-room-service';

/**
 * Odadaki imperative media handle'ı (mikrofon, ses kalitesi, disconnect).
 * `AudioRoomSessionHost` her render'da günceller; mini player ve oda ekranı
 * buradan çağırır. Oda ekranıUnmount olunca bağlantı kopmaz — host
 * `(app)/_layout` seviyesinde yaşar.
 */
export const audioRoomMediaHandle: { current: AudioRoomMediaHandle | null } = {
  current: null,
};

export type AudioRoomSessionInfo = {
  roomId: string;
  title: string;
  ownerName: string;
  ownerAvatarPath: string | null;
  serverUrl: string;
  token: string;
  canPublish: boolean;
  micMuted: boolean;
};

type AudioRoomSessionState = {
  /** Aktif odadaki LiveKit oturumu; null ise mini player da çizilmez. */
  session: AudioRoomSessionInfo | null;
  /** Host'un raporladığı canlı medya durumu (katılımcılar, mikrofon). */
  media: AudioRoomMediaState;
  activate: (info: AudioRoomSessionInfo) => void;
  deactivate: () => void;
  updateMedia: (media: AudioRoomMediaState) => void;
};

/**
 * Ses odası oturum store'u: LiveKit bağlantısı ekran yaşamından bağımsız
 * tutulur. Odadan "geri" dönüldüğünde üyelik ve bağlantı sürer; küçük
 * player (AudioRoomMiniPlayer) uygulama genelinde gezinirken görünür.
 * Gerçek ayrılma `deactivate` + `leaveAudioRoom` ile yapılır.
 */
export const useAudioRoomSessionStore = create<AudioRoomSessionState>()((set, get) => ({
  session: null,
  media: INITIAL_AUDIO_ROOM_MEDIA_STATE,

  activate: (info) => {
    const current = get().session;
    if (current && current.roomId !== info.roomId) {
      // Tek oda kuralı: başka odaya geçişte eskisi sunucuda zaten kapanmıştır
      // (join → leave_others); burada yalnızca medya bağlantısını kes.
      void audioRoomMediaHandle.current?.disconnect();
      void leaveAudioRoom(current.roomId);
    }
    // Aynı oda + aynı token ile tekrar activate (başlık güncellemesi vb.)
    // medya durumunu sıfırlamasın; yalnızca bağlantı değişiminde resetlenir.
    const sameConnection =
      current !== null && current.roomId === info.roomId && current.token === info.token;
    set({
      session: { ...info },
      media: sameConnection ? get().media : INITIAL_AUDIO_ROOM_MEDIA_STATE,
    });
  },

  deactivate: () => {
    void audioRoomMediaHandle.current?.disconnect();
    set({ session: null, media: INITIAL_AUDIO_ROOM_MEDIA_STATE });
  },

  updateMedia: (media) => {
    if (get().session) {
      set({ media });
    }
  },
}));
