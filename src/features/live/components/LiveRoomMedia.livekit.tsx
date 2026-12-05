import { setupLiveKitGlobals } from '@/utils/livekit-globals';
import {
  AndroidAudioTypePresets,
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
} from '@livekit/react-native';
import type { AndroidAudioTypeOptions } from '@livekit/react-native';
import { Room, Track } from 'livekit-client';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useState,
} from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import {
  INITIAL_LIVE_MEDIA_STATE,
  type LiveMediaHandle,
  type LiveMediaProps,
  type LiveMediaState,
} from './live-media-types';

// WebRTC köprüsü LiveKit'e bağlanmadan önce kurulmalı (modül yüklenirken bir kez).
setupLiveKitGlobals();

type Facing = 'user' | 'environment';

/** Izgara hücre boyutu: 1 tam, 2 yarım, 3 → 1 büyük + 2 küçük, 4 → 2x2. */
function gridCellStyle(index: number, total: number) {
  if (total <= 1) {
    return { width: '100%' as const, height: '100%' as const };
  }
  if (total === 2) {
    return { width: '50%' as const, height: '100%' as const };
  }
  if (total === 3) {
    return index === 0
      ? { width: '66.6%' as const, height: '100%' as const }
      : { width: '33.3%' as const, height: '50%' as const };
  }
  return { width: '50%' as const, height: '50%' as const };
}

/**
 * Gerçek native canlı yayın katmanı: `@livekit/react-native` + native WebRTC.
 *
 * Bu dosya **doğrudan** import edilmez; `LiveRoomMedia.native.tsx` içindeki
 * korumalı `require` üzerinden, native modülün varlığı doğrulandıktan sonra
 * yüklenir (Expo Go / web'de bundle çökmesin diye).
 */
export const LiveRoomMedia = forwardRef<LiveMediaHandle, LiveMediaProps>(function LiveRoomMedia(
  { serverUrl, token, role, muted = false, onStateChange },
  ref,
) {
  const handleState = useCallback(
    (next: LiveMediaState) => {
      onStateChange(next);
    },
    [onStateChange],
  );

  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [facing, setFacing] = useState<Facing>('user');
  // Ses oturumu LiveKitRoom'dan ÖNCE kurulmalı (SDK dokümanı: configureAudio
  // connect'ten önce çağrılmalı). Unmuted için oturum hazır olana dek
  // LiveKitRoom mount edilmez; sessiz önizlemede bekleme yok.
  const [audioReady, setAudioReady] = useState(muted);

  const isPublisher = role !== 'viewer';

  // LiveKitRoom, onError kimliği değişince yeniden connect çağırır; sabit tutulur.
  // Yeniden bağlanma başarılı olunca geçici kopma hatasını temizle ki
  // ekranda bayat kırmızı uyarı kalmasın.
  const handleConnected = useCallback(() => {
    setConnected(true);
    setError(null);
  }, []);
  const handleDisconnected = useCallback(() => setConnected(false), []);
  const handleError = useCallback((mediaError: Error) => setError(mediaError.message), []);

  const room = useMemo(
    () =>
      new Room({
        adaptiveStream: { pixelDensity: 'screen' },
        dynacast: true,
      }),
    [],
  );

  // `manageAudioFocus:false`: Android'de müzik/harita gibi başka bir uygulama
  // ses odağını aldığında LiveKit playout'u durmaz — TikTok/Instagram canlı
  // yayınındaki gibi yayın sesi kesilmez, iki ses birlikte çalar.
  // Yayıncıda communication (AEC + gürültü bastırma), izleyicide media
  // kullanım tipi korunur.
  const audioTypeOptions = useMemo<AndroidAudioTypeOptions>(
    () =>
      isPublisher
        ? { ...AndroidAudioTypePresets.communication, manageAudioFocus: false }
        : { ...AndroidAudioTypePresets.media, manageAudioFocus: false },
    [isPublisher],
  );

  // Hoparlör yönlendirmesi ve ses oturumu bağlantıdan önce açılır.
  // Sessiz önizlemede (feed kartı) ses oturumu hiç açılmaz.
  useEffect(() => {
    if (muted) {
      return;
    }
    let cancelled = false;
    void (async () => {
      await AudioSession.configureAudio({ android: { audioTypeOptions } }).catch(
        () => undefined,
      );
      await AudioSession.startAudioSession().catch(() => undefined);
      if (!cancelled) {
        setAudioReady(true);
      }
    })();
    return () => {
      cancelled = true;
      void AudioSession.stopAudioSession().catch(() => undefined);
    };
  }, [muted, audioTypeOptions]);

  // Uygulama arka plana alınıp geri gelince Android ses motoru durmuş
  // olabilir; oturumu yeniden başlat ki yayın sesi geri gelsin.
  useEffect(() => {
    if (muted) {
      return;
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        return;
      }
      void (async () => {
        await AudioSession.configureAudio({ android: { audioTypeOptions } }).catch(
          () => undefined,
        );
        await AudioSession.startAudioSession().catch(() => undefined);
      })();
    });
    return () => subscription.remove();
  }, [muted, audioTypeOptions]);

  useImperativeHandle(
    ref,
    () => ({
      setMicrophoneEnabled: async (enabled: boolean) => {
        await room.localParticipant.setMicrophoneEnabled(enabled);
      },
      setCameraEnabled: async (enabled: boolean) => {
        await room.localParticipant.setCameraEnabled(enabled);
      },
      switchCamera: async () => {
        if (!isPublisher) {
          return;
        }
        const next: Facing = facing === 'user' ? 'environment' : 'user';
        const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
        try {
          await publication?.videoTrack?.restartTrack({ facingMode: next });
          setFacing(next);
        } catch {
          // Bazı cihazlarda restartTrack desteklenmez; sessizce yoksay.
        }
      },
      disconnect: async () => {
        await room.disconnect();
      },
    }),
    [room, isPublisher, facing],
  );

  if (!audioReady) {
    return null;
  }

  return (
    <LiveKitRoom
      room={room}
      serverUrl={serverUrl}
      token={token}
      connect
      // Yalnızca yayıncılar mikrofon yayınlar; izleyici token'ı canPublish
      // vermez, audio=true publish denemesi izin/hata üretir.
      audio={isPublisher}
      video={isPublisher}
      onConnected={handleConnected}
      onDisconnected={handleDisconnected}
      onError={handleError}
    >
      <LiveStage
        role={role}
        muted={muted}
        facing={facing}
        connected={connected}
        error={error}
        onStateChange={handleState}
      />
    </LiveKitRoom>
  );
});

