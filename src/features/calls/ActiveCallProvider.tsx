import { useMutation, useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'expo-router';
import { setAudioModeAsync, useAudioPlayer } from 'expo-audio';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { env } from '@/config/env';
import {
  chatQueryKeys,
  callHeartbeat,
  endCall,
  respondCall,
} from '@/features/messaging/services/messaging-service';
import { errorMessage } from '@/services/errors';
import { unwrap } from '@/utils/result';

import {
  ActiveCallActionsContext,
  ActiveCallStateContext,
  type ActiveCallActions,
  type ActiveCallState,
} from './active-call-context';
import { ActiveCallOverlay } from './components/ActiveCallOverlay';
import {
  INITIAL_CALL_MEDIA_STATE,
  type CallMediaHandle,
  type CallMediaState,
} from './components/call-media-types';
import { isCallFinished } from './constants';
import { useCallAccessToken } from './hooks/use-call-access-token';
import { callHistoryQueryKeys } from './services/call-history-service';
import { useCall, useCallRealtime } from '@/features/messaging/hooks/use-chat';

const CALL_OUTGOING_RING = require('../../../assets/sounds/call_outgoing.wav');
const CALL_INCOMING_RING = require('../../../assets/sounds/call_incoming.wav');

/** Uygulamadan çıkıldıktan sonra aramanın kapanması için tanınan süre. */
const BACKGROUND_END_DELAY_MS = 20_000;
/** Görüşme bittiğinde kartın iki tarafta da kapanması için kısa bir gösterim. */
const FINISHED_CARD_LINGER_MS = 1_800;
/** İki taraf da bu aralıkla sunucuya canlı olduğunu bildirir. */
const HEARTBEAT_INTERVAL_MS = 10_000;

/**
 * Görüşme medyası yalnızca aktif aramada mount edilir; `livekit-client` gibi
 * ağır bağımlılıklar ilk sayfa yüküne girmesin diye tembel yüklenir.
 */
const CallMedia = lazy(() =>
  import('./components/CallMedia').then((module) => ({ default: module.CallMedia })),
);

export function ActiveCallProvider({ children }: PropsWithChildren) {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();

  const [callId, setCallId] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [media, setMedia] = useState<CallMediaState>(INITIAL_CALL_MEDIA_STATE);
  const [clock, setClock] = useState(() => Date.now());
  const mediaRef = useRef<CallMediaHandle | null>(null);
  const outgoingRing = useAudioPlayer(CALL_OUTGOING_RING, { updateInterval: 1000 });
  const incomingRing = useAudioPlayer(CALL_INCOMING_RING, { updateInterval: 1000 });

  const call = useCall(callId);
  useCallRealtime(callId);

  const data = call.data;
  const status = data?.status;
  const active = status === 'accepted';
  const finished = isCallFinished(status);
  const hasActiveCall = Boolean(callId && data && !finished);
  const ringing = Boolean(data && data.status === 'ringing');

  // Katılım anahtarı yalnızca kabul edilmiş ve bitmemiş aramada istenir.
  const accessToken = useCallAccessToken(callId, Boolean(callId && active));
  const live = Boolean(accessToken.data) && !finished;

  useEffect(() => {
    Object.assign(outgoingRing, { loop: true, volume: 0.8 });
    Object.assign(incomingRing, { loop: true, volume: 0.8 });
  }, [incomingRing, outgoingRing]);

  useEffect(() => {
    void setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: ringing ? 'doNotMix' : 'mixWithOthers',
      allowsRecording: false,
      shouldPlayInBackground: false,
      shouldRouteThroughEarpiece: false,
    }).catch(() => undefined);
  }, [ringing]);

  useEffect(() => {
    outgoingRing.pause();
    incomingRing.pause();

    if (!ringing || !data || finished) {
      return;
    }

    const player = data.is_caller ? outgoingRing : incomingRing;
    void player.seekTo(0).catch(() => undefined);
    player.play();
  }, [data, finished, incomingRing, outgoingRing, ringing]);

  const endMutation = useMutation({
    mutationFn: (id: string) => unwrap(endCall(id)),
    onSettled: (_result, _error, id) => {
      void queryClient.invalidateQueries({ queryKey: chatQueryKeys.call(id) });
      // Biten arama geçmiş ekranı açıksa anında listeye düşsün.
      void queryClient.invalidateQueries({ queryKey: callHistoryQueryKeys.history });
    },
  });

  const respondMutation = useMutation({
    mutationFn: (input: { id: string; accept: boolean }) =>
      unwrap(respondCall(input.id, input.accept)),
    onSettled: (_result, _error, input) => {
      void queryClient.invalidateQueries({ queryKey: chatQueryKeys.call(input.id) });
    },
  });

  const clear = useCallback(() => {
    const current = callId;
    void mediaRef.current?.disconnect();
    setCallId(null);
    setMinimized(false);
    setMedia(INITIAL_CALL_MEDIA_STATE);

    if (current && pathname.startsWith('/call/')) {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/messages' as never);
      }
    }
  }, [callId, pathname, router]);

  // Görüşme süresi sunucudaki `started_at` üzerinden hesaplanır. Sayaç,
  // durum değişikliğiyle değil saniyelik saat tikiyle ilerler.
  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  const elapsed =
    active && data?.started_at
      ? Math.max(0, Math.floor((clock - new Date(data.started_at).getTime()) / 1000))
      : 0;

  // Yanıt gelmezse sunucu 30 saniyede aramayı cevapsız kapatır; ekran açıkken
  // istemci de aynı anda temizlenir ve çalan ses durur.
  useEffect(() => {
    if (!ringing || !data) {
      return;
    }

    const timer = setTimeout(() => {
      void endCall(data.id).then(() => {
        void queryClient.invalidateQueries({ queryKey: chatQueryKeys.call(data.id) });
      });
      clear();
    }, 30_000);

    return () => clearTimeout(timer);
  }, [callId, clear, data, finished, queryClient, ringing]);

  // İki taraf da düzenli kalp atışı gönderir. Uygulaması kapanan tarafın
  // damgası bayatlayınca sunucu aramayı kapatır (30 sn).
  useEffect(() => {
    if (!callId || !active) {
      return;
    }
    const beat = () => {
      void callHeartbeat(callId);
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [callId, active]);

  // Uygulama arka planda uzun süre kalırsa (kapatılmış/terk edilmiş) arama
  // sonlanır. Kısa bir uygulama değişimi görüşmeyi kesmez.
  useEffect(() => {
    if (!callId || !active) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        void callHeartbeat(callId);
        return;
      }

      if (state !== 'background') {
        return;
      }

      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        void endCall(callId).then(() => {
          void queryClient.invalidateQueries({ queryKey: chatQueryKeys.call(callId) });
        });
        clear();
      }, BACKGROUND_END_DELAY_MS);
    });

    return () => {
      subscription.remove();
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [callId, active, clear, queryClient]);

  // Karşı taraf kapattığında ya da reddettiğinde medya hemen kesilir.
  useEffect(() => {
    if (!finished) {
      return;
    }
    void mediaRef.current?.disconnect();
    void queryClient.invalidateQueries({ queryKey: callHistoryQueryKeys.history });
    const timer = setTimeout(clear, FINISHED_CARD_LINGER_MS);
    return () => clearTimeout(timer);
  }, [finished, clear, queryClient]);

  const open = useCallback(
    (id: string) => {
      if (callId !== id) {
        setMedia(INITIAL_CALL_MEDIA_STATE);
      }
      setCallId(id);
      setMinimized(false);
      if (!pathname.startsWith('/call/')) {
        router.push(`/call/${id}` as never);
      }
    },
    [callId, pathname, router],
  );

  const attach = useCallback(
    (id: string) => {
      if (callId !== id) {
        setMedia(INITIAL_CALL_MEDIA_STATE);
      }
      setCallId(id);
      setMinimized(false);
    },
    [callId],
  );

  const minimize = useCallback(() => {
    if (!callId) {
      return;
    }
    // Gelen arama, yanıtlanana kadar karttan ayrılmaz.
    if (data && !data.is_caller && data.status === 'ringing') {
      return;
    }
    setMinimized(true);
    if (pathname.startsWith('/call/')) {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/messages' as never);
      }
    }
  }, [callId, data, pathname, router]);

  const expand = useCallback(() => {
    if (!callId) {
      return;
    }
    setMinimized(false);
    if (!pathname.startsWith('/call/')) {
      router.push(`/call/${callId}` as never);
    }
  }, [callId, pathname, router]);

  const endCallMutate = endMutation.mutate;
  const respondCallMutate = respondMutation.mutate;

  const hangUp = useCallback(() => {
    if (!callId) {
      return;
    }
    void mediaRef.current?.disconnect();
    endCallMutate(callId, {
      onSettled: () => {
        // Sunucu yanıtı gecikse bile kart beklemeden kapanır.
        clear();
      },
    });
  }, [callId, clear, endCallMutate]);

  const respond = useCallback(
    (accept: boolean) => {
      if (!callId) {
        return;
      }
      respondCallMutate({ id: callId, accept });
    },
    [callId, respondCallMutate],
  );

  const toggleMic = useCallback(() => {
    void mediaRef.current?.setMicrophoneEnabled(!media.micEnabled);
  }, [media.micEnabled]);

  const toggleCamera = useCallback(() => {
    void mediaRef.current?.setCameraEnabled(!media.cameraEnabled);
  }, [media.cameraEnabled]);

  const refetchToken = accessToken.refetch;
  const retryToken = useCallback(() => {
    void refetchToken();
  }, [refetchToken]);

  const mediaMessage = useMemo(() => {
    if (!env.livekitUrl) {
      return 'Görüşme sunucusu yapılandırılmamış. Arama sinyalleri çalışıyor, ses/görüntü aktarılamıyor.';
    }
    if (accessToken.isError) {
      return errorMessage(accessToken.error, 'Görüşmeye bağlanılamadı.');
    }
    return media.error;
  }, [accessToken.error, accessToken.isError, media.error]);

  // Eylemler saniyelik süre tikinden bağımsızdır: sohbet gibi ekranlar her
  // saniye yeniden çizilmez.
  const actions = useMemo<ActiveCallActions>(
    () => ({
      callId,
      hasActiveCall,
      open,
      attach,
      minimize,
      expand,
      close: clear,
      hangUp,
      respond,
      toggleMic,
      toggleCamera,
      retryToken,
    }),
    [
      attach,
      callId,
      clear,
      expand,
      hangUp,
      hasActiveCall,
      minimize,
      open,
      respond,
      retryToken,
      toggleCamera,
      toggleMic,
    ],
  );

  const state = useMemo<ActiveCallState>(
    () => ({
      callId,
      data,
      minimized,
      media,
      elapsed,
      live,
      mediaMessage,
      tokenError: accessToken.isError,
      respondPending: respondMutation.isPending,
      endPending: endMutation.isPending,
      hasActiveCall,
    }),
    [
      accessToken.isError,
      callId,
      data,
      elapsed,
      endMutation.isPending,
      hasActiveCall,
      live,
      media,
      mediaMessage,
      minimized,
      respondMutation.isPending,
    ],
  );

  return (
    <ActiveCallActionsContext.Provider value={actions}>
      <ActiveCallStateContext.Provider value={state}>
        <View style={styles.root}>
          {children}

          {live && accessToken.data ? (
            <View
              pointerEvents="none"
              style={minimized ? styles.hiddenMedia : StyleSheet.absoluteFill}
            >
              <Suspense fallback={null}>
                <CallMedia
                  ref={mediaRef}
                  serverUrl={accessToken.data.url}
                  token={accessToken.data.token}
                  video={data?.kind === 'video'}
                  onStateChange={setMedia}
                />
              </Suspense>
            </View>
          ) : null}

          {callId && data ? <ActiveCallOverlay /> : null}
        </View>
      </ActiveCallStateContext.Provider>
    </ActiveCallActionsContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  // Küçültüldüğünde video katmanı görünmez ama bağlantı açık kalır.
  hiddenMedia: {
    position: 'absolute',
    width: 1,
    height: 1,
    left: -10,
    top: -10,
    opacity: 0,
  },
});
