import { LinearGradient } from 'expo-linear-gradient';
import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar } from '@/components/ui';
import { ActionSheet, type ActionSheetItem } from '@/components/ui/ActionSheet';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useAudioRoomChat } from '@/features/audio-rooms/hooks/use-audio-rooms';
import type { AudioRoomChatMessage, AudioRoomPerson } from '@/features/audio-rooms/types';
import { useKeyboard } from '@/providers/keyboard';
import { haptics } from '@/utils/haptics';

const MAX_VISIBLE = 30;

function displayName(msg: AudioRoomChatMessage) {
  const full = `${msg.author_first_name ?? ''} ${msg.author_last_name ?? ''}`.trim();
  return full || msg.author_username || 'Kullanıcı';
}

function personDisplayName(person: AudioRoomPerson) {
  const full = `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim();
  return full || person.username || 'Kullanıcı';
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

// memo: ekranın medya/üye durumu her değiştiğinde overlay yeniden render
// edilse bile mesaj satırları atlanır.
const ChatRow = memo(function ChatRow({
  message,
  replyTarget,
  isOwn,
  author,
  onPressAuthor,
  onLongPress,
}: {
  message: AudioRoomChatMessage;
  replyTarget: AudioRoomChatMessage | null;
  isOwn: boolean;
  author: AudioRoomPerson;
  onPressAuthor?: (person: AudioRoomPerson) => void;
  onLongPress: (message: AudioRoomChatMessage) => void;
}) {
  return (
    <Pressable
      onLongPress={() => {
        haptics.tap();
        onLongPress(message);
      }}
      delayLongPress={350}
      style={styles.row}
    >
      <Pressable
        onPress={() => {
          haptics.tap();
          onPressAuthor?.(author);
        }}
        hitSlop={6}
      >
        <Avatar
          uri={mediaPublicUrl('avatar', author.avatar_path)}
          name={personDisplayName(author)}
          size={26}
          recycleKey={author.user_id}
        />
      </Pressable>
      <View style={styles.bubble}>
        <View style={styles.bubbleHead}>
          <AppText variant="caption" color={isOwn ? '#8FB8FF' : '#9EC5FF'} numberOfLines={1}>
            {personDisplayName(author)}
          </AppText>
          <AppText variant="caption" color="rgba(255,255,255,0.45)">
            {formatTime(message.created_at)}
          </AppText>
          {message.pinned ? <Ionicons name="pin" size={10} color="#8FB8FF" /> : null}
        </View>
        {replyTarget ? (
          <AppText variant="caption" color="rgba(255,255,255,0.4)" numberOfLines={1}>
            ↳ {displayName(replyTarget)}: {replyTarget.body}
          </AppText>
        ) : null}
        <AppText variant="label" color="#FFFFFF">
          {message.body}
        </AppText>
      </View>
    </Pressable>
  );
});

/**
 * Ses odası sohbet katmanı — canlı yayın yorum tasarımı: şeffaf baloncuklar
 * sahnenin üstünde yüzer, altta yuvarlak giriş satırı. `visible=false` iken
 * hiçbir şey çizmez (sohbet butonu veya sahnedeki boş alana dokunma ile
 * açılır/kapanır). Sunucu `audio_room_chat_list` joined_at filtresi
 * uyguladığı için odaya yeni giren kullanıcı eski mesajları görmez.
 */
export function AudioRoomChatOverlay({
  roomId,
  visible,
  bottom,
  muted,
  currentUserId,
  canModerate,
  blockedIds,
  peopleById,
  onPressAuthor,
  onDeleteMessage,
  onPinMessage,
  listenerAvatars,
  listenerCount,
  onPressListeners,
}: {
  roomId: string;
  /** Sohbet katmanı görünür mü (buton / boş alan dokunuşu ile değişir). */
  visible: boolean;
  /** Giriş barının oturacağı alt boşluk (alt kontrol çubuğunun yüksekliği). */
  bottom: number;
  /** Sohbet kısıtı aktif mi. */
  muted: boolean;
  currentUserId: string | null;
  canModerate: boolean;
  blockedIds?: Set<string>;
  peopleById?: Map<string, AudioRoomPerson>;
  onPressAuthor?: (person: AudioRoomPerson) => void;
  onDeleteMessage?: (message: AudioRoomChatMessage) => void;
  onPinMessage?: (message: AudioRoomChatMessage, pinned: boolean) => void;
  /** Giriş satırının solunda gösterilen dinleyici avatar önizlemesi. */
  listenerAvatars?: { uri: string | null; name: string }[];
  listenerCount?: number;
  /** Önizleme avatarına dokunma → tam dinleyici listesi. */
  onPressListeners?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { messages, send } = useAudioRoomChat(roomId, blockedIds);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<AudioRoomChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [menuMessage, setMenuMessage] = useState<AudioRoomChatMessage | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const { height: keyboardHeight } = useKeyboard();
  const androidBarInset = Platform.OS === 'android' ? insets.bottom : 0;
  const keyboardShift = useAnimatedStyle(() => {
    const kb = keyboardHeight.value + androidBarInset;
    return { transform: [{ translateY: Math.min(0, bottom - kb) }] };
  }, [bottom, androidBarInset]);

  const visibleMessages = useMemo(() => messages.slice(-MAX_VISIBLE), [messages]);
  // Mesaj listesi sahneyi kaplamasın: kompakt bir kolon olarak kalır,
  // en fazla ekranın %38'i. Üst kenarda sahneye doğru yumuşak fade var.
  const listMaxHeight = Math.max(
    96,
    Math.min(
      Math.round(windowHeight * 0.38),
      windowHeight - insets.top - 190 - bottom,
    ),
  );
  const pinned = useMemo(
    () => messages.filter((message) => message.pinned).slice(-1)[0] ?? null,
    [messages],
  );

  // Yeni mesajda en alta kaydır.
  const countRef = useRef(0);
  useEffect(() => {
    if (messages.length !== countRef.current) {
      countRef.current = messages.length;
      if (messages.length > 0) {
        requestAnimationFrame(() => {
          scrollRef.current?.scrollToEnd({ animated: true });
        });
      }
    }
  }, [messages.length]);

  const submit = useCallback(async () => {
    const body = draft.trim();
    if (!body || sending || muted) {
      return;
    }
    haptics.tap();
    setSending(true);
    const result = await send(body, replyTo?.id ?? null);
    setSending(false);
    if (result?.ok) {
      setDraft('');
      setReplyTo(null);
    }
  }, [draft, send, sending, muted, replyTo]);

  const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🎉'];

  const sendEmoji = useCallback(
    async (emoji: string) => {
      if (sending || muted) {
        return;
      }
      haptics.tap();
      setSending(true);
      await send(emoji, replyTo?.id ?? null);
      setSending(false);
    },
    [send, sending, muted, replyTo],
  );

  const authorOf = useCallback(
    (message: AudioRoomChatMessage): AudioRoomPerson => {
      const known = peopleById?.get(message.author_id);
      if (known) {
        return known;
      }
      return {
        user_id: message.author_id,
        username: message.author_username,
        first_name: message.author_first_name,
        last_name: message.author_last_name,
        avatar_path: message.author_avatar_path,
      };
    },
    [peopleById],
  );

  const menuItems: ActionSheetItem[] = menuMessage
    ? [
        { key: 'reply', label: 'Yanıtla', icon: 'arrow-undo-outline' },
        ...(canModerate || menuMessage.author_id === currentUserId
          ? [{ key: 'delete', label: 'Sil', icon: 'trash-outline', destructive: true } as ActionSheetItem]
          : []),
        ...(canModerate && !menuMessage.pinned
          ? [{ key: 'pin', label: 'Sabitle', icon: 'pin-outline' } as ActionSheetItem]
          : []),
        ...(canModerate && menuMessage.pinned
          ? [{ key: 'unpin', label: 'Sabitlemeyi kaldır', icon: 'pin-outline' } as ActionSheetItem]
          : []),
      ]
    : [];

  // Tüm hook'lar yukarıda; görünmezken hiçbir şey çizilmez ama sohbet
  // aboneliği çalışmaya devam eder (yeniden açılınca güncel liste gelir).
  if (!visible) {
    return null;
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View style={[StyleSheet.absoluteFill, keyboardShift]} pointerEvents="box-none">
        <View style={[styles.dock, { bottom }]} pointerEvents="box-none">
          <View style={styles.listWrap} pointerEvents="box-none">
            <ScrollView
              ref={scrollRef}
              style={[styles.list, { maxHeight: listMaxHeight }]}
              contentContainerStyle={styles.listContent}
              showsVerticalScrollIndicator={false}
              onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
            >
            {visibleMessages.map((message) => (
              <ChatRow
                key={message.id}
                message={message}
                isOwn={message.author_id === currentUserId}
                author={authorOf(message)}
                replyTarget={
                  message.reply_to_id
                    ? messages.find((item) => item.id === message.reply_to_id) ?? null
                    : null
                }
                onPressAuthor={onPressAuthor}
                onLongPress={setMenuMessage}
              />
            ))}
            {visibleMessages.length === 0 ? (
              <AppText variant="caption" color="rgba(255,255,255,0.45)" align="center">
                Henüz mesaj yok. İlk sen yaz!
              </AppText>
            ) : null}
            </ScrollView>
            {/* Listenin üst kenarı sahneye doğru erir: mesajlar üst bara
                kadar "yapışık" görünmez, modern yüzen görünüm korunur. */}
            <LinearGradient
              pointerEvents="none"
              colors={['rgba(11,16,32,0.92)', 'rgba(11,16,32,0)']}
              style={styles.listFade}
            />
          </View>

          {pinned ? (
            <View style={styles.pinnedBar}>
              <Ionicons name="pin" size={12} color="#8FB8FF" />
              <AppText variant="caption" color="#8FB8FF" numberOfLines={1} style={styles.pinnedText}>
                {displayName(pinned)}: {pinned.body}
              </AppText>
            </View>
          ) : null}

          {muted ? (
            <View style={styles.mutedBar}>
              <Ionicons name="mic-off" size={13} color="#E5484D" />
              <AppText variant="caption" color="#E5484D">
                Sohbetin geçici olarak kısıtlandı.
              </AppText>
            </View>
          ) : null}

          {replyTo ? (
            <View style={styles.replyBar}>
              <View style={styles.replyBarText}>
                <AppText variant="caption" color="#8FB8FF" numberOfLines={1}>
                  {displayName(replyTo)}: {replyTo.body}
                </AppText>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Yanıtı iptal"
                onPress={() => setReplyTo(null)}
                hitSlop={8}
              >
                <Ionicons name="close" size={16} color="rgba(255,255,255,0.6)" />
              </Pressable>
            </View>
          ) : null}

          {emojiOpen && !muted ? (
            <View style={styles.emojiRow}>
              {QUICK_EMOJIS.map((emoji) => (
                <Pressable
                  key={emoji}
                  accessibilityRole="button"
                  accessibilityLabel={`Tepki: ${emoji}`}
                  onPress={() => void sendEmoji(emoji)}
                  style={styles.emojiButton}
                >
                  <AppText variant="body">{emoji}</AppText>
                </Pressable>
              ))}
            </View>
          ) : null}

          <View style={styles.inputRow}>
            {onPressListeners ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Dinleyicileri göster"
                onPress={() => {
                  haptics.tap();
                  onPressListeners();
                }}
                style={styles.listenerPeek}
              >
                <View style={styles.listenerPeekStack}>
                  {(listenerAvatars ?? []).slice(0, 3).map((avatar, index) => (
                    <View
                      key={`${avatar.name}-${index}`}
                      style={[styles.listenerPeekAvatar, index > 0 && styles.listenerPeekAvatarOverlap]}
                    >
                      <Avatar uri={avatar.uri} name={avatar.name} size={26} />
                    </View>
                  ))}
                  {(listenerAvatars ?? []).length === 0 ? (
                    <View style={styles.listenerPeekAvatar}>
                      <Avatar uri={null} name="?" size={26} />
                    </View>
                  ) : null}
                </View>
                {typeof listenerCount === 'number' && listenerCount > 3 ? (
                  <AppText variant="caption" color="rgba(255,255,255,0.65)">
                    +{listenerCount - 3}
                  </AppText>
                ) : null}
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hızlı emoji"
              onPress={() => {
                haptics.tap();
                setEmojiOpen((open) => !open);
              }}
              style={styles.emojiToggle}
            >
              <Ionicons
                name={emojiOpen ? 'happy' : 'happy-outline'}
                size={20}
                color={emojiOpen ? '#8FB8FF' : 'rgba(255,255,255,0.6)'}
              />
            </Pressable>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder={muted ? 'Sohbetin kısıtlandı' : 'Mesaj yaz...'}
              placeholderTextColor="rgba(255,255,255,0.4)"
              editable={!muted}
              maxLength={300}
              style={[styles.input, muted && styles.inputDisabled]}
              onSubmitEditing={() => void submit()}
              returnKeyType="send"
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Gönder"
              onPress={() => void submit()}
              disabled={sending || muted || !draft.trim()}
              style={[styles.sendButton, (!draft.trim() || muted) && styles.sendDisabled]}
            >
              <Ionicons name="send" size={16} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </Animated.View>

      <ActionSheet
        visible={menuMessage !== null}
        title={menuMessage ? displayName(menuMessage) : undefined}
        items={menuItems}
        onSelect={(key) => {
          const target = menuMessage;
          setMenuMessage(null);
          if (!target) {
            return;
          }
          if (key === 'reply') {
            setReplyTo(target);
          } else if (key === 'delete') {
            onDeleteMessage?.(target);
          } else if (key === 'pin') {
            onPinMessage?.(target, true);
          } else if (key === 'unpin') {
            onPinMessage?.(target, false);
          }
        }}
        onClose={() => setMenuMessage(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Alt sabitlenen sütun: liste en üstte, giriş satırı en altta; üst üste
  // doğru büyür. `bottom` alt kontrol çubuğunun yüksekliğidir.
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
  listWrap: { position: 'relative' },
  listFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 36,
  },
  list: { flexGrow: 0 },
  listContent: {
    gap: 6,
    justifyContent: 'flex-end',
    paddingBottom: 4,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, maxWidth: '88%' },
  bubble: {
    flexShrink: 1,
    gap: 2,
    backgroundColor: 'rgba(11,16,32,0.38)',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  bubbleHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pinnedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 4,
    marginBottom: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(88,166,255,0.12)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(88,166,255,0.3)',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  pinnedText: { flex: 1 },
  mutedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 4,
    marginBottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 4,
    marginBottom: 6,
    borderLeftWidth: 2,
    borderLeftColor: '#8FB8FF',
    paddingLeft: 8,
    paddingVertical: 4,
  },
  replyBarText: { flex: 1 },
  emojiRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 4,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.1)',
  },
  emojiButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiToggle: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 4,
    paddingTop: 8,
  },
  listenerPeek: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingLeft: 2,
  },
  listenerPeekStack: { flexDirection: 'row', alignItems: 'center' },
  listenerPeekAvatar: {
    borderRadius: 13,
    borderWidth: 1.5,
    borderColor: 'rgba(11,16,32,0.9)',
  },
  listenerPeekAvatarOverlap: { marginLeft: -10 },
  input: {
    flex: 1,
    minWidth: 0,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 14,
    paddingVertical: 9,
    color: '#FFFFFF',
    fontSize: 14,
  },
  inputDisabled: { opacity: 0.5 },
  sendButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#4169F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendDisabled: { opacity: 0.4 },
});
