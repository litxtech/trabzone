import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, Button, IconButton } from '@/components/ui';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import { LiveChatOverlay } from '@/features/live/components/LiveChatOverlay';
import { LiveElapsedText } from '@/features/live/components/LiveElapsedText';
import { LiveReportSheet } from '@/features/live/components/LiveReportSheet';
import { LiveRoomMedia } from '@/features/live/components/LiveRoomMedia';
import {
  INITIAL_LIVE_MEDIA_STATE,
  type LiveMediaHandle,
  type LiveMediaState,
} from '@/features/live/components/live-media-types';
import {
  liveQueryKeys,
  useLiveParticipants,
  useLiveStream,
  useLiveStreamHost,
  useLiveStreamStatus,
  useLiveStreamToken,
} from '@/features/live/hooks/use-live';
import { markLiveWatching, unmarkLiveWatching } from '@/features/live/live-watch-store';
import {
  leaveLiveCoStream,
  requestLiveJoin,
  respondLiveParticipant,
} from '@/features/live/services/live-stream-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useCanModerate } from '@/features/moderation/hooks/use-moderation';
import { ModerationSheet } from '@/features/moderation/components/ModerationSheet';
import type { ModerationTarget } from '@/features/moderation/types';
import { useAuthStore } from '@/stores/auth-store';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';

/**
 * Tam ekran canlı yayın izleme. Token'daki rol sunucuda `viewer` olarak
 * işaretlenir; istemci yayıncı gibi publish yapamaz.
 * Yayın bittiğinde (sunucu `status='ended'`) bu ekran kapanır.
 */
