import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionSheet, AppText, Avatar, Button, IconButton } from '@/components/ui';
import { FeatureDisabled } from '@/features/flags/components/FeatureDisabled';
import { useFeature } from '@/features/flags/hooks/use-feature-flags';
import {
  useLiveParticipants,
  useLiveStream,
  useLiveStreamStatus,
  useLiveStreamToken,
  liveQueryKeys,
} from '@/features/live/hooks/use-live';
import { LiveChatOverlay } from '@/features/live/components/LiveChatOverlay';
import { LiveElapsedText } from '@/features/live/components/LiveElapsedText';
import { LiveGuestMenu } from '@/features/live/components/LiveGuestMenu';
import { LiveInviteSheet } from '@/features/live/components/LiveInviteSheet';
import { LiveRoomMedia } from '@/features/live/components/LiveRoomMedia';
import { LiveViewerMenu } from '@/features/live/components/LiveViewerMenu';
import {
  INITIAL_LIVE_MEDIA_STATE,
  type LiveMediaHandle,
  type LiveMediaState,
  type LiveParticipant,
} from '@/features/live/components/live-media-types';
import {
  endLiveStream,
  leaveLiveCoStream,
  respondLiveParticipant,
  transferLiveHost,
  type LiveGuestEntry,
} from '@/features/live/services/live-stream-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';

function confirm(message: string, title = 'Emin misin?'): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(window.confirm(message));
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Vazgeç', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Onayla', style: 'destructive', onPress: () => resolve(true) },
    ]);
  });
}

function personName(entry: {
  first_name?: string | null;
  last_name?: string | null;
  username?: string | null;
}): string {
  const full = `${entry.first_name ?? ''} ${entry.last_name ?? ''}`.trim();
  return full || entry.username || 'Kullanıcı';
}

/**
 * Yayın/katılımcı ekranı: host kendi yayınını yönetir; `joined` konuklar
 * aynı odada yayıncı (publish) olarak görünür. İzleyici buraya düşmez —
 * `live-stream-token` viewer rolü verir ve ekran "katılımcı değilsin"
 * durumuna geçer.
 *
 * Ekrandan çıkmak (jest dahil): host yayını bitirir, konuk ortak
 * yayından ayrılır — sahipsiz `live` satırı veya koltuk kalmaz.
 */
