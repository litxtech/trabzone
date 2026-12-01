import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  type TrackPublication,
} from 'livekit-client';
import {
  createElement,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import {
  type LiveMediaHandle,
  type LiveMediaProps,
  type LiveMediaState,
} from './live-media-types';

const isWeb = Platform.OS === 'web';

/** Izgara hücre boyutu: 1 tam, 2 yarım, 3 → 1 büyük + 2 küçük, 4 → 2x2. */
function gridCellStyle(index: number, total: number): object {
  if (total <= 1) {
    return { width: '100%', height: '100%' };
  }
  if (total === 2) {
    return { width: '50%', height: '100%' };
  }
  if (total === 3) {
    return index === 0
      ? { width: '66.6%', height: '100%' }
      : { width: '33.3%', height: '50%' };
  }
  return { width: '50%', height: '50%' };
}

/**
 * Web canlı yayın katmanı: `livekit-client` doğrudan kullanılır.
 * Uzak kameralar 1/2/3/4 kişilik izgarada çizilir; yayıncı (host/guest)
 * tek başınayken kendi kamerası tam ekran, konuk varken küçük pencere.
 * Ses ayrı <audio> öğeleriyle çalınır.
 */
export const LiveRoomMedia = forwardRef<LiveMediaHandle, LiveMediaProps>(function LiveRoomMedia(
  { serverUrl, token, role, muted = false, onStateChange },
  ref,
) {
  const stateCallback = useRef(onStateChange);
  useEffect(() => {
    stateCallback.current = onStateChange;
  }, [onStateChange]);

  const roomRef = useRef<Room | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const audioElements = useRef<HTMLMediaElement[]>([]);
  const errorRef = useRef<string | null>(null);
  const facingRef = useRef<'user' | 'environment'>('user');

  // Uzak kamera izleri katılımcı kimliğiyle saklanır; grid her publish
  // eden için bir <video> hücresi render eder.
  const remoteTracksRef = useRef(new Map<string, RemoteTrack>());
  const remoteVideoEls = useRef(new Map<string, HTMLVideoElement>());
  const [remoteCamIds, setRemoteCamIds] = useState<string[]>([]);

  const isPublisher = role !== 'viewer';

  const emitState = useCallback(() => {
    const room = roomRef.current;
    if (!room) {
      return;
    }
    const remoteParticipants = [...room.remoteParticipants.values()];
    const anyCamera = remoteParticipants.some((participant) => {
      const publication = participant.getTrackPublication(Track.Source.Camera);
      return Boolean(publication?.isSubscribed && !publication.isMuted);
    });
    const next: LiveMediaState = {
      connected: room.state === ConnectionState.Connected,
      micEnabled: room.localParticipant.isMicrophoneEnabled,
      cameraEnabled: room.localParticipant.isCameraEnabled,
      remoteCount: remoteParticipants.length,
      hostCameraEnabled: role === 'viewer' ? anyCamera : remoteParticipants.length > 0,
      participants: remoteParticipants.map((participant) => {
        const camera = participant.getTrackPublication(Track.Source.Camera);
        const microphone = participant.getTrackPublication(Track.Source.Microphone);
        return {
          identity: participant.identity,
          name: participant.name || participant.identity,
          hasVideo: Boolean(camera?.isSubscribed && !camera.isMuted),
          micMuted: microphone ? microphone.isMuted : undefined,
          camMuted: camera ? camera.isMuted : undefined,
        };
      }),
      error: errorRef.current,
    };
    stateCallback.current(next);
  }, [role]);

  // İzin verilen kimliklerin <video> elemanlarına mevcut izleri bağla.
  useEffect(() => {
    for (const id of remoteCamIds) {
      const element = remoteVideoEls.current.get(id);
      const track = remoteTracksRef.current.get(id);
      if (element && track) {
        track.attach(element);
      }
    }
  }, [remoteCamIds]);

  useEffect(() => {
    const room = new Room({ adaptiveStream: true, dynacast: true });
    roomRef.current = room;
    const remoteTracksMap = remoteTracksRef.current;
    const remoteVideoElsMap = remoteVideoEls.current;
    let disposed = false;

    const identityOf = (participant: RemoteParticipant) => participant.identity;

    const attachRemote = (
      track: RemoteTrack,
      publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      if (muted && track.kind === Track.Kind.Audio) {
        // Sessiz önizleme: ses akışı hiç kurulmasın.
        publication.setSubscribed(false);
        return;
      }
      if (track.kind === Track.Kind.Video) {
        const id = identityOf(participant);
        remoteTracksRef.current.set(id, track);
        setRemoteCamIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
      } else if (track.kind === Track.Kind.Audio) {
        const element = track.attach();
        element.autoplay = true;
        element.style.display = 'none';
        document.body.appendChild(element);
        audioElements.current.push(element);
      }
      emitState();
    };

    const detachRemote = (
      track: RemoteTrack,
      _publication: RemoteTrackPublication,
      participant: RemoteParticipant,
    ) => {
      const id = identityOf(participant);
      remoteTracksRef.current.delete(id);
      setRemoteCamIds((ids) => ids.filter((item) => item !== id));
      const element = remoteVideoEls.current.get(id);
      if (element) {
        element.srcObject = null;
      }
      for (const el of track.detach()) {
        el.remove();
      }
      emitState();
    };

    const attachLocal = (publication: LocalTrackPublication) => {
      if (publication.source === Track.Source.Camera && localVideoRef.current) {
        const track = publication.videoTrack ?? publication.track;
        track?.attach(localVideoRef.current);
      }
      emitState();
    };

    const detachLocal = (publication: LocalTrackPublication) => {
      if (publication.source === Track.Source.Camera) {
        for (const element of publication.track?.detach() ?? []) {
          element.remove();
        }
      }
      emitState();
    };

    const remoteElementFor = (publication: TrackPublication): string | null => {
      const sid = publication.track?.sid;
      if (!sid) {
        return null;
      }
      for (const [id, track] of remoteTracksRef.current) {
        if (track.sid === sid) {
          return id;
        }
      }
      return null;
    };

    // Kamera kapanınca ilgili hücre boşalsın, donuk kare kalmasın.
    const handleTrackMuted = (publication: TrackPublication) => {
      if (publication.source === Track.Source.Camera && !publication.isLocal) {
        const id = remoteElementFor(publication);
        const element = id ? remoteVideoEls.current.get(id) : null;
        if (element) {
          element.srcObject = null;
        }
      }
      emitState();
    };

    const handleTrackUnmuted = (publication: TrackPublication) => {
      if (publication.source === Track.Source.Camera && publication.track) {
        if (publication.isLocal) {
          if (localVideoRef.current) {
            publication.track.attach(localVideoRef.current);
          }
        } else {
          const id = remoteElementFor(publication);
          const element = id ? remoteVideoEls.current.get(id) : null;
          const track = id ? remoteTracksRef.current.get(id) : null;
          if (element && track) {
            track.attach(element);
          }
        }
      }
      emitState();
    };

    const unlockAudio = () => {
      void room
        .startAudio()
        .then(() => {
          document.removeEventListener('pointerdown', unlockAudio);
        })
        .catch(() => undefined);
    };
    document.addEventListener('pointerdown', unlockAudio);

    room
      .on(RoomEvent.TrackSubscribed, attachRemote)
      .on(RoomEvent.TrackUnsubscribed, detachRemote)
      .on(RoomEvent.TrackMuted, handleTrackMuted)
      .on(RoomEvent.TrackUnmuted, handleTrackUnmuted)
      .on(RoomEvent.LocalTrackPublished, attachLocal)
      .on(RoomEvent.LocalTrackUnpublished, detachLocal)
      .on(RoomEvent.ParticipantConnected, emitState)
      .on(RoomEvent.ParticipantDisconnected, emitState)
      .on(RoomEvent.ConnectionStateChanged, emitState)
      .on(RoomEvent.Disconnected, () => {
        errorRef.current = null;
        emitState();
      });

    const connect = async () => {
      try {
        await room.connect(serverUrl, token, { autoSubscribe: true });
        if (disposed) {
          return;
        }
        if (!muted) {
          await room.startAudio().catch(() => undefined);
        }
        if (muted) {
          // Bağlantı anında zaten abone olunmuş ses izlerini kapat.
          for (const participant of room.remoteParticipants.values()) {
            for (const publication of participant.trackPublications.values()) {
              if (publication.kind === Track.Kind.Audio) {
                publication.setSubscribed(false);
              }
            }
          }
        }
        // Viewer token'ı canPublish=false döner; publish çağrısı yapmayız.
        if (isPublisher) {
          await room.localParticipant.setMicrophoneEnabled(true);
          await room.localParticipant.setCameraEnabled(true);
        }
      } catch (error) {
        if (disposed) {
          return;
        }
        errorRef.current =
          error instanceof Error ? error.message : 'Yayına bağlanılamadı.';
      }
      emitState();
    };

    void connect();

    return () => {
      disposed = true;
      document.removeEventListener('pointerdown', unlockAudio);
      room.removeAllListeners();
      for (const element of audioElements.current) {
        element.remove();
      }
      audioElements.current = [];
      remoteTracksMap.clear();
      remoteVideoElsMap.clear();
      roomRef.current = null;
      void room.disconnect();
    };
  }, [serverUrl, token, isPublisher, muted, emitState]);

  useImperativeHandle(
    ref,
    () => ({
      setMicrophoneEnabled: async (enabled: boolean) => {
        await roomRef.current?.localParticipant.setMicrophoneEnabled(enabled);
        emitState();
      },
      setCameraEnabled: async (enabled: boolean) => {
        await roomRef.current?.localParticipant.setCameraEnabled(enabled);
        emitState();
      },
      switchCamera: async () => {
        const room = roomRef.current;
        if (!room || !isPublisher) {
          return;
        }
        facingRef.current = facingRef.current === 'user' ? 'environment' : 'user';
        const publication = room.localParticipant.getTrackPublication(Track.Source.Camera);
        const track = publication?.videoTrack;
        try {
          // livekit-client LocalVideoTrack.restartTrack facingMode kabul eder.
          await track?.restartTrack({ facingMode: facingRef.current });
        } catch {
          // Bazı tarayıcılarda facingMode kısıtlı; sessizce yoksay.
        }
        emitState();
      },
      disconnect: async () => {
        await roomRef.current?.disconnect();
      },
    }),
    [emitState, isPublisher],
  );

  if (!isWeb) {
    return null;
  }

  const showLocal = isPublisher;
  const hasRemoteVideo = remoteCamIds.length > 0;
  // Yayıncı tek başınayken kendi kamerası tam ekran; konuk varken PiP.
  const localFullscreen = showLocal && !hasRemoteVideo;

  return (
    <View style={styles.stage} pointerEvents="none">
      {/* Uzak kameralar: izgarada 1/2/3/4 düzeni. */}
      <View style={styles.grid} pointerEvents="none">
        {remoteCamIds.map((id, index) =>
          createElement('div', {
            key: id,
            style: {
              ...gridCellStyle(index, remoteCamIds.length),
              position: 'relative',
              overflow: 'hidden',
              backgroundColor: '#141B2E',
            } as React.CSSProperties,
          },
            createElement('video', {
              ref: (element: HTMLVideoElement | null) => {
                if (element) {
                  remoteVideoEls.current.set(id, element);
                  const track = remoteTracksRef.current.get(id);
                  if (track) {
                    track.attach(element);
                  }
                } else {
                  remoteVideoEls.current.delete(id);
                }
              },
              autoPlay: true,
              playsInline: true,
              muted: true,
              style: remoteVideoStyle,
            }),
          ),
        )}
      </View>
      {showLocal
        ? createElement('video', {
            ref: localVideoRef,
            autoPlay: true,
            playsInline: true,
            muted: true,
            style: localFullscreen ? localFullscreenStyle : localPipStyle,
          })
        : null}
    </View>
  );
});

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
});

const remoteVideoStyle: React.CSSProperties = {
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  backgroundColor: 'transparent',
};

const localFullscreenStyle: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  backgroundColor: 'transparent',
  transform: 'scaleX(-1)',
};

const localPipStyle: React.CSSProperties = {
  position: 'absolute',
  right: 16,
  bottom: 96,
  width: 112,
  height: 160,
  borderRadius: 16,
  objectFit: 'cover',
  backgroundColor: '#141B2E',
  transform: 'scaleX(-1)',
};
