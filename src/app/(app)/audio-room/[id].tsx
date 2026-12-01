import { useQueryClient } from '@tanstack/react-query';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, IconButton, Screen } from '@/components/ui';
import { ActionSheet, type ActionSheetItem } from '@/components/ui/ActionSheet';
import { AudioRoomStage } from '@/features/audio-rooms/components/AudioRoomStage';
import { isRoomCastAvailable } from '@/features/audio-rooms/playback/cast-availability';
import { AudioRoomChatOverlay } from '@/features/audio-rooms/components/AudioRoomChatOverlay';
import { AudioRoomPollCard } from '@/features/audio-rooms/components/AudioRoomPollCard';
import {
  assignCohost,
  claimSeat,
  closeRoomPoll,
  createRoomPoll,
  decideSpeakerRequest,
  deleteRoomChatMessage,
  endAudioRoom,
  inviteSpeaker,
  inviteToRoom,
  leadershipClaim,
  leadershipRespond,
  muteMemberMic,
  muteRoomChat,
  pinRoomChatMessage,
  raiseHand,
  removeCohost,
  removeSpeaker,
  respondSpeakerInvite,
  searchAudioRoomInvitees,
  seatSpeaker,
  setRoomSeatMode,
  setRoomType,
  stepDownFromStage,
  unbanMember,
  voteRoomPoll,
  fetchBlockedUserIds,
  joinAudioRoom,
  leaveAudioRoom,
  reportAudioRoom,
  type AudioRoomInviteCandidate,
} from '@/features/audio-rooms/services/audio-room-service';
import { moderateAudioRoom } from '@/features/audio-rooms/services/audio-room-mod-service';
import {
  audioRoomQueryKeys,
  takePendingAudioRoomJoin,
  useAudioRoomBans,
  useAudioRoomDetail,
  useAudioRoomListeners,
  useAudioRoomState,
  useAudioRoomToken,
  useMyAudioMembership,
} from '@/features/audio-rooms/hooks/use-audio-rooms';
import {
  audioRoomMediaHandle,
  useAudioRoomSessionStore,
} from '@/features/audio-rooms/session-store';
import type {
  AudioRoomPerson,
  AudioRoomPoll,
  AudioRoomSeat,
} from '@/features/audio-rooms/types';
import { startDirectConversation } from '@/features/messaging/services/messaging-service';
import {
  fetchFollowingIds,
  fetchProfileById,
  followUser,
  unfollowUser,
} from '@/features/profile/services/social-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useAuthStore } from '@/stores/auth-store';
import { useKeyboard, useKeyboardBottomInset } from '@/providers/keyboard';
import { haptics } from '@/utils/haptics';

// Oda yansıtma: react-native-webview native modülü gerektirir. Lazy import
// sayesinde eski build'lerde (modül yokken) paket hiç yüklenmez; native
// modül mevcutsa kendiliğinden devreye girer.
const RoomCast = lazy(() =>
  import('@/features/audio-rooms/components/RoomCast').then((m) => ({
    default: m.RoomCast,
  })),
);

const BG = '#0B1020';
const HAIRLINE = 'rgba(255,255,255,0.14)';