export default function LiveViewerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string }>();
  const streamId = typeof params.id === 'string' ? params.id : '';

  const stream = useLiveStream(streamId || null);
  const isLive = stream.data?.status === 'live';
  const token = useLiveStreamToken(streamId || null, isLive === true);
  useLiveStreamStatus(streamId || null);
  const host = useLiveStreamHost(stream.data?.host_id);
  const participants = useLiveParticipants(streamId || null);
  const queryClient = useQueryClient();
  const uid = useAuthStore((state) => state.session?.user?.id) ?? null;

  const [media, setMedia] = useState<LiveMediaState>(INITIAL_LIVE_MEDIA_STATE);
  const mediaRef = useRef<LiveMediaHandle>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [modTarget, setModTarget] = useState<ModerationTarget | null>(null);
  const canModerate = useCanModerate();
  const [joinBusy, setJoinBusy] = useState(false);

  // Bu yayın tam ekran izlenirken feed/listelerdeki önizleme kartı aynı
  // LiveKit kimliğiyle ikinci bağlantı kurmasın diye sökülür; çıkınca kart
  // temiz yeniden bağlanır (önceki "duplicate identity" ölümü yaşanmaz).
  useEffect(() => {
    if (!streamId) {
      return;
    }
    markLiveWatching(streamId);
    return () => unmarkLiveWatching(streamId);
  }, [streamId]);

  // Benim katılım durumum: davet / istek / katılmış.
  const p = participants.data;
  const myInvited = p?.invited.find((entry) => entry.user_id === uid) ?? null;
  const myRequested = p?.requested.find((entry) => entry.user_id === uid) ?? null;
  const myJoined = Boolean(uid && p?.guests.some((guest) => guest.user_id === uid));
  const myParticipation = myJoined ? 'joined' : myInvited ? 'invited' : myRequested ? 'requested' : null;

  // Kendi yayınıma izleyici olarak girmek yerine yayıncı ekranına geç;
  // aynı LiveKit kimliğiyle iki bağlantı sunucuda çakışır.
  const isMyStream = Boolean(uid && stream.data?.host_id === uid);
  useEffect(() => {
    if (isMyStream && streamId) {
      router.replace(`/live/broadcast/${streamId}` as never);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMyStream, streamId]);

  // Katılma isteği onaylanınca (myJoined) yayıncı ekranına GEÇME: aynı
  // ekranda kal, token'ı yenile — sunucu bu kez `guest` rolü + publish
  // yetkisi verir. `key={access.token}` sayesinde LiveRoomMedia yeni
  // token'la yeniden bağlanır; yayın kimse için kesilmez, isteyen kullanıcı
  // doğrudan kareye girer.
  const upgradedRef = useRef(false);
  useEffect(() => {
    if (myJoined && streamId && !upgradedRef.current) {
      upgradedRef.current = true;
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.token(streamId) });
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.myParticipation });
    }
  }, [myJoined, queryClient, streamId]);

  const invalidateParticipants = useCallback(() => {
    if (streamId) {
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.participants(streamId) });
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.myParticipation });
    }
  }, [queryClient, streamId]);

  const sendJoinRequest = useCallback(async () => {
    if (joinBusy || !streamId) {
      return;
    }
    setJoinBusy(true);
    try {
      const result = await requestLiveJoin(streamId);
      if (result.ok) {
        haptics.success();
        invalidateParticipants();
      } else {
        Alert.alert('İstek gönderilemedi', result.error.message);
      }
    } finally {
      setJoinBusy(false);
    }
  }, [invalidateParticipants, joinBusy, streamId]);

  const respondToInvite = useCallback(
    async (accept: boolean) => {
      if (!myInvited || joinBusy) {
        return;
      }
      setJoinBusy(true);
      try {
        const result = await respondLiveParticipant(myInvited.participant_id, accept);
        if (result.ok) {
          haptics.success();
          invalidateParticipants();
          if (accept && streamId) {
            router.replace(`/live/broadcast/${streamId}` as never);
          }
        } else {
          Alert.alert('İşlem yapılamadı', result.error.message);
        }
      } finally {
        setJoinBusy(false);
      }
    },
    [invalidateParticipants, joinBusy, myInvited, router, streamId],
  );

  const leave = useCallback(() => {
    haptics.tap();
    const exit = () => {
      if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/live' as never);
      }
    };
    // Konuk olarak katılmış kullanıcı ayrılırken DB satırını da kapatmalı;
    // yoksa 'joined' kalır ve koltuk + publish hakkı açıkta kalır.
    if (myJoined && streamId) {
      void unwrap(leaveLiveCoStream(streamId))
        .catch(() => undefined)
        .finally(exit);
      return;
    }
    exit();
  }, [myJoined, router, streamId]);

  // Konuk kontrolleri: LiveChatOverlay memo'lu olduğundan bu eleman
  // yalnızca ilgili durumlar değişince yeniden kurulur.
  const chatActions = useMemo(
    () =>
      myJoined ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={media.micEnabled ? 'Mikrofonu kapat' : 'Mikrofonu aç'}
            onPress={() => {
              haptics.tap();
              void mediaRef.current?.setMicrophoneEnabled(!media.micEnabled);
            }}
            style={styles.inlineControl}
          >
            <Ionicons
              name={media.micEnabled ? 'mic' : 'mic-off'}
              size={17}
              color="#FFFFFF"
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={media.cameraEnabled ? 'Kamerayı kapat' : 'Kamerayı aç'}
            onPress={() => {
              haptics.tap();
              void mediaRef.current?.setCameraEnabled(!media.cameraEnabled);
            }}
            style={styles.inlineControl}
          >
            <Ionicons
              name={media.cameraEnabled ? 'videocam' : 'videocam-off'}
              size={17}
              color="#FFFFFF"
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kamerayı çevir"
            onPress={() => {
              haptics.tap();
              void mediaRef.current?.switchCamera();
            }}
            style={styles.inlineControl}
          >
            <Ionicons name="camera-reverse-outline" size={17} color="#FFFFFF" />
          </Pressable>
        </>
      ) : undefined,
    [myJoined, media.micEnabled, media.cameraEnabled],
  );

  const ended = !stream.isLoading && (!stream.data || stream.data.status !== 'live');
  const liveOn = useFeature('module.live');

  if (!liveOn) {
    return <FeatureDisabled title="Canlı Yayın" />;
  }

  if (ended) {
    return (
      <View style={[styles.root, styles.ended]}>
        <Ionicons name="radio-outline" size={48} color="rgba(255,255,255,0.6)" />
        <AppText variant="h3" color="#FFFFFF" align="center">
          Yayın sona erdi
        </AppText>
        <Button label="Geri Dön" variant="secondary" onPress={leave} />
      </View>
    );
  }

  const access = token.data;
  const hostProfile = host.data;
  const hostName = hostProfile
    ? `${hostProfile.first_name ?? ''} ${hostProfile.last_name ?? ''}`.trim() ||
      hostProfile.username
    : '';
  const avatarUrl = mediaPublicUrl('avatar', hostProfile?.avatar_path);

  return (
    <View style={styles.root}>
      {access ? (
        <LiveRoomMedia
          // Token yenilenince (izleyici → konuk yükseltmesi) temiz yeniden
          // bağlanma: yeni token publish yetkisi taşır.
          key={access.token}
          ref={mediaRef}
          serverUrl={access.url}
          token={access.token}
          role={access.role === 'viewer' ? 'viewer' : 'guest'}
          onStateChange={setMedia}
        />
      ) : null}

      {!access || !media.connected ? (
        <View style={styles.connecting} pointerEvents="box-none">
          <AppText variant="body" color="rgba(255,255,255,0.85)" align="center">
            {token.isError
              ? ((token.error as Error | null)?.message ?? 'Yayına bağlanılamadı.')
              : 'Yayın açılıyor…'}
          </AppText>
          {token.isError &&
          (token.error as { code?: string } | null)?.code !== 'forbidden' ? (
            <Button
              label="Tekrar Dene"
              size="sm"
              variant="secondary"
              onPress={() => void token.refetch()}
            />
          ) : null}
        </View>
      ) : null}

      {media.error ? (
        <View style={styles.errorBanner} pointerEvents="box-none">
          <AppText variant="caption" color="#FFB4B6" align="center">
            {media.error}
          </AppText>
        </View>
      ) : null}

      {/* Canlı yorum akışı: altta giriş satırı, üstünde son yorumlar.
          Konuk olduğunda mikrofon/kamera/çevir kontrolleri de burada.
          actions useMemo'da: LiveChatOverlay memo'lu, prop değişmezse
          tüm yorum listesi render'ı atlanır. */}
      <LiveChatOverlay
        streamId={streamId}
        bottom={insets.bottom}
        canComment
        actions={chatActions}
      />

      {/* Ortak yayın katılım durumu: davet / istek / katıl butonu.
          Katılımcı olanlar (myJoined) broadcast ekranına yönlendirilir. */}
      {myParticipation === 'invited' && myInvited ? (
        <View style={[styles.joinCard, { bottom: insets.bottom + 64 }]}>
          <AppText variant="caption" color="#FFFFFF" align="center">
            Bu yayına konuk olarak davet edildin
          </AppText>
          <View style={styles.joinButtons}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Daveti reddet"
              disabled={joinBusy}
              onPress={() => void respondToInvite(false)}
              style={({ pressed }) => [
                styles.joinButton,
                styles.declineButton,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <AppText variant="caption" color="#FFFFFF">
                Reddet
              </AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Daveti kabul et"
              disabled={joinBusy}
              onPress={() => void respondToInvite(true)}
              style={({ pressed }) => [
                styles.joinButton,
                styles.acceptButton,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <AppText variant="caption" color="#FFFFFF">
                Katıl
              </AppText>
            </Pressable>
          </View>
        </View>
      ) : myParticipation === 'requested' ? (
        <View style={[styles.joinPill, { bottom: insets.bottom + 64 }]}>
          <Ionicons name="time-outline" size={14} color="#FFFFFF" />
          <AppText variant="caption" color="#FFFFFF">
            Katılma isteğin gönderildi
          </AppText>
        </View>
      ) : myParticipation === null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Yayına katıl"
          disabled={joinBusy}
          onPress={() => void sendJoinRequest()}
          style={({ pressed }) => [
            styles.joinPill,
            styles.joinPillAccent,
            { bottom: insets.bottom + 64, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Ionicons name="person-add-outline" size={14} color="#FFFFFF" />
          <AppText variant="caption" color="#FFFFFF">
            {joinBusy ? 'Gönderiliyor…' : 'Yayına Katıl'}
          </AppText>
        </Pressable>
      ) : null}

      {/* Üst bilgi: geri + yayıncı + CANLI rozeti */}
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <IconButton
          name="chevron-down"
          accessibilityLabel="Geri"
          variant="glass"
          color="#FFFFFF"
          onPress={leave}
        />
        <View style={styles.hostPill}>
          <Avatar uri={avatarUrl} name={hostName || 'Yayın'} size={28} />
          <View style={styles.hostText}>
            <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
              {hostName || stream.data?.title || 'Canlı Yayın'}
            </AppText>
            {stream.data?.title ? (
              <AppText variant="caption" color="rgba(255,255,255,0.65)" numberOfLines={1}>
                {stream.data.title}
              </AppText>
            ) : null}
          </View>
          <View style={styles.liveRow}>
            <View style={styles.liveDot} />
            <LiveElapsedText startedAt={stream.data?.started_at} />
          </View>
        </View>
        <View style={styles.topBarActions}>
          {canModerate && stream.data?.host_id && stream.data.host_id !== uid ? (
            <IconButton
              name="shield-half-outline"
              accessibilityLabel="Moderasyon"
              variant="glass"
              color="#FFFFFF"
              onPress={() => {
                haptics.tap();
                setModTarget({
                  kind: 'live_stream',
                  id: streamId,
                  label: stream.data?.title,
                  ownerId: stream.data.host_id,
                  ownerName: hostProfile?.username ? `@${hostProfile.username}` : null,
                });
              }}
            />
          ) : null}
          <IconButton
            name="flag-outline"
            accessibilityLabel="Yayını bildir"
            variant="glass"
            color="#FFFFFF"
            onPress={() => {
              haptics.tap();
              setReportOpen(true);
            }}
          />
        </View>
      </View>

      <LiveReportSheet
        visible={reportOpen}
        streamId={streamId}
        onClose={() => setReportOpen(false)}
      />

      <ModerationSheet target={modTarget} onClose={() => setModTarget(null)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B1020' },
  ended: { alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  hostPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(11,16,32,0.55)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  hostText: { flex: 1, gap: 1 },
  topBarActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topSpacer: { width: 44, height: 44 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#E5484D',
  },
  connecting: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: 'rgba(11,16,32,0.45)',
  },
  errorBanner: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 24,
    alignItems: 'center',
  },
  joinPill: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(11,16,32,0.7)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  inlineControl: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(11,16,32,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinPillAccent: { backgroundColor: 'rgba(65,105,245,0.85)' },
  joinCard: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: 'rgba(11,16,32,0.85)',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    minWidth: 200,
    alignItems: 'center',
  },
  joinButtons: { flexDirection: 'row', gap: 10 },
  joinButton: {
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 8,
    minWidth: 84,
    alignItems: 'center',
  },
  acceptButton: { backgroundColor: '#2F9E44' },
  declineButton: { backgroundColor: '#E5484D' },
});
