import { setupLiveKitGlobals } from '@/utils/livekit-globals';
import {
  AndroidAudioTypePresets,
  AudioSession,
  LiveKitRoom,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
} from '@livekit/react-native';
import type { AndroidAudioTypeOptions } from '@livekit/react-native';
import { AudioPresets, Room, RoomEvent, Track } from 'livekit-client';
import { AppState } from 'react-native';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  INITIAL_AUDIO_ROOM_MEDIA_STATE,
  type AudioRoomMediaHandle,
  type AudioRoomMediaProps,
  type AudioRoomMediaState,
  type AudioRoomMediaParticipant,
} from './audio-media-types';

// WebRTC köprüsü LiveKit'e bağlanmadan önce kurulmalı (modül yüklenirken bir kez).
setupLiveKitGlobals();

/**
 * Gerçek native ses odası katmanı: `@livekit/react-native` + native WebRTC.
 *
 * Canlı yayından farkı: video yok; sahnedekiler (canPublish) mikrofon
 * yayınlar, dinleyiciler yalnızca abone olur. Konuşma göstergesi
 * `ActiveSpeakersChanged` olayından beslenir.
 *
 * Bu dosya **doğrudan** import edilmez; `AudioRoomMedia.tsx` içindeki
 * korumalı `require` üzerinden yüklenir.
 */
export const AudioRoomMedia = forwardRef<AudioRoomMediaHandle, AudioRoomMediaProps>(
  function AudioRoomMedia(
    { serverUrl, token, canPublish, initialMicMuted = false, onStateChange },
    ref,
  ) {
    const handleState = useCallback(
      (next: AudioRoomMediaState) => {
        onStateChange(next);
      },
      [onStateChange],
    );

    const [error, setError] = useState<string | null>(null);
    const [connected, setConnected] = useState(false);
    const [micMutedByDefault] = useState(initialMicMuted);
    // Ses oturumu LiveKitRoom'dan ÖNCE kurulmalı. Dinleyiciler de ses
    // çalabilmeli → herkes için oturum açılır (publisher'da
    // communication/AEC, dinleyicide media).
    const [audioReady, setAudioReady] = useState(false);

    // LiveKitRoom, onError kimliği değişince yeniden connect çağırır; sabit tutulur.
    const handleConnected = useCallback(() => setConnected(true), []);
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

    // manageAudioFocus:false: Android'de başka uygulama ses odağını
    // aldığında oda sesi kesilmez (canlı yayın ile aynı davranış).
    const audioTypeOptions = useMemo<AndroidAudioTypeOptions>(
      () =>
        canPublish
          ? { ...AndroidAudioTypePresets.communication, manageAudioFocus: false }
          : { ...AndroidAudioTypePresets.media, manageAudioFocus: false },
      [canPublish],
    );

    useEffect(() => {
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
    }, [audioTypeOptions]);

    // Uygulama arka plana alınıp geri gelince Android ses motoru durmuş
    // olabilir; oturumu yeniden başlat ki oda sesi geri gelsin.
    useEffect(() => {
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
    }, [audioTypeOptions]);

    const audioQualityRef = useRef<'standard' | 'high'>('standard');
    const presetFor = useCallback(
      (quality: 'standard' | 'high') =>
        quality === 'high' ? AudioPresets.musicHighQuality : AudioPresets.speech,
      [],
    );

    useImperativeHandle(
      ref,
      () => ({
        setMicrophoneEnabled: async (enabled: boolean) => {
          if (!canPublish) {
            return;
          }
          await room.localParticipant.setMicrophoneEnabled(enabled, undefined, {
            audioPreset: presetFor(audioQualityRef.current),
          });
        },
        setAudioQuality: async (quality: 'standard' | 'high') => {
          audioQualityRef.current = quality;
          // Kalite yalnızca yayın anında preset olarak uygulanır; açık
          // mikrofon varsa kısa bir yeniden yayın ile güncellenir.
          if (canPublish && room.localParticipant.isMicrophoneEnabled) {
            await room.localParticipant.setMicrophoneEnabled(false);
            await room.localParticipant.setMicrophoneEnabled(true, undefined, {
              audioPreset: presetFor(quality),
            });
          }
        },
        disconnect: async () => {
          await room.disconnect();
        },
      }),
      [room, canPublish, presetFor],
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
        // Yalnızca sahnedekiler mikrofon yayınlar; dinleyici token'ı
        // canPublish vermez, audio=true publish denemesi üretir.
        audio={canPublish}
        video={false}
        onConnected={handleConnected}
        onDisconnected={handleDisconnected}
        onError={handleError}
      >
        <AudioRoomStage
          canPublish={canPublish}
          initialMicMuted={micMutedByDefault}
          connected={connected}
          error={error}
          onStateChange={handleState}
        />
      </LiveKitRoom>
    );
  },
);

function AudioRoomStage({
  canPublish,
  initialMicMuted,
  connected,
  error,
  onStateChange,
}: {
  canPublish: boolean;
  initialMicMuted: boolean;
  connected: boolean;
  error: string | null;
  onStateChange: (state: AudioRoomMediaState) => void;
}) {
  const room = useRoomContext();
  const participants = useParticipants();
  const { isMicrophoneEnabled } = useLocalParticipant();
  const [speakingIds, setSpeakingIds] = useState<Set<string>>(new Set());
  const micAppliedRef = useRef(false);

  // Konuşanlar: ActiveSpeakersChanged olayından canlı güncellenir.
  useEffect(() => {
    const update = (speakers: { identity: string }[]) => {
      setSpeakingIds(new Set(speakers.map((speaker) => speaker.identity)));
    };
    room.on(RoomEvent.ActiveSpeakersChanged, update);
    return () => {
      room.off(RoomEvent.ActiveSpeakersChanged, update);
    };
  }, [room]);

  // Yeni konuşmacı ilk bağlanışta mikrofonu kapalı başlatır.
  useEffect(() => {
    if (!canPublish || !connected || micAppliedRef.current) {
      return;
    }
    micAppliedRef.current = true;
    if (initialMicMuted) {
      void room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined);
    }
  }, [canPublish, connected, initialMicMuted, room]);

  const localIdentity = room.localParticipant.identity;

  const list: AudioRoomMediaParticipant[] = [
    {
      identity: localIdentity,
      name: room.localParticipant.name || localIdentity,
      micMuted: !isMicrophoneEnabled,
      speaking: speakingIds.has(localIdentity),
    },
    ...participants
      .filter((participant) => participant.identity !== localIdentity)
      .map((participant) => {
        const publication = participant.getTrackPublication(Track.Source.Microphone);
        return {
          identity: participant.identity,
          name: participant.name || participant.identity,
          micMuted: publication ? publication.isMuted : undefined,
          speaking: speakingIds.has(participant.identity),
        } satisfies AudioRoomMediaParticipant;
      }),
  ];

  // Katılımcı/mic/speaking değişimlerinde durumu yukarı bildir.
  const signature = list
    .map((p) => `${p.identity}:${p.micMuted ? 1 : 0}:${p.speaking ? 1 : 0}`)
    .sort()
    .join('|');

  useEffect(() => {
    onStateChange({
      ...INITIAL_AUDIO_ROOM_MEDIA_STATE,
      connected,
      micEnabled: isMicrophoneEnabled,
      participants: list,
      error,
    });
    // signature list içeriğini kapsar; list her render'da yeni üretilir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, isMicrophoneEnabled, signature, error, onStateChange]);

  return null;
}
