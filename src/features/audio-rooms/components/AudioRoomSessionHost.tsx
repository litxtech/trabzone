import { useEffect, useRef } from 'react';

import { AudioRoomMedia } from '@/features/audio-rooms/components/AudioRoomMedia';
import type { AudioRoomMediaHandle } from '@/features/audio-rooms/components/audio-media-types';
import { audioRoomHeartbeat } from '@/features/audio-rooms/services/audio-room-service';
import { supabase } from '@/services/supabase/client';
import {
  audioRoomMediaHandle,
  useAudioRoomSessionStore,
} from '@/features/audio-rooms/session-store';

/**
 * Ses odası LiveKit oturumunun global host'u. `(app)/_layout` seviyesinde
 * monte edilir; oda ekranından çıkılsa bile (mini player modu) ses
 * bağlantısı kopmaz. Oda ekranı yalnızca UI'dır — medya burada yaşar.
 *
 * Görevleri:
 *  - Aktif oturum varken AudioRoomMedia'yı canlı tutmak.
 *  - 20sn'de bir heartbeat (liderlik devri için; ekran açık/kapalı fark etmez).
 *  - Oda 'ended' olursa oturumu kapatmak (realtime room satırı).
 */
export function AudioRoomSessionHost() {
  const session = useAudioRoomSessionStore((state) => state.session);
  const updateMedia = useAudioRoomSessionStore((state) => state.updateMedia);
  const deactivate = useAudioRoomSessionStore((state) => state.deactivate);
  const mediaRef = useRef<AudioRoomMediaHandle>(null);

  // İmperatif handle'ı store'a bağla (mini player / oda ekranı kullanır).
  useEffect(() => {
    audioRoomMediaHandle.current = mediaRef.current;
    return () => {
      audioRoomMediaHandle.current = null;
    };
  }, []);

  // Kalp atışı: oturum aktifken ekran durumundan bağımsız çalışır.
  const roomId = session?.roomId ?? null;
  useEffect(() => {
    if (!roomId) {
      return;
    }
    const handle = setInterval(() => {
      void audioRoomHeartbeat(roomId);
    }, 20_000);
    return () => clearInterval(handle);
  }, [roomId]);

  // Oda kapanırsa (sahip bitirir / failover) mini player'ı da kaldır.
  // Üyelik satırı 'left' olur ve state RPC'si çalışmaz; room satırının
  // kendisi dinlenir.
  useEffect(() => {
    if (!roomId) {
      return;
    }
    const channel = supabase
      .channel(`audio-room-session-watch:${roomId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'audio_rooms',
          filter: `id=eq.${roomId}`,
        },
        (payload) => {
          const status = (payload.new as { status?: string } | null)?.status;
          if (status && status !== 'live') {
            deactivate();
          }
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [roomId, deactivate]);

  if (!session) {
    return null;
  }

  return (
    <AudioRoomMedia
      ref={mediaRef}
      // Token değişimi (koltuk değişimi vb.) yeni yayın izinlerini
      // gerektirdiğinden medya katmanı yeniden kurulur.
      key={`${session.roomId}:${session.token}`}
      serverUrl={session.serverUrl}
      token={session.token}
      canPublish={session.canPublish}
      initialMicMuted={session.micMuted}
      onStateChange={updateMedia}
    />
  );
}