function personName(person: { first_name?: string | null; last_name?: string | null; username?: string }) {
  const full = `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim();
  return full || person.username || 'Kullanıcı';
}

function roomTypeLabel(type: string): string {
  if (type === 'followers') {
    return 'Takipçilere açık';
  }
  if (type === 'private') {
    return 'Özel oda';
  }
  return 'Herkese açık';
}

// ---------------------------------------------------------------------------
// Üye aksiyon menüsü: profil + moderasyon işlemleri
// ---------------------------------------------------------------------------
function MemberSheet({
  visible,
  person,
  seat,
  isSelf,
  canModerate,
  isOwner,
  roomId,
  onClose,
  onDone,
  onReport,
}: {
  visible: boolean;
  person: AudioRoomPerson | null;
  seat: AudioRoomSeat | null;
  isSelf: boolean;
  canModerate: boolean;
  isOwner: boolean;
  roomId: string;
  onClose: () => void;
  onDone: () => void;
  onReport?: (person: AudioRoomPerson) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  if (!person) {
    return null;
  }

  const run = async (fn: () => Promise<{ ok: boolean; error?: { message?: string } }>) => {
    if (busy) {
      return;
    }
    setBusy(true);
    const result = await fn();
    setBusy(false);
    if (result.ok) {
      onDone();
      onClose();
    } else {
      Alert.alert('İşlem yapılamadı', result.error?.message ?? 'Tekrar dene.');
    }
  };

  const items: ActionSheetItem[] = [];
  items.push({ key: 'profile', label: 'Profili görüntüle', icon: 'person-outline' });
  if (!isSelf) {
    items.push({ key: 'dm', label: 'Özel mesaj gönder', icon: 'chatbubble-outline' });
  }
  if (canModerate && !isSelf) {
    if (seat === 'speaker' || seat === 'listener' || seat === 'cohost') {
      items.push({ key: 'invite_speaker', label: 'Konuşmacı davet et', icon: 'mic-outline' });
    }
    if (seat === 'listener') {
      items.push({ key: 'seat_now', label: 'Sahneye oturt (onaysız)', icon: 'mic-circle-outline' });
    }
    if (seat === 'speaker') {
      items.push({ key: 'remove_speaker', label: 'Sahneden indir', icon: 'arrow-down-outline' });
    }
    if ((seat === 'speaker' || seat === 'cohost') && person.user_id) {
      items.push({ key: 'mute_mic', label: 'Mikrofonu kapat', icon: 'mic-off-outline' });
      items.push({ key: 'unmute_mic', label: 'Mikrofonu aç', icon: 'mic-outline' });
    }
    if (isOwner && seat !== 'cohost') {
      items.push({ key: 'make_cohost', label: 'Yardımcı lider yap', icon: 'shield-outline' });
    }
    if (isOwner && seat === 'cohost') {
      items.push({ key: 'remove_cohost', label: 'Yardımcı liderlikten al', icon: 'shield-outline' });
    }
    if (seat !== 'owner') {
      items.push({ key: 'kick', label: 'Odadan çıkar', icon: 'exit-outline' });
      items.push({ key: 'ban', label: 'Odayı engelle', icon: 'ban-outline', destructive: true });
      items.push({ key: 'chat_mute_5', label: 'Sohbeti 5 dk kısıtla', icon: 'chatbox-ellipses-outline' });
      items.push({ key: 'chat_mute_15', label: 'Sohbeti 15 dk kısıtla', icon: 'chatbox-ellipses-outline' });
      items.push({ key: 'chat_mute_60', label: 'Sohbeti 1 saat kısıtla', icon: 'chatbox-ellipses-outline' });
      items.push({ key: 'chat_mute_inf', label: 'Sohbeti süresiz kısıtla', icon: 'chatbox-ellipses-outline', destructive: true });
    }
  }
  if (!isSelf && onReport) {
    items.push({ key: 'report', label: 'Şikâyet et', icon: 'flag-outline', destructive: true });
  }

  const handleSelect = async (key: string) => {
    switch (key) {
      case 'profile': {
        const username = person.username;
        if (username) {
          router.push(`/profile/${username}` as never);
        }
        onClose();
        return;
      }
      case 'dm': {
        const result = await startDirectConversation(person.user_id);
        if (result.ok) {
          router.push(`/chat/${result.data.id}` as never);
          onClose();
        } else {
          Alert.alert('Mesaj gönderilemedi', 'Kullanıcıya mesaj atılamıyor.');
        }
        return;
      }
      case 'invite_speaker':
        await run(() => inviteSpeaker(roomId, person.user_id));
        return;
      case 'seat_now':
        await run(() => seatSpeaker(roomId, person.user_id));
        return;
      case 'remove_speaker':
        await run(() => removeSpeaker(roomId, person.user_id));
        return;
      case 'mute_mic':
        await run(() => moderateAudioRoom({ roomId, targetId: person.user_id, action: 'mute_mic' }));
        await run(() => muteMemberMic(roomId, person.user_id, true));
        return;
      case 'unmute_mic':
        await run(() => moderateAudioRoom({ roomId, targetId: person.user_id, action: 'unmute_mic' }));
        await run(() => muteMemberMic(roomId, person.user_id, false));
        return;
      case 'make_cohost':
        await run(() => assignCohost(roomId, person.user_id));
        return;
      case 'remove_cohost':
        await run(() => removeCohost(roomId, person.user_id));
        return;
      case 'kick':
        await run(() => moderateAudioRoom({ roomId, targetId: person.user_id, action: 'kick' }));
        return;
      case 'ban':
        await run(() => moderateAudioRoom({ roomId, targetId: person.user_id, action: 'ban' }));
        return;
      case 'chat_mute_5':
        await run(() => muteRoomChat(roomId, person.user_id, 5));
        return;
      case 'chat_mute_15':
        await run(() => muteRoomChat(roomId, person.user_id, 15));
        return;
      case 'chat_mute_60':
        await run(() => muteRoomChat(roomId, person.user_id, 60));
        return;
      case 'chat_mute_inf':
        await run(() => muteRoomChat(roomId, person.user_id, null));
        return;
      case 'report': {
        onClose();
        onReport?.(person);
        return;
      }
      default:
        onClose();
    }
  };

  return (
    <ActionSheet
      visible={visible}
      title={personName(person)}
      message={seat ? `Rol: ${seat === 'owner' ? 'Oda Sahibi' : seat === 'cohost' ? 'Yardımcı Lider' : seat === 'speaker' ? 'Konuşmacı' : 'Dinleyici'}` : undefined}
      items={items}
      onSelect={(key) => void handleSelect(key)}
      onClose={onClose}
    />
  );
}

// ---------------------------------------------------------------------------
// Profil önizleme kartı: avatar/dinleyici/sahne dokunuşunda alttan açılır.
// Profil detayı + hızlı eylemler; moderasyon "Diğer işlemler"e devredilir.
// ---------------------------------------------------------------------------
function ProfilePeekSheet({
  visible,
  person,
  seat,
  isSelf,
  onClose,
  onOpenProfile,
  onOpenActions,
  onMessage,
}: {
  visible: boolean;
  person: AudioRoomPerson | null;
  seat: AudioRoomSeat | 'listener' | null;
  isSelf: boolean;
  onClose: () => void;
  onOpenProfile: () => void;
  onOpenActions: () => void;
  onMessage: () => void;
}) {
  const [profile, setProfile] = useState<{
    bio: string | null;
    city: string | null;
    followers_count: number;
    is_verified: boolean;
  } | null>(null);
  const [following, setFollowing] = useState<boolean | null>(null);
  const [followBusy, setFollowBusy] = useState(false);

  useEffect(() => {
    if (!visible || !person) {
      return;
    }
    let cancelled = false;
    void fetchProfileById(person.user_id).then((result) => {
      if (!cancelled && result.ok && result.data) {
        setProfile({
          bio: result.data.bio ?? null,
          city: result.data.city ?? null,
          followers_count: result.data.followers_count ?? 0,
          is_verified: Boolean(result.data.is_verified),
        });
      }
    });
    void fetchFollowingIds().then((ids) => {
      if (!cancelled) {
        setFollowing(ids.includes(person.user_id));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, person]);

  if (!person) {
    return null;
  }

  const name = personName(person);
  const roleLabel =
    seat === 'owner'
      ? 'Oda Sahibi'
      : seat === 'cohost'
        ? 'Yardımcı Lider'
        : seat === 'speaker'
          ? 'Konuşmacı'
          : 'Dinleyici';

  const toggleFollow = async () => {
    if (followBusy || following === null) {
      return;
    }
    setFollowBusy(true);
    const result = following ? await unfollowUser(person.user_id) : await followUser(person.user_id);
    setFollowBusy(false);
    if (result.ok) {
      setFollowing(!following);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: 24 }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.peekHeader}>
            <Avatar
              uri={mediaPublicUrl('avatar', person.avatar_path)}
              name={name}
              size={64}
            />
            <View style={styles.peekInfo}>
              <View style={styles.peekNameRow}>
                <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                  {name}
                </AppText>
                {(profile?.is_verified ?? person.is_verified) ? (
                  <Ionicons name="checkmark-circle" size={15} color="#7FB2FF" />
                ) : null}
              </View>
              <AppText variant="caption" color="rgba(255,255,255,0.6)" numberOfLines={1}>
                @{person.username}
              </AppText>
              <View style={styles.peekRoleBadge}>
                <AppText variant="caption" color="#8FB8FF">
                  {roleLabel} · {profile ? `${profile.followers_count} bağlantı` : ''}
                </AppText>
              </View>
            </View>
          </View>

          {profile?.bio ? (
            <AppText variant="caption" color="rgba(255,255,255,0.75)" style={styles.peekBio}>
              {profile.bio}
            </AppText>
          ) : null}
          {profile?.city ? (
            <AppText variant="caption" color="rgba(255,255,255,0.5)" style={styles.peekCity}>
              <Ionicons name="location-outline" size={11} color="rgba(255,255,255,0.5)" /> {profile.city}
            </AppText>
          ) : null}

          <View style={styles.peekActions}>
            {!isSelf ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  onPress={onMessage}
                  style={styles.peekAction}
                >
                  <Ionicons name="chatbubble-outline" size={16} color="#FFFFFF" />
                  <AppText variant="label" color="#FFFFFF">Mesaj</AppText>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void toggleFollow()}
                  disabled={followBusy || following === null}
                  style={styles.peekAction}
                >
                  <Ionicons
                    name={following ? 'person-remove-outline' : 'person-add-outline'}
                    size={16}
                    color="#FFFFFF"
                  />
                  <AppText variant="label" color="#FFFFFF">
                    {following ? 'Bağlantıyı kaldır' : 'Bağlantı kur'}
                  </AppText>
                </Pressable>
              </>
            ) : null}
            <Pressable accessibilityRole="button" onPress={onOpenProfile} style={styles.peekAction}>
              <Ionicons name="person-outline" size={16} color="#FFFFFF" />
              <AppText variant="label" color="#FFFFFF">Profil</AppText>
            </Pressable>
            {!isSelf ? (
              <Pressable accessibilityRole="button" onPress={onOpenActions} style={styles.peekAction}>
                <Ionicons name="ellipsis-horizontal" size={16} color="#FFFFFF" />
                <AppText variant="label" color="#FFFFFF">İşlemler</AppText>
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Katılımcı yönetim sayfası (modlar): istekler + dinleyiciler + anket
// ---------------------------------------------------------------------------
function ManagementSheet({
  visible,
  roomId,
  state,
  onClose,
  onSelectPerson,
  onInvite,
}: {
  visible: boolean;
  roomId: string;
  state: NonNullable<ReturnType<typeof useAudioRoomState>['data']> | null;
  onClose: () => void;
  onSelectPerson: (person: AudioRoomPerson, seat: AudioRoomSeat | 'listener') => void;
  /** Özel odalarda "Kişi davet et" satırı; diğer türlerde gizlenir. */
  onInvite?: () => void;
}) {
  const listeners = useAudioRoomListeners(roomId, visible);
  const bans = useAudioRoomBans(roomId, visible);
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<'requests' | 'people' | 'bans'>('requests');
  const requests = state?.pending_requests ?? [];
  const invites = state?.pending_invites ?? [];

  const decide = async (userId: string, accept: boolean) => {
    const result = await decideSpeakerRequest(roomId, userId, accept);
    if (!result.ok) {
      Alert.alert('İşlem yapılamadı', 'Tekrar dene.');
    }
  };

  const unban = async (userId: string) => {
    const result = await unbanMember(roomId, userId);
    if (result.ok) {
      void bans.refetch();
    } else {
      Alert.alert('İşlem yapılamadı', 'Tekrar dene.');
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: 24 }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <AppText variant="bodyStrong" color="#FFFFFF">
              Oda Yönetimi
            </AppText>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={20} color="rgba(255,255,255,0.7)" />
            </Pressable>
          </View>

          <View style={styles.sheetTabs}>
            <Pressable
              style={[styles.sheetTab, tab === 'requests' && styles.sheetTabActive]}
              onPress={() => setTab('requests')}
            >
              <AppText variant="label" color={tab === 'requests' ? '#FFFFFF' : 'rgba(255,255,255,0.55)'}>
                İstekler{requests.length > 0 ? ` (${requests.length})` : ''}
              </AppText>
            </Pressable>
            <Pressable
              style={[styles.sheetTab, tab === 'people' && styles.sheetTabActive]}
              onPress={() => setTab('people')}
            >
              <AppText variant="label" color={tab === 'people' ? '#FFFFFF' : 'rgba(255,255,255,0.55)'}>
                Katılımcılar
              </AppText>
            </Pressable>
            <Pressable
              style={[styles.sheetTab, tab === 'bans' && styles.sheetTabActive]}
              onPress={() => setTab('bans')}
            >
              <AppText variant="label" color={tab === 'bans' ? '#FFFFFF' : 'rgba(255,255,255,0.55)'}>
                Yasaklılar{bans.data && bans.data.length > 0 ? ` (${bans.data.length})` : ''}
              </AppText>
            </Pressable>
          </View>

          {/* Koltuk modu: 'open' dinleyici dokununca anında oturur,
              'approval' mod onayı ister. Sahip + yardımcı lider değiştirebilir. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Koltuk izni modunu değiştir"
            onPress={() => {
              haptics.tap();
              const next = state?.room.seat_mode === 'approval' ? 'open' : 'approval';
              void setRoomSeatMode(roomId, next).then((result) => {
                if (result.ok) {
                  void queryClient.invalidateQueries({
                    queryKey: audioRoomQueryKeys.state(roomId),
                  });
                } else {
                  Alert.alert('Güncellenemedi', 'Tekrar dene.');
                }
              });
            }}
            style={styles.seatModeRow}
          >
            <Ionicons
              name={state?.room.seat_mode === 'approval' ? 'hand-left-outline' : 'mic-outline'}
              size={16}
              color="#8FB8FF"
            />
            <AppText variant="label" color="#8FB8FF" style={{ flex: 1 }}>
              Koltuk izni:{' '}
              {state?.room.seat_mode === 'approval'
                ? 'İzinli — onay gerekir'
                : 'İzinsiz — herkes oturabilir'}
            </AppText>
            <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.35)" />
          </Pressable>

          {tab === 'requests' ? (
            <ScrollView contentContainerStyle={styles.sheetList}>
              {requests.length === 0 && invites.length === 0 ? (
                <AppText variant="caption" color="rgba(255,255,255,0.5)" align="center" style={styles.sheetEmpty}>
                  Bekleyen istek veya davet yok.
                </AppText>
              ) : null}
              {requests.map((person) => (
                <View key={person.user_id} style={styles.requestRow}>
                  <Avatar
                    uri={mediaPublicUrl('avatar', person.avatar_path)}
                    name={personName(person)}
                    size={36}
                  />
                  <View style={styles.requestInfo}>
                    <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                      {personName(person)}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.55)">
                      Konuşmacı olmak istiyor
                    </AppText>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Kabul et"
                    onPress={() => void decide(person.user_id, true)}
                    style={styles.acceptButton}
                  >
                    <Ionicons name="checkmark" size={16} color="#FFFFFF" />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Reddet"
                    onPress={() => void decide(person.user_id, false)}
                    style={styles.rejectButton}
                  >
                    <Ionicons name="close" size={16} color="#FFFFFF" />
                  </Pressable>
                </View>
              ))}
              {invites.map((person) => (
                <View key={person.user_id} style={styles.requestRow}>
                  <Avatar
                    uri={mediaPublicUrl('avatar', person.avatar_path)}
                    name={personName(person)}
                    size={36}
                  />
                  <View style={styles.requestInfo}>
                    <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                      {personName(person)}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.55)">
                      Konuşmacı daveti gönderildi
                    </AppText>
                  </View>
                </View>
              ))}
            </ScrollView>
          ) : tab === 'bans' ? (
            <FlatList
              data={bans.data ?? []}
              keyExtractor={(item) => item.user_id}
              contentContainerStyle={styles.sheetList}
              renderItem={({ item }) => (
                <View style={styles.personRow}>
                  <Avatar
                    uri={mediaPublicUrl('avatar', item.avatar_path)}
                    name={personName(item)}
                    size={36}
                  />
                  <View style={styles.requestInfo}>
                    <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                      {personName(item)}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.55)" numberOfLines={1}>
                      @{item.username}
                      {item.reason ? ` · ${item.reason}` : ''}
                    </AppText>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Yasağı kaldır"
                    onPress={() => void unban(item.user_id)}
                    style={styles.unbanButton}
                  >
                    <AppText variant="label" color="#FFFFFF">
                      Affet
                    </AppText>
                  </Pressable>
                </View>
              )}
              ListEmptyComponent={
                bans.isLoading ? (
                  <ActivityIndicator color="#8FB8FF" style={styles.sheetEmpty} />
                ) : (
                  <AppText variant="caption" color="rgba(255,255,255,0.5)" align="center" style={styles.sheetEmpty}>
                    Yasaklı kullanıcı yok.
                  </AppText>
                )
              }
            />
          ) : (
            <FlatList
              data={listeners.data?.items ?? []}
              keyExtractor={(item) => item.user_id}
              contentContainerStyle={styles.sheetList}
              ListHeaderComponent={
                state?.room.room_type === 'private' && onInvite ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      haptics.tap();
                      onInvite();
                    }}
                    style={styles.pollCreateRow}
                  >
                    <Ionicons name="person-add-outline" size={16} color="#8FB8FF" />
                    <AppText variant="label" color="#8FB8FF">
                      Kişi davet et
                    </AppText>
                  </Pressable>
                ) : null
              }
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    haptics.tap();
                    onSelectPerson(item, 'listener');
                  }}
                  style={styles.personRow}
                >
                  <Avatar
                    uri={mediaPublicUrl('avatar', item.avatar_path)}
                    name={personName(item)}
                    size={36}
                  />
                  <View style={styles.requestInfo}>
                    <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                      {personName(item)}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.55)">
                      @{item.username}
                    </AppText>
                  </View>
                  {item.hand_raised ? (
                    <Ionicons name="hand-left" size={14} color="#F5C518" />
                  ) : null}
                  <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.35)" />
                </Pressable>
              )}
              ListEmptyComponent={
                <AppText variant="caption" color="rgba(255,255,255,0.5)" align="center" style={styles.sheetEmpty}>
                  Dinleyici yok.
                </AppText>
              }
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Dinleyici listesi sheet'i: Android'de şerit kaldırıldığı için üst bardaki
// buton bunu açar; iOS'ta şerit yine de görünür.
// ---------------------------------------------------------------------------
function ListenersSheet({
  visible,
  total,
  items,
  onClose,
  onSelectPerson,
}: {
  visible: boolean;
  total: number;
  items: AudioRoomPerson[];
  onClose: () => void;
  onSelectPerson: (person: AudioRoomPerson) => void;
}) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.sheetBackdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: 24 }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <AppText variant="bodyStrong" color="#FFFFFF">
              Dinleyiciler{total > 0 ? ` (${total.toLocaleString('tr-TR')})` : ''}
            </AppText>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={20} color="rgba(255,255,255,0.7)" />
            </Pressable>
          </View>
          <FlatList
            data={items}
            keyExtractor={(item) => item.user_id}
            contentContainerStyle={styles.sheetList}
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  haptics.tap();
                  onClose();
                  onSelectPerson(item);
                }}
                style={styles.personRow}
              >
                <Avatar
                  uri={mediaPublicUrl('avatar', item.avatar_path)}
                  name={personName(item)}
                  size={36}
                />
                <View style={styles.requestInfo}>
                  <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                    {personName(item)}
                  </AppText>
                  <AppText variant="caption" color="rgba(255,255,255,0.55)">
                    @{item.username}
                  </AppText>
                </View>
                {item.hand_raised ? (
                  <Ionicons name="hand-left" size={14} color="#F5C518" />
                ) : null}
                <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.35)" />
              </Pressable>
            )}
            ListEmptyComponent={
              <AppText variant="caption" color="rgba(255,255,255,0.5)" align="center" style={styles.sheetEmpty}>
                Dinleyici yok.
              </AppText>
            }
          />
        </View>
      </View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Anket oluşturma sheet'i
// ---------------------------------------------------------------------------
function PollCreateSheet({
  visible,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  onClose: () => void;
  onSubmit: (question: string, options: string[], minutes: number) => Promise<boolean>;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [minutes, setMinutes] = useState(10);
  const [busy, setBusy] = useState(false);
  const keyboardInset = useKeyboardBottomInset();

  const durations = [5, 10, 30, 60];

  const submit = async () => {
    const cleanOptions = options.map((option) => option.trim()).filter(Boolean);
    if (!question.trim() || cleanOptions.length < 2 || busy) {
      return;
    }
    setBusy(true);
    const okResult = await onSubmit(question.trim(), cleanOptions, minutes);
    setBusy(false);
    if (okResult) {
      setQuestion('');
      setOptions(['', '']);
      setMinutes(10);
      onClose();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Animated.View style={[styles.sheetBackdrop, keyboardInset]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: 24 }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <AppText variant="bodyStrong" color="#FFFFFF">
              Canlı Anket
            </AppText>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={20} color="rgba(255,255,255,0.7)" />
            </Pressable>
          </View>

          <View style={styles.pollForm}>
            <TextInput
              value={question}
              onChangeText={setQuestion}
              placeholder="Anket sorusu"
              placeholderTextColor="rgba(255,255,255,0.35)"
              maxLength={200}
              style={styles.pollInput}
            />
            {options.map((option, index) => (
              <TextInput
                key={index}
                value={option}
                onChangeText={(text) =>
                  setOptions((current) => current.map((item, i) => (i === index ? text : item)))
                }
                placeholder={`Seçenek ${index + 1}`}
                placeholderTextColor="rgba(255,255,255,0.35)"
                maxLength={100}
                style={styles.pollInput}
              />
            ))}
            {options.length < 6 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setOptions((current) => [...current, ''])}
                style={styles.addOptionButton}
              >
                <Ionicons name="add" size={14} color="#8FB8FF" />
                <AppText variant="label" color="#8FB8FF">
                  Seçenek ekle
                </AppText>
              </Pressable>
            ) : null}

            <AppText variant="caption" color="rgba(255,255,255,0.55)" style={styles.durationLabel}>
              Süre
            </AppText>
            <View style={styles.durationRow}>
              {durations.map((duration) => (
                <Pressable
                  key={duration}
                  accessibilityRole="button"
                  onPress={() => setMinutes(duration)}
                  style={[styles.durationChip, minutes === duration && styles.durationChipActive]}
                >
                  <AppText
                    variant="label"
                    color={minutes === duration ? '#FFFFFF' : 'rgba(255,255,255,0.6)'}
                  >
                    {duration} dk
                  </AppText>
                </Pressable>
              ))}
            </View>

            <Pressable
              accessibilityRole="button"
              onPress={() => void submit()}
              disabled={busy}
              style={[styles.pollSubmit, busy && { opacity: 0.5 }]}
            >
              {busy ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <AppText variant="button" color="#FFFFFF">
                  Anketi başlat
                </AppText>
              )}
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Kişi daveti sheet'i (private oda / modlar)
// ---------------------------------------------------------------------------
function InviteSheet({
  visible,
  roomId,
  onClose,
  onInvited,
}: {
  visible: boolean;
  roomId: string;
  onClose: () => void;
  onInvited: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AudioRoomInviteCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const keyboardInset = useKeyboardBottomInset();

  useEffect(() => {
    if (!visible) {
      return;
    }
    const term = query.trim();
    const delay = term.length < 2 ? 0 : 350;
    const handle = setTimeout(async () => {
      if (term.length < 2) {
        setResults([]);
        setSearching(false);
        return;
      }
      setSearching(true);
      const result = await searchAudioRoomInvitees(term);
      setSearching(false);
      if (result.ok) {
        setResults(result.data);
      }
    }, delay);
    return () => clearTimeout(handle);
  }, [query, visible]);

  const invite = async (userId: string) => {
    setBusyId(userId);
    const result = await inviteToRoom(roomId, userId);
    setBusyId(null);
    if (result.ok) {
      Alert.alert('Davet gönderildi', 'Kullanıcıya bildirim iletildi.');
      onInvited();
    } else {
      Alert.alert('Davet gönderilemedi', 'Kullanıcı zaten odada veya engelli.');
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Animated.View style={[styles.sheetBackdrop, keyboardInset]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[styles.sheet, { paddingBottom: 24 }]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeader}>
            <AppText variant="bodyStrong" color="#FFFFFF">
              Kişi davet et
            </AppText>
            <Pressable accessibilityRole="button" onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={20} color="rgba(255,255,255,0.7)" />
            </Pressable>
          </View>
          <View style={styles.searchRow}>
            <Ionicons name="search" size={16} color="rgba(255,255,255,0.45)" />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Kullanıcı adı ara..."
              placeholderTextColor="rgba(255,255,255,0.35)"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.searchInput}
            />
            {searching ? <ActivityIndicator size="small" color="#8FB8FF" /> : null}
          </View>
          <FlatList
            data={results}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.sheetList}
            renderItem={({ item }) => {
              const name = personName(item);
              return (
                <View style={styles.personRow}>
                  <Avatar
                    uri={mediaPublicUrl('avatar', item.avatar_path)}
                    name={name}
                    size={36}
                  />
                  <View style={styles.requestInfo}>
                    <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
                      {name}
                    </AppText>
                    <AppText variant="caption" color="rgba(255,255,255,0.55)">
                      @{item.username}
                    </AppText>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Davet et"
                    disabled={busyId === item.id}
                    onPress={() => void invite(item.id)}
                    style={styles.inviteButton}
                  >
                    {busyId === item.id ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <AppText variant="label" color="#FFFFFF">
                        Davet et
                      </AppText>
                    )}
                  </Pressable>
                </View>
              );
            }}
            ListEmptyComponent={
              query.trim().length >= 2 && !searching ? (
                <AppText variant="caption" color="rgba(255,255,255,0.5)" align="center" style={styles.sheetEmpty}>
                  Sonuç bulunamadı.
                </AppText>
              ) : undefined
            }
          />
        </View>
      </Animated.View>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Ana ekran
// ---------------------------------------------------------------------------
export default function AudioRoomScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ id?: string; joined?: string }>();
  const roomId = params.id ?? null;
  const uid = useAuthStore((state) => state.session?.user?.id) ?? null;
  const queryClient = useQueryClient();

  // Odaya giriş otomatik: karttan tıklayınca join çoktan başlatılmış olur
  // (prefetchAudioRoomEntry); burada yalnızca sonucu beklenir.
  const [joinedFlag, setJoinedFlag] = useState(Boolean(params.joined));
  const joinAttemptedRef = useRef(false);
  // ?joined=1 ile gelindiyse join promise'i çözülene kadar "üye" sayılmaz;
  // aksi halde state/token sorguları üyelik satırı oluşmadan ateşlenir.
  const [joinReady, setJoinReady] = useState(!params.joined);
  // Medya durumu global oturum store'undan gelir; LiveKit bağlantısı
  // AudioRoomSessionHost'ta yaşar, ekran yalnızca UI'dır.
  const media = useAudioRoomSessionStore((state) => state.media);
  const activateSession = useAudioRoomSessionStore((state) => state.activate);
  const deactivateSession = useAudioRoomSessionStore((state) => state.deactivate);
  const [chatVisible, setChatVisible] = useState(false);
  const [controlsHeight, setControlsHeight] = useState(96);
  const [listenersSheetOpen, setListenersSheetOpen] = useState(false);
  const [managementOpen, setManagementOpen] = useState(false);
  const [pollSheetOpen, setPollSheetOpen] = useState(false);
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [memberTarget, setMemberTarget] = useState<{ person: AudioRoomPerson; seat: AudioRoomSeat | 'listener' } | null>(null);
  const [peekTarget, setPeekTarget] = useState<{ person: AudioRoomPerson; seat: AudioRoomSeat | 'listener' } | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState<string>('other');
  const [reportDesc, setReportDesc] = useState('');
  const [reportSubjectId, setReportSubjectId] = useState<string | null>(null);
  const [ownerSheetOpen, setOwnerSheetOpen] = useState(false);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [audioQuality, setAudioQuality] = useState<'auto' | 'standard' | 'high'>('auto');
  const [micSheetOpen, setMicSheetOpen] = useState(false);
  const [joinCards, setJoinCards] = useState<{ key: string; person: AudioRoomPerson }[]>([]);
  const [blockedBannerDismissed, setBlockedBannerDismissed] = useState(false);
  const seenPeopleRef = useRef<Set<string> | null>(null);

  // Sohbet kısıtı gibi zaman bazlı durumlar için 30sn'lik tick.
  useEffect(() => {
    const handle = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(handle);
  }, []);

  const myMembership = useMyAudioMembership(uid);
  // joined bayrağı veya üyelik satırı aktifse odaya girmiş sayılır.
  const isMember =
    joinReady &&
    (joinedFlag || myMembership?.status === 'active' || myMembership?.status === 'invited');

  // Dokunuş anında başlatılan join'in sonucunu bekle. Başarısızsa normal
  // otomatik katılım akışına düşülür (detay kontrolü + hata uyarısı orada).
  useEffect(() => {
    if (!params.joined || !roomId) {
      return;
    }
    // create.tsx veya doğrudan link: bekleyen join yoksa bayrağa güven.
    const pending = takePendingAudioRoomJoin(roomId) ?? Promise.resolve({ ok: true });
    void pending.then(({ ok }) => {
      if (!ok) {
        setJoinedFlag(false);
      }
      setJoinReady(true);
    });
  }, [params.joined, roomId]);

  const detail = useAudioRoomDetail(roomId);
  const state = useAudioRoomState(roomId, isMember);
  const listeners = useAudioRoomListeners(roomId, isMember);
  const token = useAudioRoomToken(roomId, isMember && state.isSuccess);

  const { height: keyboardHeight } = useKeyboard();
  // Sahnedeki boş alana dokunma: klavye açıkken önce klavyeyi kapatır,
  // değilse sohbet katmanını açar/kapatır (canlı yayın davranışı).
  const toggleChat = useCallback(() => {
    if (keyboardHeight.value > 0) {
      Keyboard.dismiss();
      return;
    }
    haptics.tap();
    setChatVisible((value) => !value);
  }, [keyboardHeight]);

  // Token alınamazsa sonsuz "bağlanılıyor" ekranında kalınmasın.
  useEffect(() => {
    if (isMember && token.isError) {
      Alert.alert('Bağlanılamadı', 'Odaya bağlanılamadı, tekrar dene.');
      deactivateSession();
      router.back();
    }
  }, [isMember, token.isError, router, deactivateSession]);

  // Oturumu global host'a devret: token + oda bilgisi hazır olunca
  // activate edilir. Ekrandan çıkılsa bile (mini player) ses sürer.
  useEffect(() => {
    if (!roomId || !isMember || !token.data || !state.data) {
      return;
    }
    activateSession({
      roomId,
      title: state.data.room.title || 'Ses Odası',
      ownerName: state.data.owner ? personName(state.data.owner) : 'Sahip',
      ownerAvatarPath: state.data.owner?.avatar_path ?? null,
      serverUrl: token.data.url,
      token: token.data.token,
      canPublish: token.data.canPublish,
      micMuted: token.data.micMuted,
    });
  }, [roomId, isMember, token.data, state.data, activateSession]);

  // Otomatik katılım: önizleme ekranı yok; detay yüklenince join çağrılır.
  // Özel/takipçi odasında yetki yoksa sunucu reddeder → geri dönülür.
  useEffect(() => {
    if (!roomId || isMember || joinAttemptedRef.current || !detail.data) {
      return;
    }
    joinAttemptedRef.current = true;
    if (!detail.data.can_join) {
      Alert.alert('Katılınamadı', 'Bu oda davet veya takip gerektiriyor.');
      router.back();
      return;
    }
    void joinAudioRoom(roomId).then((result) => {
      if (result.ok) {
        setJoinedFlag(true);
        void queryClient.invalidateQueries({
          queryKey: [...audioRoomQueryKeys.myMembership, uid ?? 'none'],
        });
      } else {
        Alert.alert('Katılınamadı', result.error.message || 'Oda dolu veya erişim yok.');
        router.back();
      }
    });
  }, [roomId, isMember, detail.data, uid, queryClient, router]);

  // Koltuk değişimi (dinleyici→konuşmacı vb.) token'ı yeniden ister:
  // canPublish yalnızca yeni token'la açılır.
  const prevSeatRef = useRef<string | null>(null);
  useEffect(() => {
    const seat = state.data?.me?.seat ?? null;
    if (
      roomId &&
      prevSeatRef.current !== null &&
      prevSeatRef.current !== seat
    ) {
      void queryClient.invalidateQueries({
        queryKey: audioRoomQueryKeys.token(roomId),
      });
    }
    prevSeatRef.current = seat;
  }, [state.data?.me?.seat, roomId, queryClient]);

  // Engellenen kullanıcılar: sohbet + sahne gizleme.
  useEffect(() => {
    void fetchBlockedUserIds().then((result) => {
      if (result.ok) {
        setBlockedIds(new Set(result.data));
      }
    });
  }, []);

  // Oda kapandıysa çık (oturum da kapatılır — host medya bağlantısını keser).
  useEffect(() => {
    if (state.data && state.data.room.status !== 'live') {
      Alert.alert('Oda sona erdi', 'Bu ses odası kapatıldı.');
      deactivateSession();
      router.back();
    }
  }, [state.data, router, deactivateSession]);

  const me = state.data?.me;
  const canModerate = Boolean(me?.can_moderate);
  const isOwner = Boolean(me?.is_owner);
  const onStage = me?.seat === 'owner' || me?.seat === 'cohost' || me?.seat === 'speaker';

  // Konuşma/sahne eşlemesi: LiveKit participant identity = user_id.
  const speakingMap = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const participant of media.participants) {
      if (participant.speaking) {
        map[participant.identity] = true;
      }
    }
    return map;
  }, [media.participants]);

  const micMutedById = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const person of [
      ...(state.data?.cohosts ?? []),
      ...(state.data?.speakers ?? []),
    ]) {
      if (person.mic_muted) {
        map[person.user_id] = true;
      }
    }
    if (state.data?.owner?.mic_muted) {
      map[state.data.owner.user_id] = true;
    }
    return map;
  }, [state.data]);

  // Engellenen kullanıcıları sahneden de gizle (spec §12).
  const visibleOwner = state.data?.owner && !blockedIds.has(state.data.owner.user_id)
    ? state.data.owner
    : null;
  const visibleCohosts = (state.data?.cohosts ?? []).filter((p) => !blockedIds.has(p.user_id));
  const visibleSpeakers = (state.data?.speakers ?? []).filter((p) => !blockedIds.has(p.user_id));

  const peopleById = useMemo(() => {
    const map = new Map<string, AudioRoomPerson>();
    if (state.data?.owner) {
      map.set(state.data.owner.user_id, state.data.owner);
    }
    for (const person of [...(state.data?.cohosts ?? []), ...(state.data?.speakers ?? [])]) {
      map.set(person.user_id, person);
    }
    for (const person of listeners.data?.items ?? []) {
      map.set(person.user_id, person);
    }
    return map;
  }, [state.data, listeners.data]);

  // Sohbet girişinin solundaki dinleyici önizlemesi: ilk 3 avatar.
  const listenerPreview = useMemo(
    () =>
      (listeners.data?.items ?? [])
        .slice(0, 3)
        .map((person) => ({
          uri: mediaPublicUrl('avatar', person.avatar_path),
          name: personName(person),
        })),
    [listeners.data],
  );

  // Yeni katılımcı giriş kartları: ilk veri yüklemesinde mevcut kadro
  // "görülmüş" sayılır; sonradan listeye girenler için kısa kart gösterilir.
  useEffect(() => {
    if (!state.data) {
      return;
    }
    const people: AudioRoomPerson[] = [];
    if (state.data.owner) {
      people.push(state.data.owner);
    }
    people.push(...state.data.cohosts, ...state.data.speakers);
    people.push(...(listeners.data?.items ?? []));
    const ids = people.map((person) => person.user_id).filter(Boolean);

    if (seenPeopleRef.current === null) {
      seenPeopleRef.current = new Set(ids);
      return;
    }
    const seen = seenPeopleRef.current;
    const fresh = people.filter(
      (person) => person.user_id && person.user_id !== uid && !seen.has(person.user_id),
    );
    for (const id of ids) {
      seen.add(id);
    }
    if (fresh.length === 0) {
      return;
    }
    const cards = fresh.slice(0, 3).map((person) => ({
      key: `${person.user_id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      person,
    }));
    setJoinCards((current) => [...current, ...cards].slice(-3));
    for (const card of cards) {
      setTimeout(() => {
        setJoinCards((current) => current.filter((item) => item.key !== card.key));
      }, 4_000);
    }
  }, [state.data, listeners.data, uid]);

  // Odada engellediğin biri var mı? (spec §12 — yalnızca sana gösterilir)
  const blockedInRoom = useMemo(() => {
    if (blockedIds.size === 0 || !state.data) {
      return false;
    }
    const all: AudioRoomPerson[] = [];
    if (state.data.owner) {
      all.push(state.data.owner);
    }
    all.push(...state.data.cohosts, ...state.data.speakers, ...(listeners.data?.items ?? []));
    return all.some((person) => blockedIds.has(person.user_id));
  }, [blockedIds, state.data, listeners.data]);

  // Gerçek ayrılma: üyelik kapatılır + global oturum düşürülür (medya
  // bağlantısı host'ta kesilir). Üst bardaki geri/gestures ise yalnızca
  // ekranı kapatır — ses mini player'da sürer.
  const leave = useCallback(async () => {
    if (roomId) {
      void leaveAudioRoom(roomId);
    }
    deactivateSession();
    router.back();
  }, [roomId, router, deactivateSession]);

  const toggleMic = async () => {
    const next = !media.micEnabled;
    await audioRoomMediaHandle.current?.setMicrophoneEnabled(next);
  };

  const changeAudioQuality = async (quality: 'auto' | 'standard' | 'high') => {
    setAudioQuality(quality);
    // 'auto' LiveKit'in kendi adaptasyonuna bırakılır → standard preset.
    await audioRoomMediaHandle.current?.setAudioQuality(quality === 'high' ? 'high' : 'standard');
  };

  const toggleHand = async () => {
    if (!roomId || !me) {
      return;
    }
    const result = await raiseHand(roomId, !me.hand_raised);
    if (!result.ok) {
      Alert.alert('İşlem yapılamadı', 'El kaldırma güncellenemedi.');
    }
  };

  // Boş koltuğa dokunma: 'open' modda anında konuşmacı olunur, 'approval'
  // modda modlara istek gider. Koltuk değişimi members realtime + state
  // yenilemesiyle gelir; token seat-change effect'i de yeniden istenir.
  const claimSeatTap = async () => {
    if (!roomId || !me || me.seat !== 'listener') {
      return;
    }
    const result = await claimSeat(roomId);
    if (!result.ok) {
      Alert.alert(
        'Koltuk alınamadı',
        result.error.message === 'speakers_full'
          ? 'Konuşmacı koltukları dolu.'
          : 'Tekrar dene.',
      );
      return;
    }
    if (result.data.requested) {
      Alert.alert('İstek gönderildi', 'Moderatör onaylarsa koltuğa oturursun.');
    }
  };

  const respondToSpeakerInvite = async (accept: boolean) => {
    if (!roomId) {
      return;
    }
    const result = await respondSpeakerInvite(roomId, accept);
    if (!result.ok) {
      Alert.alert('İşlem yapılamadı', 'Davet güncellenemedi.');
    }
  };

  const stepDown = async () => {
    if (!roomId) {
      return;
    }
    const result = await stepDownFromStage(roomId);
    if (result.ok) {
      await audioRoomMediaHandle.current?.setMicrophoneEnabled(false);
    }
  };

  const endRoom = async () => {
    if (!roomId) {
      return;
    }
    const result = await endAudioRoom(roomId);
    if (result.ok) {
      Alert.alert('Oda kapatıldı', 'Ses odası sona erdi.');
      deactivateSession();
      router.back();
    } else {
      Alert.alert('Kapatılamadı', 'Tekrar dene.');
    }
  };

  const changeRoomType = async (type: 'public' | 'followers' | 'private') => {
    if (!roomId) {
      return;
    }
    const result = await setRoomType(roomId, type);
    if (result.ok) {
      Alert.alert('Güncellendi', `Oda türü: ${roomTypeLabel(type)}`);
    } else {
      Alert.alert('Güncellenemedi', 'Tekrar dene.');
    }
  };

  const submitPoll = async (question: string, options: string[], minutes: number) => {
    if (!roomId) {
      return false;
    }
    const result = await createRoomPoll({ roomId, question, options, minutes });
    if (!result.ok) {
      Alert.alert('Anket oluşturulamadı', 'Soru ve en az 2 seçenek gerekli.');
      return false;
    }
    return true;
  };

  const votePoll = async (poll: AudioRoomPoll, optionId: string) => {
    if (!roomId) {
      return;
    }
    await voteRoomPoll(roomId, poll.id, optionId);
  };

  const closePoll = async (poll: AudioRoomPoll) => {
    if (!roomId) {
      return;
    }
    await closeRoomPoll(roomId, poll.id);
  };

  const openMemberReport = (person: AudioRoomPerson) => {
    setMemberTarget(null);
    setReportSubjectId(person.user_id);
    setReportCategory('other');
    setReportDesc('');
    setReportOpen(true);
  };

  // ---- render -------------------------------------------------------------

  if (!roomId) {
    return (
      <Screen>
        <AppText variant="body" color="textSecondary" align="center" style={{ marginTop: 40 }}>
          Oda bulunamadı.
        </AppText>
      </Screen>
    );
  }

  if (!isMember) {
    // Otomatik katılım deneniyor (veya reddedilip geri dönülüyor).
    return (
      <Screen edges={['top', 'bottom']} style={{ backgroundColor: BG }}>
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <IconButton name="chevron-back" accessibilityLabel="Geri" onPress={() => router.back()} />
          <AppText variant="label" color="rgba(255,255,255,0.7)">
            Ses Odası
          </AppText>
          <View style={{ width: 40 }} />
        </View>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color="#8FB8FF" />
          <AppText variant="caption" color="rgba(255,255,255,0.55)">
            Odaya katılınıyor...
          </AppText>
        </View>
      </Screen>
    );
  }

  if (state.isLoading || !state.data || !token.data) {
    return (
      <Screen style={{ backgroundColor: BG }}>
        <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <IconButton name="chevron-back" accessibilityLabel="Geri" onPress={() => router.back()} />
        </View>
        <View style={styles.loadingWrap}>
          <ActivityIndicator color="#8FB8FF" />
          <AppText variant="caption" color="rgba(255,255,255,0.55)">
            Odaya bağlanılıyor...
          </AppText>
        </View>
      </Screen>
    );
  }

  const room = state.data.room;
  const seatMode = state.data.room.seat_mode ?? 'open';
  const ownerName = state.data.owner ? personName(state.data.owner) : 'Oda Sahibi';
  // Sohbet kısıtının dolup dolmadığı render'da Date.now() çağırmadan,
  // periyodik tick ile hesaplanır (hook'lar erken return'lerden önce).
  const chatMuted = state.data.chat_muted_until
    ? new Date(state.data.chat_muted_until).getTime() > nowTick
    : false;

  return (
    <Screen edges={[]} style={{ backgroundColor: BG }}>
      {/* Medya katmanı ekranda değil: AudioRoomSessionHost (layout seviyesinde)
          LiveKit bağlantısını canlı tutar; buradan çıkınca mini player belirir. */}
      <View style={[styles.container, { paddingTop: insets.top + 8 }]}>
        {/* Üst bar */}
        <View style={styles.topBar}>
          <IconButton
            name="chevron-back"
            accessibilityLabel="Odayı küçült"
            onPress={() => router.back()}
          />
          <View style={styles.topTitle}>
            <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1}>
              {room.title || 'Ses Odası'}
            </AppText>
            <AppText variant="caption" color="rgba(255,255,255,0.55)" numberOfLines={1}>
              {ownerName} · {state.data.listener_total} dinleyici
            </AppText>
          </View>
          {/* Tek menü: eylemler alt kontrol çubuğunda; burası yalnızca
              oda seçenekleri (tür değişimi / kapat / şikayet). */}
          <View style={styles.topActions}>
            <IconButton
              name="ellipsis-horizontal"
              accessibilityLabel="Oda seçenekleri"
              variant="glass"
              onPress={() => {
                haptics.tap();
                if (isOwner) {
                  setOwnerSheetOpen(true);
                } else {
                  setReportSubjectId(null);
                  setReportCategory('other');
                  setReportDesc('');
                  setReportOpen(true);
                }
              }}
            />
          </View>
        </View>

        {/* Banner'lar */}
        {me?.invite_seat === 'speaker' ? (
          <View style={styles.banner}>
            <AppText variant="caption" color="#FFFFFF" style={styles.bannerText}>
              Konuşmacı davetin var
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => void respondToSpeakerInvite(true)}
              style={styles.bannerAccept}
            >
              <AppText variant="label" color="#FFFFFF">Kabul</AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void respondToSpeakerInvite(false)}
              style={styles.bannerReject}
            >
              <AppText variant="label" color="rgba(255,255,255,0.8)">Reddet</AppText>
            </Pressable>
          </View>
        ) : null}

        {state.data.pending_leadership_claim && isOwner ? (
          <View style={styles.banner}>
            <AppText variant="caption" color="#FFFFFF" style={styles.bannerText}>
              Eski oda sahibi liderliği geri istiyor
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void leadershipRespond(roomId, true).then(() => undefined);
              }}
              style={styles.bannerAccept}
            >
              <AppText variant="label" color="#FFFFFF">Ver</AppText>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void leadershipRespond(roomId, false).then(() => undefined);
              }}
              style={styles.bannerReject}
            >
              <AppText variant="label" color="rgba(255,255,255,0.8)">Reddet</AppText>
            </Pressable>
          </View>
        ) : null}

        {me?.is_prior_owner && !isOwner ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void leadershipClaim(roomId ?? '').then((result) => {
                if (result.ok) {
                  Alert.alert('Talep gönderildi', 'Mevcut lider onaylarsa liderlik sana döner.');
                }
              });
            }}
            style={styles.banner}
          >
            <AppText variant="caption" color="#8FB8FF" style={styles.bannerText}>
              Liderliği geri iste
            </AppText>
            <Ionicons name="arrow-undo-outline" size={14} color="#8FB8FF" />
          </Pressable>
        ) : null}

        {chatMuted ? (
          <View style={styles.bannerMuted}>
            <Ionicons name="chatbox-ellipses-outline" size={13} color="#E5484D" />
            <AppText variant="caption" color="#E5484D">
              Sohbetin bu odada kısıtlandı.
            </AppText>
          </View>
        ) : null}

        {blockedInRoom && !blockedBannerDismissed ? (
          <View style={styles.bannerMuted}>
            <Ionicons name="eye-off-outline" size={13} color="#F5C518" />
            <AppText variant="caption" color="#F5C518" style={{ flex: 1 }}>
              Bu odada engellediğin bir kullanıcı var. Mesajlarını ve sesini göremezsin.
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kapat"
              onPress={() => setBlockedBannerDismissed(true)}
              hitSlop={8}
            >
              <Ionicons name="close" size={14} color="#F5C518" />
            </Pressable>
          </View>
        ) : null}

        {/* Yeni katılım kartları */}
        {joinCards.length > 0 ? (
          <View style={styles.joinCardsWrap} pointerEvents="box-none">
            {joinCards.map((card) => (
              <Pressable
                key={card.key}
                accessibilityRole="button"
                onPress={() => {
                  haptics.tap();
                  setMemberTarget({ person: card.person, seat: 'listener' });
                }}
                style={styles.joinCard}
              >
                <Avatar
                  uri={mediaPublicUrl('avatar', card.person.avatar_path)}
                  name={personName(card.person)}
                  size={26}
                />
                <AppText variant="caption" color="#FFFFFF" numberOfLines={1} style={styles.joinCardText}>
                  {personName(card.person)} odaya katıldı
                </AppText>
              </Pressable>
            ))}
          </View>
        ) : null}

        {/* Anket */}
        {state.data.active_poll ? (
          <AudioRoomPollCard
            poll={state.data.active_poll}
            canModerate={canModerate}
            onVote={(optionId) => void votePoll(state.data!.active_poll!, optionId)}
            onClose={() => {
              if (state.data?.active_poll) {
                void closePoll(state.data.active_poll);
              }
            }}
          />
        ) : null}

        {/* Oda yansıt: lider YouTube videosu seçer, odadaki herkes senkron
            dinler. RNCWebViewModule native modülü olmayan eski build'lerde
            gizlenir; yeni build'de otomatik görünür. */}
        {roomId && isRoomCastAvailable() ? (
          <Suspense fallback={null}>
            <RoomCast roomId={roomId} canControl={canModerate} />
          </Suspense>
        ) : null}

        {/* Sahne: boş alana dokunmak sohbeti açar/kapatır; koltuk ve kişi
            dokunuşları çocuk bileşenlerde yakalandığı için etkilenmez. */}
        <Pressable style={styles.stageWrap} onPress={toggleChat}>
          <AudioRoomStage
            owner={visibleOwner}
            cohosts={visibleCohosts}
            speakers={visibleSpeakers}
            speaking={speakingMap}
            micMutedById={micMutedById}
            seatCount={20}
            canTakeSeat={
              me?.seat === 'listener' &&
              (state.data.speaker_seats_left ?? 0) > 0 &&
              !me?.hand_raised
            }
            seatMode={seatMode}
            onPressEmptySeat={() => void claimSeatTap()}
            onPressPerson={(person, seat) => setPeekTarget({ person, seat })}
          />
        </Pressable>

        {/* Alt kontrol çubuğu: Clubhouse/Spaces tarzı — solda bağlamsal
            birincil eylem (sahnedeyken mikrofon, dinleyicideyken el
            kaldırma), ortada ikincil eylemler, sağda kırmızı ayrıl.
            Herkes için görünür; yüksekliği ölçülür — sohbet girişi buna
            göre konumlanır. Dinleyiciler sohbet girişinin solundaki
            avatar önizlemesinden tam listeye ulaşır. */}
        <View
          style={[styles.controlsBar, { paddingBottom: Math.max(insets.bottom, 12) }]}
          onLayout={(event) => setControlsHeight(event.nativeEvent.layout.height)}
        >
          <View style={styles.controlsGroup}>
            {onStage ? (
              <>
                <ControlCircle
                  icon={media.micEnabled ? 'mic' : 'mic-off'}
                  label={media.micEnabled ? 'Mikrofonu kapat' : 'Mikrofonu aç'}
                  active={media.micEnabled}
                  onPress={() => void toggleMic()}
                  onLongPress={() => {
                    haptics.tap();
                    setMicSheetOpen(true);
                  }}
                />
                {me?.seat !== 'owner' ? (
                  <ControlCircle
                    icon="arrow-down-outline"
                    label="Sahneden in"
                    onPress={() => void stepDown()}
                  />
                ) : null}
              </>
            ) : !me?.is_owner ? (
              <ControlCircle
                icon={me?.hand_raised ? 'hand-left' : 'hand-left-outline'}
                label={me?.hand_raised ? 'El kaldırdın' : 'El kaldır'}
                active={Boolean(me?.hand_raised)}
                onPress={() => void toggleHand()}
              />
            ) : null}
            <ControlCircle
              icon={chatVisible ? 'chatbubble-ellipses' : 'chatbubble-ellipses-outline'}
              label="Sohbet"
              active={chatVisible}
              onPress={() => {
                Keyboard.dismiss();
                setChatVisible((value) => !value);
              }}
            />
            <ControlCircle
              icon="headset-outline"
              label={`Dinleyiciler${state.data.listener_total > 0 ? ` (${state.data.listener_total})` : ''}`}
              badge={state.data.listener_total}
              onPress={() => {
                haptics.tap();
                setListenersSheetOpen(true);
              }}
            />
            {canModerate ? (
              <ControlCircle
                icon="people-outline"
                label="Oda yönetimi"
                onPress={() => {
                  haptics.tap();
                  setManagementOpen(true);
                }}
              />
            ) : null}
          </View>
          <ControlCircle
            icon="exit-outline"
            label="Odadan ayrıl"
            destructive
            onPress={() => void leave()}
          />
        </View>
      </View>

      {/* Sohbet katmanı: canlı yayın tarzı yüzen baloncuklar + giriş satırı.
          Boş alana dokunma veya Sohbet butonu ile açılır/kapanır. */}
      <AudioRoomChatOverlay
        roomId={roomId}
        visible={chatVisible}
        bottom={controlsHeight}
        muted={chatMuted}
        currentUserId={uid}
        canModerate={canModerate}
        blockedIds={blockedIds}
        peopleById={peopleById}
        onPressAuthor={(person) => setPeekTarget({ person, seat: 'listener' })}
        onDeleteMessage={(message) => {
          void deleteRoomChatMessage(roomId, message.id);
        }}
        onPinMessage={(message, pinned) => {
          void pinRoomChatMessage(roomId, message.id, pinned);
        }}
        listenerAvatars={listenerPreview}
        listenerCount={state.data?.listener_total}
        onPressListeners={() => {
          haptics.tap();
          setListenersSheetOpen(true);
        }}
      />

      {/* Profil önizleme kartı (avatar/sahne/dinleyici dokunuşu) */}
      <ProfilePeekSheet
        visible={peekTarget !== null}
        person={peekTarget?.person ?? null}
        seat={peekTarget?.seat ?? null}
        isSelf={peekTarget?.person.user_id === uid}
        onClose={() => setPeekTarget(null)}
        onOpenProfile={() => {
          const username = peekTarget?.person.username;
          setPeekTarget(null);
          if (username) {
            router.push(`/profile/${username}` as never);
          }
        }}
        onOpenActions={() => {
          if (peekTarget) {
            setMemberTarget(peekTarget);
            setPeekTarget(null);
          }
        }}
        onMessage={() => {
          const person = peekTarget?.person;
          setPeekTarget(null);
          if (!person) {
            return;
          }
          void startDirectConversation(person.user_id).then((result) => {
            if (result.ok) {
              router.push(`/chat/${result.data.id}` as never);
            } else {
              Alert.alert('Mesaj gönderilemedi', 'Kullanıcıya mesaj atılamıyor.');
            }
          });
        }}
      />

      {/* Üye aksiyonları */}
      <MemberSheet
        visible={memberTarget !== null}
        person={memberTarget?.person ?? null}
        seat={memberTarget?.seat ?? null}
        isSelf={memberTarget?.person.user_id === uid}
        canModerate={canModerate}
        isOwner={isOwner}
        roomId={roomId}
        onClose={() => setMemberTarget(null)}
        onDone={() => undefined}
        onReport={openMemberReport}
      />

      {/* Ses kalitesi (mikrofonu basılı tutunca) */}
      <ActionSheet
        visible={micSheetOpen}
        title="Ses kalitesi"
        message="Yüksek kalite daha fazla bant genişliği kullanır."
        items={[
          {
            key: 'auto',
            label: audioQuality === 'auto' ? 'Otomatik (seçili)' : 'Otomatik',
            icon: 'flash-outline',
          },
          {
            key: 'standard',
            label: audioQuality === 'standard' ? 'Standart (seçili)' : 'Standart',
            icon: 'mic-outline',
          },
          {
            key: 'high',
            label: audioQuality === 'high' ? 'Yüksek (seçili)' : 'Yüksek',
            icon: 'musical-notes-outline',
          },
        ]}
        onSelect={(key) => {
          setMicSheetOpen(false);
          void changeAudioQuality(key as 'auto' | 'standard' | 'high');
        }}
        onClose={() => setMicSheetOpen(false)}
      />

      {/* Oda sahibi seçenekleri */}
      <ActionSheet
        visible={ownerSheetOpen}
        title={room.title || 'Ses Odası'}
        items={[
          { key: 'type_public', label: 'Herkese açık yap', icon: 'globe-outline' },
          { key: 'type_followers', label: 'Takipçilere açık yap', icon: 'people-outline' },
          { key: 'type_private', label: 'Özel oda yap', icon: 'lock-closed-outline' },
          { key: 'end', label: 'Odayı kapat', icon: 'power-outline', destructive: true },
        ]}
        onSelect={(key) => {
          setOwnerSheetOpen(false);
          if (key === 'end') {
            void endRoom();
          } else if (key === 'type_public') {
            void changeRoomType('public');
          } else if (key === 'type_followers') {
            void changeRoomType('followers');
          } else if (key === 'type_private') {
            void changeRoomType('private');
          }
        }}
        onClose={() => setOwnerSheetOpen(false)}
      />

      {/* Dinleyici listesi (Android üst bar butonu) */}
      <ListenersSheet
        visible={listenersSheetOpen}
        total={state.data.listener_total}
        items={listeners.data?.items ?? []}
        onClose={() => setListenersSheetOpen(false)}
        onSelectPerson={(person) => setPeekTarget({ person, seat: 'listener' })}
      />

      {/* Yönetim */}
      <ManagementSheet
        visible={managementOpen}
        roomId={roomId}
        state={state.data}
        onClose={() => setManagementOpen(false)}
        onSelectPerson={(person, seat) => {
          setManagementOpen(false);
          setMemberTarget({ person, seat });
        }}
        onInvite={() => {
          setManagementOpen(false);
          setInviteSheetOpen(true);
        }}
      />

      {/* Anket oluştur */}
      <PollCreateSheet
        visible={pollSheetOpen}
        onClose={() => setPollSheetOpen(false)}
        onSubmit={submitPoll}
      />

      {/* Kişi daveti */}
      <InviteSheet
        visible={inviteSheetOpen}
        roomId={roomId}
        onClose={() => setInviteSheetOpen(false)}
        onInvited={() => undefined}
      />

      {/* Şikayet */}
      <Modal visible={reportOpen} animationType="slide" transparent onRequestClose={() => setReportOpen(false)}>
        <Animated.View style={[styles.sheetBackdrop, keyboardInset]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setReportOpen(false)} />
          <View style={[styles.sheet, { paddingBottom: 24 }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <AppText variant="bodyStrong" color="#FFFFFF">
                Odayı şikâyet et
              </AppText>
              <Pressable accessibilityRole="button" onPress={() => setReportOpen(false)} hitSlop={10}>
                <Ionicons name="close" size={20} color="rgba(255,255,255,0.7)" />
              </Pressable>
            </View>
            <View style={styles.reportCategories}>
              {(
                [
                  ['inappropriate', 'Uygunsuz içerik'],
                  ['harassment', 'Taciz'],
                  ['hate', 'Nefret söylemi'],
                  ['violence', 'Şiddet'],
                  ['sexual', 'Cinsel içerik'],
                  ['spam', 'Spam'],
                  ['other', 'Diğer'],
                ] as const
              ).map(([key, label]) => (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  onPress={() => setReportCategory(key)}
                  style={[styles.reportChip, reportCategory === key && styles.reportChipActive]}
                >
                  <AppText variant="label" color={reportCategory === key ? '#FFFFFF' : 'rgba(255,255,255,0.65)'}>
                    {label}
                  </AppText>
                </Pressable>
              ))}
            </View>
            <TextInput
              value={reportDesc}
              onChangeText={setReportDesc}
              placeholder="Açıklama (opsiyonel)"
              placeholderTextColor="rgba(255,255,255,0.35)"
              multiline
              maxLength={500}
              style={styles.reportInput}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void (async () => {
                  const result = await reportAudioRoom({
                    roomId,
                    category: reportCategory as never,
                    description: reportDesc,
                    subjectId: reportSubjectId,
                  });
                  setReportOpen(false);
                  setReportSubjectId(null);
                  if (result.ok) {
                    Alert.alert('Şikâyet alındı', 'Ekibimiz inceleyecek.');
                  } else {
                    Alert.alert('Gönderilemedi', 'Tekrar dene.');
                  }
                })();
              }}
              style={styles.reportSubmit}
            >
              <AppText variant="button" color="#FFFFFF">
                Gönder
              </AppText>
            </Pressable>
          </View>
        </Animated.View>
      </Modal>
    </Screen>
  );
}