function LiveStage({
  role,
  muted,
  facing,
  connected,
  error,
  onStateChange,
}: {
  role: LiveMediaProps['role'];
  muted: boolean;
  facing: Facing;
  connected: boolean;
  error: string | null;
  onStateChange: (state: LiveMediaState) => void;
}) {
  const room = useRoomContext();
  const participants = useParticipants();
  const { isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const cameraTracks = useTracks([Track.Source.Camera]);

  // Susturulmuş kameralar son kareyi dondurmasın diye yalnızca etkin izler.
  const activeCameraTracks = cameraTracks.filter(
    (track) => isTrackReference(track) && !track.publication.isMuted,
  );

  const localIdentity = room.localParticipant.identity;
  const local = activeCameraTracks.find(
    (track) => isTrackReference(track) && track.participant.identity === localIdentity,
  );
  const remotes = activeCameraTracks.filter(
    (track) => isTrackReference(track) && track.participant.identity !== localIdentity,
  );

  // Kamera açık kimlikler → katılımcı listesinde hasVideo bayrağı için.
  const videoIdentities = new Set(
    activeCameraTracks
      .filter((track) => isTrackReference(track))
      .map((track) => track.participant.identity),
  );
  // Her render'da yeni dizi/Set üretildiği için effect'e kararlı bir anahtar verilir.
  const videoKey = [...videoIdentities].sort().join('|');

  const hostCameraEnabled = remotes.length > 0;
  const isPublisher = role !== 'viewer';
  const hasRemoteVideo = remotes.length > 0;
  // Yayıncı tek başınayken kendi kamerası tam ekran; konuk varken PiP.
  const localFullscreen = isPublisher && !hasRemoteVideo;

  // Sessiz önizleme: uzaktaki ses izleri hiç abone edilmez.
  useEffect(() => {
    if (!muted) {
      return;
    }
    for (const participant of participants) {
      const publication = participant.getTrackPublication(Track.Source.Microphone);
      if (publication && 'setSubscribed' in publication) {
        publication.setSubscribed(false);
      }
    }
  }, [muted, participants]);

  useEffect(() => {
    onStateChange({
      ...INITIAL_LIVE_MEDIA_STATE,
      connected,
      micEnabled: isMicrophoneEnabled,
      cameraEnabled: isCameraEnabled,
      remoteCount: participants.length,
      hostCameraEnabled: role === 'viewer' ? hostCameraEnabled : participants.length > 0,
      participants: participants.map((participant) => {
        const camera = participant.getTrackPublication(Track.Source.Camera);
        const microphone = participant.getTrackPublication(Track.Source.Microphone);
        return {
          identity: participant.identity,
          name: participant.name || participant.identity,
          hasVideo: videoIdentities.has(participant.identity),
          micMuted: microphone ? microphone.isMuted : undefined,
          camMuted: camera ? camera.isMuted : undefined,
        };
      }),
      error,
    });
    // videoIdentities her render'da yeniden kurulur; listedeki kimlikler
    // activeCameraTracks'e bağlı olduğu için participants yeterli tetikleyici.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    connected,
    isMicrophoneEnabled,
    isCameraEnabled,
    participants,
    videoKey,
    hostCameraEnabled,
    role,
    error,
    onStateChange,
  ]);

  return (
    <View style={styles.stage} pointerEvents="none">
      {/* Uzak kameralar: 1/2/3/4 kişilik izgarada. */}
      <View style={styles.grid} pointerEvents="none">
        {remotes.map((track, index) =>
          isTrackReference(track) ? (
            <View
              key={track.participant.identity}
              style={[styles.cell, gridCellStyle(index, remotes.length)]}
            >
              <VideoTrack trackRef={track} style={styles.cellVideo} objectFit="cover" />
            </View>
          ) : null,
        )}
      </View>
      {isPublisher && local && isTrackReference(local) ? (
        <VideoTrack
          trackRef={local}
          style={localFullscreen ? styles.full : styles.pip}
          objectFit="cover"
          mirror={facing === 'user' && localFullscreen}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  grid: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  cell: {
    overflow: 'hidden',
    backgroundColor: '#141B2E',
  },
  cellVideo: { width: '100%', height: '100%' },
  full: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  pip: {
    position: 'absolute',
    right: 16,
    bottom: 96,
    width: 112,
    height: 160,
    borderRadius: 16,
    overflow: 'hidden',
  },
});