export default function LiveBroadcastScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string }>();
  const streamId = typeof params.id === 'string' ? params.id : '';
  const queryClient = useQueryClient();
  const uid = useAuthStore((state) => state.session?.user?.id) ?? null;

  const stream = useLiveStream(streamId || null);
  const isLive = stream.data?.status === 'live';
  const token = useLiveStreamToken(streamId || null, isLive === true);
  const participants = useLiveParticipants(streamId || null);

  const mediaRef = useRef<LiveMediaHandle>(null);
  const [media, setMedia] = useState<LiveMediaState>(INITIAL_LIVE_MEDIA_STATE);
  const endedRef = useRef(false);
  const [chatVisible, setChatVisible] = useState(true);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [menuTarget, setMenuTarget] = useState<LiveParticipant | null>(null);
  const [guestMenuTarget, setGuestMenuTarget] = useState<LiveGuestEntry | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [leaveSheetOpen, setLeaveSheetOpen] = useState(false);
  const [transferPickOpen, setTransferPickOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const isHost = Boolean(uid && stream.data?.host_id === uid);
  const p = participants.data;
  const guests = useMemo(() => p?.guests ?? [], [p]);
  const invited = useMemo(() => p?.invited ?? [], [p]);
  const requested = useMemo(() => p?.requested ?? [], [p]);

  // Unmount cleanup'in güncel rolü görmesi için ref'te tut.
  const isHostRef = useRef(isHost);
  useEffect(() => {
    isHostRef.current = isHost;
  }, [isHost]);

  const invalidateLive = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: liveQueryKeys.active });
    void queryClient.invalidateQueries({ queryKey: liveQueryKeys.myParticipation });
    if (streamId) {
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.stream(streamId) });
      void queryClient.invalidateQueries({ queryKey: liveQueryKeys.participants(streamId) });
    }
  }, [queryClient, streamId]);

  // Başka bir yetkili yayını bitirirse veya host değişirse ekran kapanır/rol değişir.
  useLiveStreamStatus(streamId || null, () => {
    endedRef.current = true;
    invalidateLive();
  });

  const finish = useCallback(async () => {
    if (!streamId || endedRef.current) {
      return;
    }
    endedRef.current = true;
    try {
      await unwrap(endLiveStream(streamId));
    } catch {
      // Sunucu zaten bitirmişse (stream_not_found) sorun değil.
    }
    invalidateLive();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/live' as never);
    }
  }, [invalidateLive, router, streamId]);

  const leaveCoStream = useCallback(async () => {
    if (!streamId) {
      return;
    }
    endedRef.current = true;
    try {
      await unwrap(leaveLiveCoStream(streamId));
    } catch {
      // already_left vb. durumlarda ekran yine de kapanır.
    }
    invalidateLive();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/live' as never);
    }
  }, [invalidateLive, router, streamId]);

  // Ekran kapanırsa: host yayını bitirir, konuk ortak yayından ayrılır.
  useEffect(() => {
    return () => {
      if (streamId && !endedRef.current) {
        endedRef.current = true;
        if (isHostRef.current) {
          void unwrap(endLiveStream(streamId)).catch(() => undefined);
        } else {
          void unwrap(leaveLiveCoStream(streamId)).catch(() => undefined);
        }
        invalidateLive();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamId]);

  const confirmEnd = useCallback(() => {
    haptics.warning();
    const message = 'Yayın sona erecek. Emin misin?';
    if (Platform.OS === 'web') {
      if (window.confirm(message)) {
        void finish();
      }
      return;
    }
    Alert.alert('Yayını Bitir', message, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Yayını Bitir', style: 'destructive', onPress: () => void finish() },
    ]);
  }, [finish]);

  // Host ayrılma akışı: bitir veya yönetimi devredip ayrıl.
  const onLeaveSelect = useCallback(
    (key: string) => {
      setLeaveSheetOpen(false);
      if (key === 'end') {
        confirmEnd();
        return;
      }
      if (key === 'transfer_pick') {
        setTransferPickOpen(true);
        return;
      }
      if (key === 'leave') {
        void leaveCoStream();
      }
    },
    [confirmEnd, leaveCoStream],
  );

  // Konuk ayrılma akışı: ortak yayından ayrıl veya kendi yayınına geç.
  const onGuestLeaveSelect = useCallback(
    (key: string) => {
      setLeaveSheetOpen(false);
      if (key === 'own_stream') {
        endedRef.current = true;
        void unwrap(leaveLiveCoStream(streamId))
          .catch(() => undefined)
          .finally(() => {
            invalidateLive();
            router.push('/live/start' as never);
          });
        return;
      }
      if (key === 'leave') {
        void leaveCoStream();
      }
    },
    [invalidateLive, leaveCoStream, router, streamId],
  );

  const transferAndLeave = useCallback(
    async (guest: LiveGuestEntry) => {
      if (!streamId || busyAction) {
        return;
      }
      setBusyAction(true);
      try {
        await unwrap(transferLiveHost(streamId, guest.user_id));
        await unwrap(leaveLiveCoStream(streamId));
        endedRef.current = true;
        invalidateLive();
        setTransferPickOpen(false);
        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace('/live' as never);
        }
      } catch {
        Alert.alert('İşlem', 'Yayın yönetimi devredilemedi.');
      } finally {
        setBusyAction(false);
      }
    },
    [busyAction, invalidateLive, router, streamId],
  );

  const respond = useCallback(
    async (participantId: string, accept: boolean) => {
      if (!streamId || busyAction) {
        return;
      }
      setBusyAction(true);
      try {
        const result = await respondLiveParticipant(participantId, accept);
        if (!result.ok) {
          Alert.alert('İşlem yapılamadı', result.error.message);
        }
      } finally {
        setBusyAction(false);
      }
    },
    [busyAction, streamId],
  );

  // Yayın devri (konuk menüsünden, kullanıcı yayında kalır): host_id
  // değişince isHost false'a döner ve ekran konuk moduna geçer.
  const onGuestTransferred = useCallback(() => {
    invalidateLive();
  }, [invalidateLive]);

  // İzleyici satırları: odadaki katılımcılardan konuk/host dışındakiler.
  const guestIds = useMemo(() => new Set(guests.map((g) => g.user_id)), [guests]);
  const hostId = stream.data?.host_id;
  const viewers = useMemo(
    () =>
      media.participants.filter(
        (participant) =>
          participant.identity !== uid &&
          participant.identity !== hostId &&
          !guestIds.has(participant.identity),
      ),
    [media.participants, uid, hostId, guestIds],
  );

  // LiveChatOverlay memo'lu; bu eleman yalnızca medya durumları değişince
  // yeniden kurulur, aksi halde tüm yorum katmanı render'ı atlanır.
  const chatActions = useMemo(
    () => (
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
    ),
    [media.micEnabled, media.cameraEnabled],
  );

  const liveOn = useFeature('module.live');
  if (!liveOn) {
    return <FeatureDisabled title="Canlı Yayın" />;
  }

  if (stream.isLoading) {
    return (
      <View style={styles.root}>
        <View style={styles.connecting}>
          <AppText variant="body" color="rgba(255,255,255,0.85)" align="center">
            Yayın yükleniyor…
          </AppText>
        </View>
      </View>
    );
  }

  if (!stream.data || stream.data.status !== 'live') {
    return (
      <View style={[styles.root, styles.ended]}>
        <Ionicons name="radio-outline" size={48} color="rgba(255,255,255,0.6)" />
        <AppText variant="h3" color="#FFFFFF" align="center">
          Yayın sona erdi
        </AppText>
        <Button
          label="Geri Dön"
          variant="secondary"
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace('/live' as never);
            }
          }}
        />
      </View>
    );
  }

  const access = token.data;
  const connecting = !access || !media.connected;
  // Token viewer dönerse (katılımcı değil) yayıncı UI gösterme.
  const isParticipant = access?.role === 'host' || access?.role === 'guest';

  if (access && !isParticipant) {
    return (
      <View style={[styles.root, styles.ended]}>
        <Ionicons name="person-outline" size={48} color="rgba(255,255,255,0.6)" />
        <AppText variant="h3" color="#FFFFFF" align="center">
          Bu yayının katılımcısı değilsin
        </AppText>
        <Button
          label="İzleyici Olarak Aç"
          variant="secondary"
          onPress={() => router.replace(`/live/${streamId}` as never)}
        />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {access ? (
        <LiveRoomMedia
          ref={mediaRef}
          serverUrl={access.url}
          token={access.token}
          role={access.role === 'viewer' ? 'viewer' : access.role}
          onStateChange={setMedia}
        />
      ) : null}

      {/* Canlı yorum katmanı + şeffaf giriş satırı. Klavye açılınca
          LiveChatOverlay kendi içinde yukarı kayar. Overlay'in tam ekran
          "klavyeyi kapat" dokunma alanı üst bardı kapatmaması için bu
          katman üst bardan ÖNCE render edilir (üstteki butonlar tıklanır).
          actions useMemo'da: LiveChatOverlay memo'lu, prop değişmezse
          tüm yorum listesi render'ı atlanır. */}
      <LiveChatOverlay
        streamId={streamId}
        bottom={insets.bottom}
        visible={chatVisible}
        canComment
        actions={chatActions}
      />

      {/* Üst bar: bitir/ayrıl (sol) + yayın başlığı + sağda kontroller.
          Sağ üstteki butonların tıklanabilmesi için üst bar, yorum
          katmanından SONRA render edilir. */}
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        {/* Sol/sağ taraflar eşit flex:1 → orta blok gerçekten ekran
            ortasında kalır (eskiden sağda 3 öğe vardı, CANLI sola kayıyordu). */}
        <View style={styles.topSide}>
          <IconButton
            name={isHost ? 'power' : 'exit'}
            accessibilityLabel={isHost ? 'Yayını bitir' : 'Ortak yayından ayrıl'}
            variant="glass"
            color="#FFFFFF"
            onPress={() => {
              haptics.tap();
              setLeaveSheetOpen(true);
            }}
          />
        </View>
        <View style={styles.topCenter}>
          <View style={styles.liveRow}>
            <View style={styles.liveDot} />
            <LiveElapsedText startedAt={stream.data.started_at} />
          </View>
          <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
            {isHost ? stream.data.title || 'Canlı Yayın' : `Ortak Yayın — ${stream.data.title || ''}`}
          </AppText>
          {!isHost ? (
            <AppText variant="caption" color="rgba(255,255,255,0.7)">
              Konuk olarak yayındasın
            </AppText>
          ) : null}
        </View>
        <View style={styles.topSideEnd}>
          {isHost ? (
            <IconButton
              name={chatVisible ? 'chatbubble-ellipses' : 'chatbubble-ellipses-outline'}
              accessibilityLabel={chatVisible ? 'Yorumları gizle' : 'Yorumları göster'}
              variant="glass"
              color="#FFFFFF"
              onPress={() => {
                haptics.tap();
                setChatVisible((value) => !value);
              }}
            />
          ) : null}
          {isHost ? (
            <IconButton
              name="person-add-outline"
              accessibilityLabel="Konuk davet et"
              variant="glass"
              color="#FFFFFF"
              onPress={() => {
                haptics.tap();
                setInviteOpen(true);
              }}
            />
          ) : null}
          {/* Katılımcı/izleyici sayısı sağ üstte; dokununca liste açılır. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Katılımcılar (${1 + guests.length})`}
            onPress={() => {
              haptics.tap();
              setViewersOpen(true);
            }}
            style={({ pressed }) => [
              styles.viewerPill,
              { opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Ionicons name="people-outline" size={14} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF">
              {1 + guests.length}
            </AppText>
            {requested.length > 0 ? (
              <View style={styles.requestBadge} pointerEvents="none">
                <AppText variant="caption" color="#FFFFFF" style={styles.requestBadgeText}>
                  {requested.length}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        </View>
      </View>

      {connecting ? (
        <View style={styles.connecting} pointerEvents="none">
          <AppText variant="body" color="rgba(255,255,255,0.85)" align="center">
            {token.isError ? 'Yayına bağlanılamadı.' : 'Yayın hazırlanıyor…'}
          </AppText>
          {token.isError ? (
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
        <View style={styles.connecting} pointerEvents="box-none">
          <AppText variant="caption" color="#FFB4B6" align="center">
            {media.error}
          </AppText>
        </View>
      ) : null}

      {/* Katılımcı listesi: host + konuklar + istekler + izleyiciler */}
      <Modal
        visible={viewersOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setViewersOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setViewersOpen(false)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: theme.colors.surface }]}
            onPress={(event) => event.stopPropagation()}
          >
            <AppText variant="h3" align="center">
              Katılımcılar
            </AppText>
            <ScrollView style={styles.modalList}>
              {/* Yayıncı */}
              <View style={styles.viewerRow}>
                <Avatar
                  uri={mediaPublicUrl('avatar', p?.host?.avatar_path)}
                  name={personName(p?.host ?? { username: 'Yayıncı' })}
                  size={32}
                />
                <AppText variant="body" numberOfLines={1} style={styles.viewerName}>
                  {personName(p?.host ?? { username: 'Yayıncı' })}
                  {p?.host?.id === uid ? ' (Sen)' : ''}
                </AppText>
                <View style={styles.roleBadge}>
                  <AppText variant="caption" color="primary">
                    Yayıncı
                  </AppText>
                </View>
              </View>

              {/* Konuklar */}
              {guests.map((guest) => {
                const mediaParticipant = media.participants.find(
                  (item) => item.identity === guest.user_id,
                );
                return (
                  <View key={guest.participant_id} style={styles.viewerRow}>
                    <Avatar
                      uri={mediaPublicUrl('avatar', guest.avatar_path)}
                      name={personName(guest)}
                      size={32}
                    />
                    <AppText variant="body" numberOfLines={1} style={styles.viewerName}>
                      {personName(guest)}
                      {guest.user_id === uid ? ' (Sen)' : ''}
                    </AppText>
                    {mediaParticipant?.micMuted ? (
                      <Ionicons name="mic-off" size={14} color={theme.colors.textTertiary} />
                    ) : null}
                    {isHost && guest.user_id !== uid ? (
                      <IconButton
                        name="ellipsis-horizontal"
                        accessibilityLabel={`${personName(guest)} için yönetim menüsü`}
                        size={18}
                        onPress={() => setGuestMenuTarget(guest)}
                      />
                    ) : null}
                  </View>
                );
              })}

              {/* Katılım istekleri (yalnızca host) */}
              {isHost && requested.length > 0 ? (
                <>
                  <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
                    Katılmak isteyenler
                  </AppText>
                  {requested.map((entry) => (
                    <View key={entry.participant_id} style={styles.viewerRow}>
                      <Avatar
                        uri={mediaPublicUrl('avatar', entry.avatar_path)}
                        name={personName(entry)}
                        size={32}
                      />
                      <AppText variant="body" numberOfLines={1} style={styles.viewerName}>
                        {personName(entry)}
                      </AppText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${personName(entry)} isteğini kabul et`}
                        disabled={busyAction}
                        onPress={() => void respond(entry.participant_id, true)}
                        style={({ pressed }) => [
                          styles.requestButton,
                          styles.acceptButton,
                          { opacity: pressed ? 0.7 : 1 },
                        ]}
                      >
                        <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${personName(entry)} isteğini reddet`}
                        disabled={busyAction}
                        onPress={() => void respond(entry.participant_id, false)}
                        style={({ pressed }) => [
                          styles.requestButton,
                          styles.declineButton,
                          { opacity: pressed ? 0.7 : 1 },
                        ]}
                      >
                        <Ionicons name="close" size={16} color="#FFFFFF" />
                      </Pressable>
                    </View>
                  ))}
                </>
              ) : null}

              {/* Bekleyen davetler (yalnızca host) */}
              {isHost && invited.length > 0 ? (
                <>
                  <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
                    Davet edildi
                  </AppText>
                  {invited.map((entry) => (
                    <View key={entry.participant_id} style={styles.viewerRow}>
                      <Avatar
                        uri={mediaPublicUrl('avatar', entry.avatar_path)}
                        name={personName(entry)}
                        size={32}
                      />
                      <AppText variant="body" numberOfLines={1} style={styles.viewerName}>
                        {personName(entry)}
                      </AppText>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${personName(entry)} davetini iptal et`}
                        disabled={busyAction}
                        onPress={() => void respond(entry.participant_id, false)}
                        style={({ pressed }) => [
                          styles.requestButton,
                          styles.declineButton,
                          { opacity: pressed ? 0.7 : 1 },
                        ]}
                      >
                        <Ionicons name="close" size={16} color="#FFFFFF" />
                      </Pressable>
                    </View>
                  ))}
                </>
              ) : null}

              {/* İzleyiciler */}
              {viewers.length > 0 ? (
                <>
                  <AppText variant="label" color="textSecondary" style={styles.sectionTitle}>
                    İzleyiciler
                  </AppText>
                  {viewers.map((participant) => (
                    <View key={participant.identity} style={styles.viewerRow}>
                      <View style={styles.viewerAvatar}>
                        <Ionicons name="person" size={16} color="#FFFFFF" />
                      </View>
                      <AppText variant="body" numberOfLines={1} style={styles.viewerName}>
                        {participant.name}
                      </AppText>
                      {isHost ? (
                        <IconButton
                          name="ellipsis-horizontal"
                          accessibilityLabel={`${participant.name} için yönetim menüsü`}
                          size={18}
                          onPress={() => setMenuTarget(participant)}
                        />
                      ) : null}
                    </View>
                  ))}
                </>
              ) : null}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Host ayrılma menüsü */}
      <ActionSheet
        visible={leaveSheetOpen && isHost}
        title="Yayından Ayrıl"
        message="Yayını bitirebilir veya yönetimi devredebilirsin."
        items={[
          {
            key: 'transfer_pick',
            label: 'Yönetimi devret ve ayrıl',
            icon: 'swap-horizontal-outline',
            disabled: guests.length === 0,
            description: guests.length === 0 ? 'Önce konuk davet etmelisin.' : undefined,
          },
          { key: 'end', label: 'Yayını Bitir', icon: 'power', destructive: true },
        ]}
        onSelect={onLeaveSelect}
        onClose={() => setLeaveSheetOpen(false)}
      />

      {/* Konuk ayrılma menüsü */}
      <ActionSheet
        visible={leaveSheetOpen && !isHost}
        title="Ortak Yayından Ayrıl"
        items={[
          {
            key: 'own_stream',
            label: 'Kendi Yayınına Geç',
            icon: 'radio-outline',
            description: 'Ayrılıp yeni bir canlı yayın başlatırsın.',
          },
          { key: 'leave', label: 'Yayından Ayrıl', icon: 'exit-outline' },
        ]}
        onSelect={onGuestLeaveSelect}
        onClose={() => setLeaveSheetOpen(false)}
      />

      {/* Yönetim devri hedef seçimi */}
      <Modal
        visible={transferPickOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setTransferPickOpen(false)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setTransferPickOpen(false)}>
          <Pressable
            style={[styles.modalCard, { backgroundColor: theme.colors.surface }]}
            onPress={(event) => event.stopPropagation()}
          >
            <AppText variant="h3" align="center">
              Yayını Kime Devretmek İstiyorsun?
            </AppText>
            <ScrollView style={styles.modalList}>
              {guests.map((guest) => (
                <Pressable
                  key={guest.participant_id}
                  accessibilityRole="button"
                  accessibilityLabel={`${personName(guest)} kullanıcısına devret`}
                  disabled={busyAction}
                  onPress={() => {
                    void confirm(
                      `Yayın yönetimi ${personName(guest)} kullanıcısına devredilecek ve sen yayından ayrılacaksın.`,
                      'Yayını Devret',
                    ).then((approved) => {
                      if (approved) {
                        void transferAndLeave(guest);
                      }
                    });
                  }}
                  style={({ pressed }) => [styles.viewerRow, { opacity: pressed ? 0.7 : 1 }]}
                >
                  <Avatar
                    uri={mediaPublicUrl('avatar', guest.avatar_path)}
                    name={personName(guest)}
                    size={32}
                  />
                  <AppText variant="body" numberOfLines={1} style={styles.viewerName}>
                    {personName(guest)}
                  </AppText>
                  <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <LiveInviteSheet
        visible={inviteOpen}
        streamId={streamId}
        invited={invited}
        onClose={() => setInviteOpen(false)}
      />

      <LiveGuestMenu
        visible={Boolean(guestMenuTarget)}
        streamId={streamId}
        guest={guestMenuTarget}
        mediaParticipant={
          guestMenuTarget
            ? media.participants.find((item) => item.identity === guestMenuTarget.user_id)
            : null
        }
        onClose={() => setGuestMenuTarget(null)}
        onTransferred={onGuestTransferred}
      />

      <LiveViewerMenu
        visible={Boolean(menuTarget)}
        streamId={streamId}
        participant={menuTarget}
        onClose={() => setMenuTarget(null)}
      />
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
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    gap: 8,
  },
  topSide: { flex: 1, alignItems: 'flex-start' },
  topSideEnd: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  topCenter: { alignItems: 'center', gap: 4 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#E5484D',
  },
  viewerPill: {
    // IconButton'larla aynı yükseklik (44) — üst bardaki butonlarla hizalı durur.
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 44,
    backgroundColor: 'rgba(11,16,32,0.55)',
    borderRadius: 999,
    paddingHorizontal: 12,
  },
  requestBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  requestBadgeText: { fontSize: 10, fontWeight: '700' },
  connecting: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: 'rgba(11,16,32,0.45)',
  },
  inlineControl: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(11,16,32,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '60%',
    borderRadius: 20,
    padding: 18,
    gap: 12,
  },
  modalList: { flexGrow: 0 },
  sectionTitle: { marginTop: 8 },
  viewerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  viewerAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#4169F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerName: { flex: 1 },
  roleBadge: {
    backgroundColor: 'rgba(65,105,245,0.2)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  requestButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  acceptButton: { backgroundColor: '#2F9E44' },
  declineButton: { backgroundColor: '#E5484D' },
});