function ControlCircle({
  icon,
  label,
  active,
  destructive,
  badge,
  onPress,
  onLongPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active?: boolean;
  destructive?: boolean;
  /** Sağ üst köşede gösterilen sayaç (dinleyici sayısı gibi). */
  badge?: number;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => [
        styles.controlCircle,
        active && styles.controlCircleActive,
        destructive && styles.controlCircleDestructive,
        pressed && { opacity: 0.8 },
      ]}
    >
      <Ionicons
        name={icon}
        size={21}
        color={destructive ? '#FFFFFF' : 'rgba(255,255,255,0.88)'}
      />
      {typeof badge === 'number' && badge > 0 ? (
        <View style={styles.controlBadge} pointerEvents="none">
          <AppText variant="caption" color="#FFFFFF" style={styles.controlBadgeText}>
            {badge > 99 ? '99+' : badge}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingBottom: 6,
  },
  topTitle: { flex: 1, alignItems: 'center', gap: 1 },
  topActions: { flexDirection: 'row', gap: 4 },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 12,
    backgroundColor: 'rgba(88,166,255,0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(88,166,255,0.35)',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  bannerText: { flex: 1 },
  bannerAccept: {
    borderRadius: 8,
    backgroundColor: '#4169F5',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  bannerReject: {
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  bannerMuted: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 16,
    marginBottom: 8,
  },
  joinCardsWrap: {
    position: 'absolute',
    top: 64,
    left: 16,
    right: 16,
    gap: 6,
    zIndex: 5,
  },
  joinCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    borderRadius: 999,
    backgroundColor: 'rgba(13,19,38,0.85)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingLeft: 4,
    paddingRight: 14,
    paddingVertical: 4,
  },
  joinCardText: { flexShrink: 1 },
  stageWrap: { flex: 1, paddingHorizontal: 8 },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  controlsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    rowGap: 8,
    flexShrink: 1,
  },
  controlCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.10)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
  },
  controlCircleActive: {
    backgroundColor: 'rgba(88,166,255,0.30)',
    borderColor: 'rgba(88,166,255,0.55)',
  },
  controlCircleDestructive: {
    backgroundColor: '#E5484D',
    borderColor: 'rgba(255,255,255,0.30)',
  },
  controlBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 17,
    height: 17,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: '#E5484D',
    borderWidth: 1.5,
    borderColor: 'rgba(11,16,32,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  controlBadgeText: { fontSize: 10, lineHeight: 12, fontWeight: '700' },
  // Sheets
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(4,7,15,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '78%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    backgroundColor: 'rgba(13,19,38,0.98)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingTop: 8,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    marginBottom: 8,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  sheetTabs: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  sheetTab: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: 'rgba(255,255,255,0.07)',
  },
  sheetTabActive: {
    backgroundColor: 'rgba(88,166,255,0.25)',
  },
  seatModeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(88,166,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(88,166,255,0.25)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sheetList: { paddingHorizontal: 12, paddingBottom: 16 },
  sheetEmpty: { paddingVertical: 32 },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  requestInfo: { flex: 1, gap: 1 },
  acceptButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#2E9E5B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejectButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  personRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 4,
  },
  pollForm: { paddingHorizontal: 16, gap: 10 },
  pollInput: {
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: '#FFFFFF',
    fontSize: 14,
  },
  addOptionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  durationLabel: { marginTop: 4 },
  durationRow: { flexDirection: 'row', gap: 8 },
  durationChip: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  durationChipActive: {
    backgroundColor: '#4169F5',
  },
  pollSubmit: {
    borderRadius: 14,
    backgroundColor: '#4169F5',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
    marginTop: 6,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  searchInput: { flex: 1, color: '#FFFFFF', fontSize: 14, padding: 0 },
  inviteButton: {
    borderRadius: 10,
    backgroundColor: '#4169F5',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  // Profil peek kartı
  peekHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  peekInfo: { flex: 1, gap: 3 },
  peekNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  peekRoleBadge: { alignSelf: 'flex-start', marginTop: 2 },
  peekBio: { paddingHorizontal: 18, marginBottom: 4 },
  peekCity: { paddingHorizontal: 18, marginBottom: 12 },
  peekActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: HAIRLINE,
  },
  peekAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  unbanButton: {
    borderRadius: 10,
    backgroundColor: '#2E9E5B',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  reportCategories: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  reportChip: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  reportChipActive: {
    backgroundColor: 'rgba(88,166,255,0.3)',
  },
  reportInput: {
    marginHorizontal: 16,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.07)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: HAIRLINE,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: '#FFFFFF',
    fontSize: 14,
    minHeight: 80,
    textAlignVertical: 'top',
    marginBottom: 14,
  },
  reportSubmit: {
    marginHorizontal: 16,
    borderRadius: 14,
    backgroundColor: '#E5484D',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
  },
  // Preview
  preview: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  previewGlass: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(11,16,32,0.5)',
  },
  previewBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(229,72,77,0.9)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 12,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#FFFFFF' },
  previewTitle: { marginBottom: 6 },
  previewDesc: { marginTop: 12, marginBottom: 4 },
  joinButton: {
    marginTop: 24,
    borderRadius: 16,
    backgroundColor: '#4169F5',
    paddingHorizontal: 40,
    paddingVertical: 14,
    minWidth: 200,
    alignItems: 'center',
  },
});
