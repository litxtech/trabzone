import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import * as Crypto from 'expo-crypto';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
  ActionSheet,
  AppImage,
  AppText,
  Avatar,
  IconButton,
  Screen,
  ScreenHeader,
} from '@/components/ui';
import { useActiveCall } from '@/features/calls/active-call-context';
import { CallPermissionSheet } from '@/features/calls/components/CallPermissionSheet';
import { callPermissionsGranted } from '@/features/calls/call-permissions';
import { MediaViewer, type ViewerMedia } from '@/features/feed/components/MediaViewer';
import { StoryViewer } from '@/features/feed/components/StoryViewer';
import {
  fetchStoriesForUser,
  type StoryGroup,
} from '@/features/feed/services/stories-service';
import { VideoThumbnail } from '@/features/media/components/VideoThumbnail';
import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { shareContent } from '@/features/share/share-action';
import { useBlockUser } from '@/features/profile/hooks/use-profile-mutations';
import { pickMedia } from '@/features/media/media-picker';
import { signedMessageUrls } from '@/features/media/media-service';
import { ChatAreaBackground } from '@/features/chat-theme/components/ChatAreaBackground';
import {
  useChatThemePrefs,
  resolveChatTheme as resolvePrefsTheme,
} from '@/features/chat-theme/use-chat-theme';
import { areaBaseColor, resolveChatTheme } from '@/features/chat-theme/resolve-theme';
import { VoiceMessageCard } from '@/features/messaging/components/VoiceMessageCard';
import { useVoiceRecorder, MIN_VOICE_DURATION_MS } from '@/features/messaging/hooks/use-voice-recorder';
import { VoicePlayerProvider } from '@/features/messaging/voice/VoicePlayerProvider';
import {
  formatAudioDuration,
  isVoiceMessage,
  voiceSourceUri,
  type VoiceTarget,
} from '@/features/messaging/voice/voice-utils';
import {
  cachedVideoPoster,
  formatVideoDuration,
  generateVideoPoster,
  prepareVideoForUpload,
} from '@/features/media/video-service';
import {
  flattenMessages,
  useChatMembers,
  useConversationRealtime,
  useDeleteMessage,
  useEditMessage,
  useMarkConversationRead,
  useMarkMessagesDelivered,
  useMessages,
  useSendMessage,
  useStartCall,
  useStoryActiveStatus,
  useTypingIndicator,
  type PendingMediaUpload,
} from '@/features/messaging/hooks/use-chat';
import {
  isLocalMediaPath,
  type ChatMessage,
  type MessageKind,
} from '@/features/messaging/services/messaging-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { publicMediaUrl } from '@/features/media/media-service';
import {
  profileViewKeys,
  prefetchProfileView,
} from '@/features/profile/hooks/use-profile-view';
import { fetchProfileView } from '@/features/profile/services/social-service';
import {
  feedQueryKeys,
  fetchProfilePosts,
} from '@/features/feed/services/feed-service';
import { unwrap } from '@/utils/result';
import { FounderBadge } from '@/features/founder/FounderBadge';

import { useKeyboard } from '@/providers/keyboard';
import { useSession } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDayLabelTr, formatTimeTr } from '@/utils/date';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';

type ReplyTarget = { id: string; name: string; body: string; hasMedia: boolean } | null;

type PendingAttachment = {
  id: string;
  uri: string;
  kind: MessageKind;
  mime?: string | null;
  fileName?: string | null;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  size?: number | null;
  /** Video seçildiği anda üretilen yerel kapak. */
  posterUri?: string | null;
};

type ViewerState = { items: ViewerMedia[]; index: number } | null;

export default function ChatScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboard();
  const conversationId = typeof params.id === 'string' ? params.id : '';
  const session = useSession();
  const myId = session?.user?.id ?? null;

  const messagesQuery = useMessages(conversationId);
  const members = useChatMembers(conversationId);
  const sendMessage = useSendMessage(conversationId);
  const editMessage = useEditMessage(conversationId);
  const deleteMessage = useDeleteMessage(conversationId);
  const markRead = useMarkConversationRead(conversationId);
  const markDelivered = useMarkMessagesDelivered(conversationId);
  const startCall = useStartCall();
  const activeCall = useActiveCall();
  const blockUser = useBlockUser();
  const { openReport } = useReportSheet();
  useConversationRealtime(conversationId);

  // Kullanıcıya özel sohbet teması: önce bu sohbetin override'ı, yoksa
  // hesap genelindeki varsayılan tema. Karşı tarafın görünümünü etkilemez.
  const chatThemePrefs = useChatThemePrefs();
  const chatTheme = useMemo(
    () =>
      resolveChatTheme(
        theme,
        resolvePrefsTheme(chatThemePrefs.data, conversationId || null),
      ),
    [theme, chatThemePrefs.data, conversationId],
  );

  const [draft, setDraft] = useState('');
  const [reply, setReply] = useState<ReplyTarget>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [menuMessage, setMenuMessage] = useState<ChatMessage | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [viewer, setViewer] = useState<ViewerState>(null);
  // Hikâye yanıtı kartına dokununca yanıtlanan hikâye StoryViewer'da açılır.
  const [storyView, setStoryView] = useState<{ group: StoryGroup; index: number } | null>(null);
  const [openingFile, setOpeningFile] = useState(false);
  // Arama butonuna basınca izin kartı bu state ile açılır.
  const [callPermissionKind, setCallPermissionKind] = useState<'audio' | 'video' | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const awayRef = useRef(false);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Aynı anda birden çok medya gönderimi olabilir; ilerleme çubuğu sayaçla yönetilir. */
  const uploadCountRef = useRef(0);

  const typing = useTypingIndicator(conversationId, myId, draft.length > 0);
  const voiceRecorder = useVoiceRecorder();

  const messages = useMemo(() => flattenMessages(messagesQuery.data), [messagesQuery.data]);
  const reversed = useMemo(() => [...messages].reverse(), [messages]);

  const mediaPaths = useMemo(
    () =>
      messages.flatMap((message) => {
        const paths: string[] = [];
        if (message.media_path && !isLocalMediaPath(message.media_path)) {
          paths.push(message.media_path);
        }
        for (const item of message.media) {
          if (!isLocalMediaPath(item.storage_path)) {
            paths.push(item.storage_path);
          }
          if (item.thumbnail_path) {
            paths.push(item.thumbnail_path);
          }
        }
        const thumb = (message.media_meta as { thumb_path?: unknown } | null)?.thumb_path;
        if (typeof thumb === 'string' && thumb) {
          paths.push(thumb);
        }
        return paths;
      }),
    [messages],
  );
  const mediaKey = mediaPaths.join('|');
  const signedMedia = useQuery({
    queryKey: ['chat', 'signed', conversationId, mediaKey],
    queryFn: () => signedMessageUrls(mediaPaths),
    enabled: mediaPaths.length > 0,
    staleTime: 30 * 60_000,
  });

  /**
   * Sesli mesaj bitince WhatsApp'taki gibi bir sonrakini bulur: listede
   * bitenden sonra gelen ilk oynatılabilir sesli mesaj.
   */
  const resolveNextVoice = useCallback(
    (finishedId: string): VoiceTarget | null => {
      const index = messages.findIndex((message) => message.id === finishedId);
      if (index < 0) {
        return null;
      }
      for (let i = index + 1; i < messages.length; i += 1) {
        const candidate = messages[i];
        if (!candidate || candidate.deleted_at || !isVoiceMessage(candidate)) {
          continue;
        }
        const uri = voiceSourceUri(candidate, signedMedia.data);
        if (uri) {
          return { id: candidate.id, uri };
        }
      }
      return null;
    },
    [messages, signedMedia.data],
  );

  const conversation = useMemo(() => {
    const memberList = members.data ?? [];
    const others = memberList.filter((member) => member.user_id !== myId);
    const isGroup = others.length !== 1 || memberList.length > 2;
    const title = isGroup
      ? others.length > 0
        ? others
            .map((member) => member.first_name ?? member.username)
            .slice(0, 3)
            .join(', ')
        : 'Grup sohbeti'
      : (() => {
          const peer = others[0];
          if (!peer) {
            return 'Sohbet';
          }
          return `${peer.first_name ?? ''} ${peer.last_name ?? ''}`.trim() || peer.username;
        })();
    return {
      isGroup,
      title,
      avatarPath: isGroup ? null : (others[0]?.avatar_path ?? null),
      peerId: isGroup ? null : (others[0]?.user_id ?? null),
      peerName: isGroup ? null : (others[0]?.username ?? null),
      peerIsSupporter: isGroup ? false : Boolean(others[0]?.is_supporter),
      peerIsFounder: isGroup ? false : Boolean(others[0]?.is_founder),
    };
  }, [members.data, myId]);

  const queryClient = useQueryClient();
  const peerUsername = conversation.peerName;

  // Avatar/header'a dokunulmadan önce profil verisini arka planda çek:
  // profile ekranı açıldığında skeleton yerine veri hazır olur.
  const prefetchPeerProfile = useCallback(() => {
    if (!peerUsername) {
      return;
    }
    void queryClient.prefetchQuery({
      queryKey: profileViewKeys.view(peerUsername),
      queryFn: async () => {
        const result = await fetchProfileView(peerUsername);
        if (!result.ok) {
          throw result.error;
        }
        return result.data;
      },
      staleTime: 20_000,
    });
    void queryClient.prefetchQuery({
      queryKey: feedQueryKeys.profile(peerUsername, 'posts'),
      queryFn: () =>
        unwrap(fetchProfilePosts({ username: peerUsername, kind: 'posts', limit: 18 })),
      staleTime: 30_000,
    });
  }, [peerUsername, queryClient]);

  useEffect(() => {
    prefetchPeerProfile();
  }, [prefetchPeerProfile]);

  // Grup/DM balonlarındaki gönderen avatarına basınca profil önden çekilir.
  const prefetchSenderProfile = useCallback(
    (username?: string | null) => {
      if (username) {
        void prefetchProfileView(queryClient, username);
      }
    },
    [queryClient],
  );

  // Okunmamış mesajları sunucuda işaretle. Eskiden her mesaj sayısı
  // değişiminde iki RPC çalışıyordu; artık yalnızca en yeni sunucu mesajı
  // değiştiğinde bir kez çalışır (iyimser "temp-" satırlar beklenir).
  const newestMessageId = messages[messages.length - 1]?.id ?? null;
  useEffect(() => {
    if (!conversationId || !newestMessageId || newestMessageId.startsWith('temp-')) {
      return;
    }
    markDelivered.mutate();
    markRead.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, newestMessageId]);

  useEffect(
    () => () => {
      if (highlightTimer.current) {
        clearTimeout(highlightTimer.current);
      }
    },
    [],
  );

  const closeMenus = useCallback(() => {
    setMenuOpen(false);
    setMenuMessage(null);
  }, []);

  const clearHighlightSoon = useCallback(() => {
    if (highlightTimer.current) {
      clearTimeout(highlightTimer.current);
    }
    highlightTimer.current = setTimeout(() => setHighlightId(null), 1600);
  }, []);

  const jumpToMessage = useCallback(
    (messageId: string) => {
      const index = reversed.findIndex((message) => message.id === messageId);
      if (index < 0) {
        Alert.alert('Mesaj bulunamadı', 'Yanıtlanan mesaj bu sohbette artık yok.');
        return;
      }
      setHighlightId(messageId);
      listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      clearHighlightSoon();
    },
    [clearHighlightSoon, reversed],
  );

  const beginReply = useCallback((message: ChatMessage) => {
    setEditing(null);
    setReply({
      id: message.id,
      name: message.is_mine ? 'Kendine' : (message.sender_first_name ?? message.sender_username),
      body: message.deleted_at
        ? 'Bu mesaj silindi'
        : (message.body ?? (message.media.length > 0 ? 'Medya' : 'Mesaj')),
      hasMedia: message.media.length > 0 || Boolean(message.media_path),
    });
    inputRef.current?.focus();
  }, []);

  /**
   * Eklentileri gönderir.
   *
   * Yükleme artık `useSendMessage` içinde yapılır: iyimser balon, kullanıcı
   * gönder'e bastığı anda (dosya yüklenmeden) listeye girer ve yükleme arka
   * planda sürer. Önceden balon, tüm dosyalar sıkıştırılıp yüklenene kadar
   * görünmüyordu.
   */
  const uploadPending = useCallback(
    (captionOverride?: string) => {
      if (!myId || pending.length === 0) {
        return;
      }
      const caption = (captionOverride ?? draft).trim();
      const replyId = reply?.id ?? null;
      const uploads: PendingMediaUpload[] = pending.map((item) => ({
        media_type: item.kind,
        uri: item.uri,
        mime: item.mime ?? null,
        fileName: item.fileName ?? null,
        width: item.width ?? null,
        height: item.height ?? null,
        durationMs: item.durationMs ?? null,
        size: item.size ?? null,
      }));

      haptics.tap();
      uploadCountRef.current += 1;
      setUploadProgress(0);
      // Besteci hemen temizlenir: balon zaten listede.
      setPending([]);
      setDraft('');
      setReply(null);

      sendMessage.mutate(
        {
          kind: uploads[0]?.media_type ?? 'file',
          body: caption || null,
          uploads,
          replyToId: replyId,
          onUploadProgress: (ratio) => setUploadProgress(ratio),
        },
        {
          onSettled: () => {
            uploadCountRef.current = Math.max(0, uploadCountRef.current - 1);
            if (uploadCountRef.current === 0) {
              setUploadProgress(null);
            }
          },
          onError: (error) => {
            Alert.alert(
              'Medya gönderilemedi',
              `${toMessage(error)}\n\nMesajın üzerine dokunarak tekrar deneyebilirsin.`,
            );
          },
        },
      );
    },
    [draft, myId, pending, reply?.id, sendMessage],
  );

  const startVoiceRecording = useCallback(async () => {
    haptics.tap();
    const ok = await voiceRecorder.start();
    if (!ok) {
      Alert.alert(
        'Mikrofon izni gerekli',
        'Sesli mesaj göndermek için mikrofon iznini ayarlardan açmalısın.',
      );
    }
  }, [voiceRecorder]);

  const cancelVoiceRecording = useCallback(async () => {
    haptics.tap();
    await voiceRecorder.cancel();
  }, [voiceRecorder]);

  const sendVoiceRecording = useCallback(async () => {
    const recording = await voiceRecorder.stop();
    if (!recording || recording.durationMs < MIN_VOICE_DURATION_MS) {
      // Çok kısa kayıt "kazara dokunuş" sayılır; dosya zaten çöpe gitti.
      return;
    }
    if (!myId) {
      return;
    }
    const replyId = reply?.id ?? null;

    haptics.tap();
    uploadCountRef.current += 1;
    setUploadProgress(0);
    setReply(null);

    sendMessage.mutate(
      {
        kind: 'audio',
        uploads: [
          {
            media_type: 'audio',
            uri: recording.uri,
            mime: recording.mime,
            durationMs: recording.durationMs,
            size: recording.size,
          },
        ],
        replyToId: replyId,
        onUploadProgress: (ratio) => setUploadProgress(ratio),
      },
      {
        onSettled: () => {
          uploadCountRef.current = Math.max(0, uploadCountRef.current - 1);
          if (uploadCountRef.current === 0) {
            setUploadProgress(null);
          }
        },
        onError: (error) => {
          Alert.alert(
            'Sesli mesaj gönderilemedi',
            `${toMessage(error)}\n\nMesajın üzerine dokunarak tekrar deneyebilirsin.`,
          );
        },
      },
    );
  }, [myId, reply?.id, sendMessage, voiceRecorder]);

  // Video seçildiği anda sıkıştırma ve kapak üretimi başlar: "gönder"e
  // basıldığında iş çoğunlukla bitmiş olur ve yükleme beklemeden başlar.
  const pendingSignature = useMemo(
    () => pending.map((item) => `${item.id}:${item.kind}`).join('|'),
    [pending],
  );
  useEffect(() => {
    if (!pendingSignature) {
      return;
    }
    let active = true;
    for (const item of pending) {
      if (item.kind !== 'video') {
        continue;
      }
      void prepareVideoForUpload({
        uri: item.uri,
        durationMs: item.durationMs ?? null,
        width: item.width ?? null,
        height: item.height ?? null,
        size: item.size ?? null,
      }).catch(() => undefined);
      void generateVideoPoster(item.uri).then((poster) => {
        if (!active || !poster) {
          return;
        }
        setPending((current) =>
          current.map((entry) =>
            entry.id === item.id && entry.posterUri !== poster.uri
              ? { ...entry, posterUri: poster.uri }
              : entry,
          ),
        );
      });
    }
    return () => {
      active = false;
    };
    // `pending` kapak eklendiğinde değişir; işi yalnızca seçim değişince başlat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSignature]);

  const submit = useCallback(() => {
    const body = draft.trim();
    if (pending.length > 0) {
      uploadPending(body);
      return;
    }
    if (!body && !editing) {
      return;
    }

    if (editing) {
      editMessage.mutate(
        { messageId: editing.id, body },
        {
          onSuccess: () => {
            setEditing(null);
            setDraft('');
          },
          onError: (error) => Alert.alert('Düzenlenemedi', toMessage(error)),
        },
      );
      return;
    }

    haptics.tap();
    const replyId = reply?.id ?? null;
    // İyimser satır hemen listeye girer; hata olursa "Tekrar dene" gösterilir.
    setDraft('');
    setReply(null);
    sendMessage.mutate({ kind: 'text', body, replyToId: replyId });
  }, [draft, editing, editMessage, pending.length, reply?.id, sendMessage, uploadPending]);

  const attachImage = useCallback(async () => {
    const picked = await pickMedia({ source: 'library', kind: 'all', multiple: true, limit: 10 });
    if (!picked || picked.length === 0) {
      return;
    }
    setPending((current) => [
      ...current,
      ...picked.slice(0, Math.max(0, 10 - current.length)).map((asset) => ({
        id: Crypto.randomUUID(),
        uri: asset.uri,
        kind: (asset.mediaType === 'video' ? 'video' : 'image') as MessageKind,
        mime: asset.mimeType ?? null,
        fileName: asset.fileName ?? null,
        width: asset.width ?? null,
        height: asset.height ?? null,
        durationMs: asset.durationMs ?? null,
        size: asset.fileSize ?? null,
      })),
    ]);
    inputRef.current?.focus();
  }, []);

  const removePending = useCallback((id: string) => {
    setPending((current) => current.filter((item) => item.id !== id));
  }, []);

  const openMessageMedia = useCallback(
    (message: ChatMessage, startIndex: number) => {
      // Dosya olarak yüklenen video ekleri medya görüntüleyicide video
      // olarak açılmalı; mime bilgisi mesaj düzeyinde media_meta'dadır.
      const metaMime = (message.media_meta as { mime?: unknown } | null)?.mime;
      const fileIsVideo =
        typeof metaMime === 'string' && metaMime.startsWith('video/');
      const items = message.media.flatMap<ViewerMedia>((item) => {
        // Yükleme sürerken sunucu adresi yoktur; iyimser satır kendi yerel
        // dosyasını gösterir.
        const uri = signedMedia.data?.[item.storage_path] ?? item.local_uri ?? null;
        if (!uri) {
          return [];
        }
        const thumb = item.thumbnail_path
          ? (signedMedia.data?.[item.thumbnail_path] ?? null)
          : null;
        return [
          {
            id: item.id,
            uri,
            media_type:
              item.media_type === 'video' ||
              (item.media_type === 'file' && fileIsVideo)
                ? ('video' as const)
                : ('image' as const),
            thumbnailUri: thumb ?? (item.local_uri ? cachedVideoPoster(item.local_uri) : null),
            width: item.width,
            height: item.height,
          },
        ];
      });

      if (items.length === 0 && message.media_path) {
        const uri = signedMedia.data?.[message.media_path];
        if (uri) {
          const thumb = (message.media_meta as { thumb_path?: unknown } | null)?.thumb_path;
          items.push({
            id: message.id,
            uri,
            media_type: message.kind === 'video' ? 'video' : 'image',
            thumbnailUri: typeof thumb === 'string' ? (signedMedia.data?.[thumb] ?? null) : null,
          });
        }
      }

      if (items.length > 0) {
        Keyboard.dismiss();
        setViewer({ items, index: Math.min(startIndex, items.length - 1) });
      }
    },
    [signedMedia.data],
  );

  /**
   * Dosya mesajına dokunma: görüntülenebilir türler (resim/video) ortak
   * galeri görüntüleyicide açılır; diğerleri indirilip sistem paylaşım
   * sayfasına verilir. Eskiden dosya satırında hiçbir eylem yoktu.
   */
  const openFileMessage = useCallback(
    async (message: ChatMessage, index: number) => {
      if (openingFile) {
        return;
      }
      const meta = (message.media_meta ?? {}) as {
        mime?: unknown;
        name?: unknown;
      };
      const items =
        message.media.length > 0
          ? message.media
          : message.media_path
            ? [
                {
                  id: message.id,
                  media_type: message.kind,
                  storage_path: message.media_path,
                  thumbnail_path: null,
                  width: null,
                  height: null,
                  duration_ms: null,
                  sort_order: 0,
                  local_uri: null,
                },
              ]
            : [];
      const item = items[index] ?? items[0];
      if (!item) {
        return;
      }
      const uri = signedMedia.data?.[item.storage_path] ?? item.local_uri ?? null;
      if (!uri) {
        return;
      }
      const mime = typeof meta.mime === 'string' ? meta.mime : null;
      const name = typeof meta.name === 'string' && meta.name ? meta.name : null;
      const viewable =
        item.media_type === 'image' ||
        item.media_type === 'video' ||
        (typeof mime === 'string' &&
          (mime.startsWith('image/') || mime.startsWith('video/')));
      if (viewable) {
        openMessageMedia(message, index);
        return;
      }

      setOpeningFile(true);
      try {
        if (Platform.OS === 'web') {
          await Linking.openURL(uri);
        } else {
          const [FileSystem, Sharing] = await Promise.all([
            import('expo-file-system/legacy'),
            import('expo-sharing'),
          ]);
          const local =
            item.local_uri ??
            (
              await FileSystem.downloadAsync(
                uri,
                `${FileSystem.cacheDirectory}${safeFileName(name, item.id)}`,
              )
            ).uri;
          if (!(await Sharing.isAvailableAsync())) {
            Alert.alert('Dosya açılamadı', 'Cihazında dosya paylaşımı desteklenmiyor.');
            return;
          }
          await Sharing.shareAsync(local, {
            mimeType: mime ?? undefined,
            dialogTitle: name ?? 'Dosya',
          });
        }
      } catch (error) {
        Alert.alert('Dosya açılamadı', toMessage(error));
      } finally {
        setOpeningFile(false);
      }
    },
    [openingFile, openMessageMedia, signedMedia.data],
  );

  const beginCall = useCallback(
    (kind: 'audio' | 'video') => {
      if (!conversationId || conversation.isGroup) {
        Alert.alert('Grup araması', 'Grup aramaları henüz desteklenmiyor.');
        return;
      }
      if (activeCall.hasActiveCall) {
        Alert.alert('Devam eden arama', 'Önce mevcut aramayı bitirmelisin.');
        return;
      }
      startCall.mutate(
        { conversationId, kind },
        {
          // Arama kartı küresel katmanda açılır; küçültülünce baloncuğa döner.
          onSuccess: ({ id }) => activeCall.open(id),
          onError: (error) => Alert.alert('Arama başlatılamadı', error.message),
        },
      );
    },
    [activeCall, conversation.isGroup, conversationId, startCall],
  );

  /**
   * Başlıktaki arama butonları: izin henüz yoksa önce açıklama kartı açılır;
   * izin zaten verilmişse arama doğrudan başlar.
   */
  const requestCall = useCallback(
    async (kind: 'audio' | 'video') => {
      haptics.tap();
      // Grup/devam eden arama kontrolleri beginCall içinde; izin kartını
      // boşuna açmamak için önce aynı erken çıkışlar burada da denenir.
      if (!conversationId || conversation.isGroup || activeCall.hasActiveCall) {
        beginCall(kind);
        return;
      }
      const granted = await callPermissionsGranted(kind).catch(() => false);
      if (granted) {
        beginCall(kind);
      } else {
        setCallPermissionKind(kind);
      }
    },
    [activeCall.hasActiveCall, beginCall, conversation.isGroup, conversationId],
  );

  const openMessageMenu = useCallback((message: ChatMessage) => {
    haptics.tap();
    setMenuMessage(message);
    setMenuOpen(true);
  }, []);

  // story_reply RPC'si hikâyenin muhataba ait olduğunu zorunlu kılar:
  // yanıt bendense hikâye karşı tarafın, bana geldiyse benim hikâyemdir.
  const openStoryReply = useCallback(
    async (message: ChatMessage) => {
      const story = storyReplyOf(message);
      if (!story?.id) return;
      const authorId = message.is_mine ? conversation.peerId : myId;
      if (!authorId) return;
      const result = await fetchStoriesForUser(authorId);
      if (!result.ok || !result.data) return;
      const index = result.data.items.findIndex((item) => item.id === story.id);
      if (index < 0) return;
      haptics.tap();
      setStoryView({ group: result.data, index });
    },
    [conversation.peerId, myId],
  );

  const closeStoryView = useCallback(() => setStoryView(null), []);

  const openStoryProfile = useCallback(
    (group: StoryGroup) => {
      setStoryView(null);
      router.push(`/profile/${group.username}` as never);
    },
    [router],
  );

  const renderMessage = useCallback(
    ({ item, index }: { item: ChatMessage; index: number }) => {
      const older = reversed[index + 1];
      const showDay =
        !older || formatDayLabelTr(older.created_at) !== formatDayLabelTr(item.created_at);
      const showSender =
        conversation.isGroup &&
        !item.is_mine &&
        (!older || older.sender_id !== item.sender_id || showDay);
      const visual = hasVisualMedia(item);
      const bubbleTint = item.is_mine
        ? {
            backgroundColor: chatTheme?.outgoing.bg ?? theme.colors.primary,
            borderBottomRightRadius: 6,
          }
        : {
            backgroundColor: chatTheme?.incoming.bg ?? theme.colors.surface,
            borderColor: chatTheme ? 'transparent' : theme.colors.border,
            borderBottomLeftRadius: 6,
            borderWidth: StyleSheet.hairlineWidth,
          };
      const bubbleTextColor = item.is_mine
        ? (chatTheme?.outgoing.text ?? '#FFFFFF')
        : (chatTheme?.incoming.text ?? 'text');
      const bubbleFootColor = item.is_mine
        ? (chatTheme?.outgoing.meta ?? null)
        : (chatTheme?.incoming.meta ?? null);
      const bubbleTickColor = item.is_mine ? (chatTheme?.outgoing.tick ?? null) : null;

      const renderFoot = (
        light: boolean,
        themed?: { meta: string | null; tick: string | null },
      ) => {
        const metaColor = themed?.meta ?? (light ? 'rgba(255,255,255,0.7)' : 'textTertiary');
        const failedColor = light ? '#FCA5A5' : 'danger';
        return (
          <View style={styles.bubbleFoot}>
            {item.edited_at && !item.deleted_at ? (
              <AppText variant="caption" color={metaColor}>
                düzenlendi
              </AppText>
            ) : null}
            <AppText
              variant="caption"
              color={
                item.delivery_status === 'failed' ? failedColor : metaColor
              }
            >
              {formatTimeTr(item.created_at)}
            </AppText>
            {item.is_mine && !item.deleted_at ? (
              <DeliveryBadge
                status={item.delivery_status}
                onDark={light}
                tickColor={themed?.tick ?? undefined}
              />
            ) : null}
          </View>
        );
      };
      const themedFoot = bubbleFootColor
        ? { meta: bubbleFootColor, tick: bubbleTickColor }
        : undefined;

      const renderReplyQuote = (light: boolean) =>
        item.reply_preview ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yanıtlanan mesaja git"
            onPress={() => (item.reply_preview ? jumpToMessage(item.reply_preview.id) : undefined)}
            style={[
              styles.replyQuote,
              { backgroundColor: light ? 'rgba(255,255,255,0.16)' : theme.colors.surfaceMuted },
            ]}
          >
            <AppText
              variant="caption"
              color={light ? 'rgba(255,255,255,0.9)' : 'primaryDeep'}
              numberOfLines={1}
            >
              @{item.reply_preview.sender_username}
            </AppText>
            <AppText
              variant="caption"
              color={light ? 'rgba(255,255,255,0.75)' : 'textSecondary'}
              numberOfLines={2}
            >
              {item.reply_preview.deleted_at
                ? 'Bu mesaj silindi'
                : (item.reply_preview.body ?? (item.reply_preview.has_media ? 'Medya' : 'Mesaj'))}
            </AppText>
          </Pressable>
        ) : null;

      const retryRow =
        item.is_mine && item.delivery_status === 'failed' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mesajı tekrar gönder"
            onPress={() => sendMessage.retryMessage(item)}
            style={styles.retryRow}
          >
            <Ionicons name="refresh" size={13} color="#FCA5A5" />
            <AppText variant="caption" color="danger">
              Gönderilemedi · Tekrar dene
            </AppText>
          </Pressable>
        ) : null;

      return (
        <View>
          {showDay ? (
            <View style={styles.dayRow}>
              <View style={[styles.dayPill, { backgroundColor: theme.colors.surfaceMuted }]}>
                <AppText variant="caption" color="textSecondary">
                  {formatDayLabelTr(item.created_at)}
                </AppText>
              </View>
            </View>
          ) : null}

          {showSender ? (
            <View style={styles.senderRow}>
              <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                {item.sender_first_name ?? item.sender_username}
              </AppText>
              {item.sender_is_founder ? (
                <FounderBadge size={12} username={item.sender_username} />
              ) : null}
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mesaj seçenekleri"
            onLongPress={() => openMessageMenu(item)}
            onPress={() => {
              if (item.delivery_status === 'failed') {
                sendMessage.retryMessage(item);
              } else if (keyboard.isVisible) {
                // Satır balon genişliğine yayılır; balon yanlarındaki boşluğa
                // dokunmak klavyeyi kapatır (içerideki Pressable'lar dokunuşu
                // kendileri yakaladığı için medya/profil akışı bozulmaz).
                Keyboard.dismiss();
              }
            }}
            delayLongPress={260}
            style={[
              styles.bubbleRow,
              item.is_mine ? styles.rowMine : styles.rowOther,
              highlightId === item.id
                ? { backgroundColor: theme.colors.primarySoft, borderRadius: 14 }
                : null,
            ]}
          >
            {!item.is_mine ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${item.sender_first_name ?? item.sender_username} profilini aç`}
                disabled={!item.sender_username}
                onPressIn={() => prefetchSenderProfile(item.sender_username)}
                onPress={() =>
                  item.sender_username
                    ? router.push(`/profile/${item.sender_username}` as never)
                    : undefined
                }
                hitSlop={4}
              >
                <Avatar
                  uri={mediaPublicUrl('avatar', item.sender_avatar_path)}
                  name={item.sender_first_name ?? item.sender_username}
                  size={30}
                  recycleKey={item.sender_id}
                />
              </Pressable>
            ) : null}

            {visual ? (
              <View
                style={[
                  styles.mediaBubble,
                  item.is_mine ? styles.mediaBubbleMine : styles.mediaBubbleOther,
                ]}
              >
                {renderReplyQuote(false)}
                <View>
                  {item.kind === 'share' ? (
                    <ShareMessageCard
                      message={item}
                      onLongPress={() => openMessageMenu(item)}
                    />
                  ) : (
                    <MessageMedia
                      message={item}
                      signed={signedMedia.data}
                      onOpen={(mediaIndex) => openMessageMedia(item, mediaIndex)}
                      onOpenFile={(mediaIndex) => void openFileMessage(item, mediaIndex)}
                      onLongPress={() => openMessageMenu(item)}
                    />
                  )}
                  {!item.body ? (
                    <View pointerEvents="none" style={styles.mediaStamp}>
                      {renderFoot(true, themedFoot)}
                    </View>
                  ) : null}
                </View>
                {item.body ? (
                  <View style={[styles.bubble, styles.captionBubble, bubbleTint]}>
                    <AppText
                      variant="body"
                      color={bubbleTextColor}
                      style={styles.bubbleText}
                    >
                      {item.body}
                    </AppText>
                    {renderFoot(item.is_mine, themedFoot)}
                  </View>
                ) : null}
                {retryRow}
              </View>
            ) : (
              <View style={[styles.bubble, bubbleTint]}>
                {item.deleted_at ? (
                  <AppText
                    variant="body"
                    color={item.is_mine ? (chatTheme?.outgoing.meta ?? 'rgba(255,255,255,0.75)') : 'textTertiary'}
                  >
                    Bu mesaj silindi
                  </AppText>
                ) : (
                  <>
                    {renderReplyQuote(item.is_mine)}

                    <MessageMedia
                      message={item}
                      signed={signedMedia.data}
                      onOpen={(mediaIndex) => openMessageMedia(item, mediaIndex)}
                      onOpenFile={(mediaIndex) => void openFileMessage(item, mediaIndex)}
                      onLongPress={() => openMessageMenu(item)}
                    />

                    {item.kind === 'share' ? (
                      <ShareMessageCard message={item} />
                    ) : storyReplyOf(item) ? (
                      <StoryReplyBubble
                        message={item}
                        story={storyReplyOf(item)!}
                        textColor={bubbleTextColor}
                        onPress={() => void openStoryReply(item)}
                        onLongPress={() => openMessageMenu(item)}
                      />
                    ) : item.body ? (
                      <AppText
                        variant="body"
                        color={bubbleTextColor}
                        style={styles.bubbleText}
                      >
                        {item.body}
                      </AppText>
                    ) : null}
                  </>
                )}

                {renderFoot(item.is_mine, themedFoot)}
                {retryRow}
              </View>
            )}
          </Pressable>
        </View>
      );
    },
    [
      conversation.isGroup,
      highlightId,
      jumpToMessage,
      openMessageMedia,
      openMessageMenu,
      openStoryReply,
      reversed,
      sendMessage,
      signedMedia.data,
      openFileMessage,
      theme.colors,
      chatTheme,
      prefetchSenderProfile,
      router,
    ],
  );

  // Giriş boşken gönder yerine mikrofon görünür (WhatsApp akışı).
  const voiceMicVisible = !draft.trim() && !editing && pending.length === 0;

  return (
    <VoicePlayerProvider resolveNext={resolveNextVoice}>
    <Screen
      edges={['top', 'left', 'right']}
      padded={false}
      keyboardAware
      // Status bar şeridi dahil tüm ekranın zemini temaya uysun:
      // SafeAreaView'in kendi arka planı üst boşluğu boyar.
      style={
        chatTheme
          ? { backgroundColor: areaBaseColor(chatTheme.areaBg) }
          : undefined
      }
      footer={
        <View
          style={[
            styles.composerWrap,
            {
              // Kart zemini yok: input doğrudan sohbet arka planı üzerinde.
              backgroundColor: 'transparent',
              borderTopColor: chatTheme ? 'transparent' : theme.colors.divider,
              // `Screen` klavye + sistem çubuğu payını ayırır; burada yalnızca
              // klavye ile giriş arasındaki ince nefes payı bırakılır.
              paddingBottom: keyboard.isVisible ? 6 : Math.max(insets.bottom, 8),
            },
          ]}
        >
          {uploadProgress !== null ? (
            <View style={[styles.uploadTrack, { backgroundColor: theme.colors.surfaceMuted }]}>
              <View
                style={[
                  styles.uploadFill,
                  {
                    width: `${Math.round(uploadProgress * 100)}%`,
                    backgroundColor: theme.colors.primary,
                  },
                ]}
              />
            </View>
          ) : null}
          {pending.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.pendingRow}
              keyboardShouldPersistTaps="handled"
            >
              {pending.map((item) => (
                <View
                  key={item.id}
                  style={[styles.pendingTile, { backgroundColor: theme.colors.surfaceMuted }]}
                >
                  {item.kind === 'image' ? (
                    <AppImage source={{ uri: item.uri }} style={styles.pendingImage} />
                  ) : item.kind === 'video' && item.posterUri ? (
                    <AppImage source={{ uri: item.posterUri }} style={styles.pendingImage} />
                  ) : (
                    <View style={styles.pendingIcon}>
                      <Ionicons
                        name={item.kind === 'video' ? 'videocam-outline' : 'document-outline'}
                        size={20}
                        color={theme.colors.textSecondary}
                      />
                      <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                        {item.kind === 'video' ? 'Video' : (item.fileName ?? 'Dosya')}
                      </AppText>
                    </View>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Eklentiyi kaldır"
                    onPress={() => removePending(item.id)}
                    style={styles.pendingRemove}
                  >
                    <Ionicons name="close" size={13} color="#FFFFFF" />
                  </Pressable>
                </View>
              ))}
            </ScrollView>
          ) : null}

          {reply ? (
            <View style={[styles.replyBar, { backgroundColor: theme.colors.surfaceMuted }]}>
              <View style={styles.replyText}>
                <AppText variant="caption" color="primaryDeep">
                  {reply.name} kişisine yanıt
                </AppText>
                <View style={styles.replyPreviewRow}>
                  {reply.hasMedia ? (
                    <Ionicons name="image-outline" size={12} color={theme.colors.textSecondary} />
                  ) : null}
                  <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                    {reply.body}
                  </AppText>
                </View>
              </View>
              <IconButton
                name="close"
                accessibilityLabel="Yanıtı iptal et"
                size={16}
                onPress={() => setReply(null)}
              />
            </View>
          ) : null}

          {editing ? (
            <View style={[styles.replyBar, { backgroundColor: theme.colors.surfaceMuted }]}>
              <View style={styles.replyText}>
                <AppText variant="caption" color="primaryDeep">
                  Mesaj düzenleniyor
                </AppText>
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {editing.body ?? ''}
                </AppText>
              </View>
              <IconButton
                name="close"
                accessibilityLabel="Düzenlemeyi iptal et"
                size={16}
                onPress={() => {
                  setEditing(null);
                  setDraft('');
                }}
              />
            </View>
          ) : null}

          {/* "X yazıyor…" göstergesi giriş alanının hemen üstünde, sol altta
              durur. Satırın yüksekliği her zaman ayrılır: etiket görünüp
              kaybolduğunda liste alanı yeniden ölçülmez, mesajlar zıplamaz. */}
          <View style={styles.typingRow} pointerEvents="none">
            {typing.typingLabel ? (
              <AppText
                variant="caption"
                color="textTertiary"
                numberOfLines={1}
                accessibilityLiveRegion="polite"
              >
                {typing.typingLabel} yazıyor…
              </AppText>
            ) : null}
          </View>

          {voiceRecorder.isRecording ? (
            <View
              style={[
                styles.recordBar,
                { backgroundColor: theme.colors.surfaceMuted },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kaydı iptal et"
                onPress={() => void cancelVoiceRecording()}
                style={({ pressed }) => [styles.attach, { opacity: pressed ? 0.5 : 1 }]}
              >
                <Ionicons name="trash-outline" size={20} color={theme.colors.danger} />
              </Pressable>
              <View style={styles.recordInfo}>
                <View style={[styles.recordDot, { backgroundColor: theme.colors.danger }]} />
                <AppText variant="label" color="text">
                  {formatAudioDuration(voiceRecorder.durationMs / 1000)}
                </AppText>
                <RecordingLevelMeter metering={voiceRecorder.metering} />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sesli mesajı gönder"
                onPress={() => void sendVoiceRecording()}
                style={({ pressed }) => [
                  styles.send,
                  {
                    backgroundColor: chatTheme?.composer.send ?? theme.colors.primary,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Ionicons
                  name="checkmark"
                  size={20}
                  color={chatTheme?.composer.sendText ?? theme.colors.onPrimary}
                />
              </Pressable>
            </View>
          ) : (
            <View style={styles.composer}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Medya ekle"
              onPress={() => void attachImage()}
              style={({ pressed }) => [styles.attach, { opacity: pressed ? 0.5 : 1 }]}
            >
              <Ionicons name="add" size={22} color={chatTheme?.composer.icon ?? theme.colors.textSecondary} />
            </Pressable>
            <View
              style={[
                styles.inputShell,
                {
                  backgroundColor: chatTheme?.composer.input ?? theme.colors.inputBackground,
                  borderColor: chatTheme
                    ? (chatTheme.composer.border ?? 'transparent')
                    : theme.colors.border,
                  borderRadius: chatTheme?.composer.radius ?? theme.radius.pill,
                },
              ]}
            >
              <TextInput
                ref={inputRef}
                value={draft}
                onChangeText={(value) => {
                  setDraft(value.slice(0, 4000));
                  typing.notifyTyping();
                }}
                placeholder={
                  editing
                    ? 'Mesajı düzenle...'
                    : pending.length > 0
                      ? 'Açıklama ekle...'
                      : 'Mesaj yaz...'
                }
                placeholderTextColor={chatTheme?.composer.placeholder ?? theme.colors.textTertiary}
                style={[styles.input, { color: chatTheme?.composer.inputText ?? theme.colors.text }]}
                multiline
                maxLength={4000}
                accessibilityLabel="Mesaj metni"
              />
            </View>

            {voiceMicVisible ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sesli mesaj kaydet"
                disabled={voiceRecorder.busy}
                onPress={() => void startVoiceRecording()}
                style={({ pressed }) => [
                  styles.send,
                  {
                    backgroundColor: chatTheme?.composer.input ?? theme.colors.inputBackground,
                    borderColor: chatTheme
                      ? (chatTheme.composer.border ?? 'transparent')
                      : theme.colors.border,
                    borderWidth: StyleSheet.hairlineWidth,
                    opacity: pressed || voiceRecorder.busy ? 0.6 : 1,
                  },
                ]}
              >
                {voiceRecorder.busy ? (
                  <ActivityIndicator size="small" color={chatTheme?.composer.icon ?? theme.colors.primaryDeep} />
                ) : (
                  <Ionicons name="mic" size={19} color={chatTheme?.composer.icon ?? theme.colors.primaryDeep} />
                )}
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={editing ? 'Düzenlemeyi kaydet' : 'Mesajı gönder'}
                disabled={!draft.trim() && !editing && pending.length === 0}
                onPress={submit}
                style={({ pressed }) => [
                  styles.send,
                  {
                    backgroundColor: chatTheme?.composer.send ?? theme.colors.primary,
                    opacity:
                      !draft.trim() && !editing && pending.length === 0
                        ? 0.4
                        : pressed
                          ? 0.7
                          : 1,
                  },
                ]}
              >
                {editMessage.isPending ? (
                  <ActivityIndicator size="small" color={chatTheme?.composer.sendText ?? theme.colors.onPrimary} />
                ) : (
                  <Ionicons name="arrow-up" size={19} color={chatTheme?.composer.sendText ?? theme.colors.onPrimary} />
                )}
              </Pressable>
            )}
            </View>
          )}
        </View>
      }
    >
      {chatTheme && chatTheme.areaBg !== 'default' ? (
        <ChatAreaBackground
          background={chatTheme.areaBg}
          scrim={chatTheme.scrim}
          scrimOpacity={chatTheme.scrimOpacity}
        />
      ) : null}
      <View style={styles.headerWrap}>
        {conversation.isGroup ? (
          <ScreenHeader
            title={conversation.title}
            subtitle={`${members.data?.length ?? 0} katılımcı`}
            onBack={() => router.back()}
            titleColor={chatTheme?.header.text}
            subtitleColor={chatTheme?.header.subtitle}
            iconColor={chatTheme?.header.icon}
            dividerColor={chatTheme ? 'transparent' : undefined}
            right={
              <View style={styles.headerActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Sohbet temasını özelleştir"
                  onPress={() =>
                    router.push(`/chat-theme?conversationId=${conversationId}` as never)
                  }
                  style={styles.headerAction}
                >
                  <Ionicons
                    name="color-palette-outline"
                    size={20}
                    color={chatTheme?.header.icon ?? theme.colors.text}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Grup bilgisi"
                  onPress={() => router.push(`/chat/${conversationId}/info` as never)}
                  style={styles.headerAction}
                >
                  <Ionicons
                    name="information-circle-outline"
                    size={22}
                    color={chatTheme?.header.icon ?? theme.colors.text}
                  />
                </Pressable>
              </View>
            }
          />
        ) : (
          <View style={styles.header}>
            <IconButton
              name="chevron-back"
              accessibilityLabel="Geri"
              size={22}
              color={chatTheme?.header.icon}
              onPress={() => router.back()}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${conversation.title} profilini aç`}
              disabled={!conversation.peerName}
              onPressIn={prefetchPeerProfile}
              onPress={() =>
                conversation.peerName
                  ? router.push(`/profile/${conversation.peerName}` as never)
                  : undefined
              }
              style={styles.headerPerson}
            >
              <Avatar
                uri={mediaPublicUrl('avatar', conversation.avatarPath)}
                name={conversation.title}
                size={40}
              />
              <View style={styles.headerText}>
                <View style={styles.headerTitleRow}>
                  <AppText
                    variant="title"
                    numberOfLines={1}
                    color={chatTheme?.header.text ?? 'text'}
                    style={styles.headerTitle}
                  >
                    {conversation.title}
                  </AppText>
                  {conversation.peerIsFounder ? (
                    <FounderBadge size={15} username={conversation.peerName} />
                  ) : null}
                </View>
                <AppText
                  variant="caption"
                  color={chatTheme?.header.subtitle ?? 'textTertiary'}
                  numberOfLines={1}
                >
                  {typing.typingLabel ? 'yazıyor…' : 'Sohbet'}
                </AppText>
              </View>
            </Pressable>
            <View style={styles.headerSpacer} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sohbet temasını özelleştir"
              onPress={() =>
                router.push(`/chat-theme?conversationId=${conversationId}` as never)
              }
              style={styles.headerAction}
            >
              <Ionicons
                name="color-palette-outline"
                size={20}
                color={chatTheme?.header.icon ?? theme.colors.text}
              />
            </Pressable>
            {!conversation.isGroup ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Sesli arama"
                  onPress={() => void requestCall('audio')}
                  style={styles.headerAction}
                >
                  <Ionicons
                    name="call-outline"
                    size={21}
                    color={chatTheme?.header.icon ?? theme.colors.text}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Görüntülü arama"
                  onPress={() => void requestCall('video')}
                  style={styles.headerAction}
                >
                  <Ionicons
                    name="videocam-outline"
                    size={22}
                    color={chatTheme?.header.icon ?? theme.colors.text}
                  />
                </Pressable>
              </>
            ) : null}
          </View>
        )}
      </View>

      {/* Boş alana dokununca klavye kapansın. Klavye kapalıyken dokunuş
          hiçbir şey yapmaz; balon/avatar Pressable'ları dokunuşu kendileri
          yakaladığı için menü/yanıt/profil akışı bozulmaz. */}
      <Pressable
        style={{ flex: 1 }}
        onPress={() => {
          if (keyboard.isVisible) {
            Keyboard.dismiss();
          }
        }}
      >
      {messagesQuery.isLoading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : messagesQuery.isError ? (
        <View style={styles.state}>
          <Ionicons name="cloud-offline-outline" size={28} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Mesajlar yüklenemedi.
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Tekrar dene"
            onPress={() => void messagesQuery.refetch()}
          >
            <AppText variant="label" color="primaryDeep">
              Tekrar dene
            </AppText>
          </Pressable>
        </View>
      ) : messages.length === 0 ? (
        <View style={styles.state}>
          <View style={[styles.stateIcon, { backgroundColor: theme.colors.primarySoft }]}>
            <Ionicons
              name="chatbubble-ellipses-outline"
              size={24}
              color={theme.colors.primaryDeep}
            />
          </View>
          <AppText variant="bodyStrong" align="center">
            Sohbeti başlat
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            İlk mesajı göndererek sohbeti başlatabilirsin.
          </AppText>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={reversed}
          renderItem={renderMessage}
          keyExtractor={(item) => item.id}
          inverted
          // Android'de sohbet listesi sonsuz buyumesin: pencere sinirli tutulur,
          // boylece medya mesajlari bellekte birikip kaydirmayi yavaslatmaz.
          initialNumToRender={14}
          maxToRenderPerBatch={10}
          windowSize={11}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          scrollEventThrottle={120}
          onScroll={(event) => {
            // Ters liste: 0 en güncel mesaj. Kullanıcı geçmişe indikçe
            // "son mesaja dön" düğmesi görünür; konum zorla değiştirilmez.
            const away = event.nativeEvent.contentOffset.y > 520;
            if (away !== awayRef.current) {
              awayRef.current = away;
              setAwayFromLatest(away);
            }
          }}
          onScrollToIndexFailed={({ index }) => {
            listRef.current?.scrollToOffset({
              offset: Math.max(0, index * 76),
              animated: true,
            });
          }}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (messagesQuery.hasNextPage && !messagesQuery.isFetchingNextPage) {
              void messagesQuery.fetchNextPage();
            }
          }}
          ListFooterComponent={
            messagesQuery.isFetchingNextPage ? (
              <ActivityIndicator color={theme.colors.primary} style={styles.olderLoader} />
            ) : undefined
          }
        />
      )}
      </Pressable>

      {awayFromLatest ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Son mesaja dön"
          onPress={() => {
            awayRef.current = false;
            setAwayFromLatest(false);
            listRef.current?.scrollToOffset({ offset: 0, animated: true });
          }}
          style={({ pressed }) => [
            styles.jumpLatest,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Ionicons name="arrow-down" size={17} color={theme.colors.primaryDeep} />
        </Pressable>
      ) : null}

      <MediaViewer
        visible={Boolean(viewer)}
        media={viewer?.items ?? []}
        startIndex={viewer?.index ?? 0}
        onClose={() => setViewer(null)}
        closeOnBackdropPress
      />

      <CallPermissionSheet
        visible={callPermissionKind !== null}
        kind={callPermissionKind ?? 'audio'}
        onClose={() => setCallPermissionKind(null)}
        onProceed={() => {
          const kind = callPermissionKind;
          setCallPermissionKind(null);
          if (kind) {
            beginCall(kind);
          }
        }}
      />

      <ActionSheet
        visible={menuOpen}
        title="Mesaj"
        items={
          menuMessage
            ? [
                { key: 'reply', label: 'Yanıtla', icon: 'arrow-undo-outline' },
                ...(menuMessage.kind === 'text' && !menuMessage.deleted_at && menuMessage.is_mine
                  ? [{ key: 'edit', label: 'Düzenle', icon: 'create-outline' as const }]
                  : []),
                {
                  key: 'copy',
                  label: 'Metni kopyala',
                  icon: 'copy-outline',
                  disabled: !menuMessage.body,
                },
                {
                  key: 'share',
                  label: 'Paylaş',
                  icon: 'share-outline',
                  disabled: !menuMessage.body && menuMessage.media.length === 0,
                },
                ...(menuMessage.is_mine && !menuMessage.deleted_at
                  ? [
                      {
                        key: 'delete',
                        label: 'Sil',
                        icon: 'trash-outline' as const,
                        destructive: true,
                      },
                    ]
                  : [
                      {
                        key: 'report',
                        label: 'Şikâyet et',
                        icon: 'flag-outline' as const,
                        destructive: true,
                      },
                      {
                        key: 'block',
                        label: 'Kullanıcıyı engelle',
                        icon: 'ban-outline' as const,
                        destructive: true,
                      },
                    ]),
              ]
            : []
        }
        onClose={closeMenus}
        onSelect={(key) => {
          const message = menuMessage;
          setMenuOpen(false);
          setMenuMessage(null);
          if (!message) {
            return;
          }
          if (key === 'reply') {
            beginReply(message);
          } else if (key === 'edit') {
            setEditing(message);
            setDraft(message.body ?? '');
            inputRef.current?.focus();
          } else if (key === 'copy') {
            if (message.body) {
              void Clipboard.setStringAsync(message.body);
            }
          } else if (key === 'share') {
            void shareContent({
              message:
                message.body ??
                (message.media.length > 0 ? 'Trabzone üzerinden paylaşılan medya' : ''),
            });
          } else if (key === 'delete') {
            Alert.alert('Mesajı sil', 'Bu mesaj silinecek.', [
              { text: 'Vazgeç', style: 'cancel' },
              {
                text: 'Sil',
                style: 'destructive',
                onPress: () =>
                  deleteMessage.mutate(message.id, {
                    onError: (error) => Alert.alert('Silinemedi', toMessage(error)),
                  }),
              },
            ]);
          } else if (key === 'report') {
            setTimeout(
              () =>
                openReport({
                  targetType: 'message',
                  targetId: message.id,
                  targetLabel: message.body?.slice(0, 60) ?? 'Mesaj',
                }),
              280,
            );
          } else if (key === 'block') {
            Alert.alert(
              'Kullanıcıyı engelle',
              `@${message.sender_username} engellenecek. Sohbet geçmişi korunur, yeni mesaj gönderilemez.`,
              [
                { text: 'Vazgeç', style: 'cancel' },
                {
                  text: 'Engelle',
                  style: 'destructive',
                  onPress: () =>
                    blockUser.mutate(message.sender_id, {
                      onError: (error) => Alert.alert('Engellenemedi', toMessage(error)),
                    }),
                },
              ],
            );
          }
        }}
      />

      <StoryViewer
        key={storyView ? `${storyView.group.author_id}-${storyView.index}` : 'closed'}
        group={storyView?.group ?? null}
        groups={storyView ? [storyView.group] : undefined}
        startIndex={storyView?.index ?? 0}
        onOpenProfile={openStoryProfile}
        onClose={closeStoryView}
      />
    </Screen>
    </VoicePlayerProvider>
  );
}

/** Kayıt sırasında mikrofon seviyesini gösteren mini eşitlik çubuğu. */
function RecordingLevelMeter({ metering }: { metering: number | null }) {
  const { theme } = useTheme();
  const level =
    metering == null ? 0.35 : Math.max(0.12, Math.min(1, (metering + 60) / 60));
  const heights = [5, 9, 13, 9, 5];
  return (
    <View style={styles.levelMeter}>
      {heights.map((base, index) => (
        <View
          key={index}
          style={[
            styles.levelBar,
            {
              height: Math.max(3, Math.round(base * (0.45 + level * 0.55))),
              backgroundColor: theme.colors.primary,
              opacity: 0.45 + level * 0.55,
            },
          ]}
        />
      ))}
    </View>
  );
}

function DeliveryBadge({
  status,
  onDark,
  tickColor,
}: {
  status: ChatMessage['delivery_status'];
  onDark: boolean;
  tickColor?: string;
}) {
  const color =
    status === 'read'
      ? (tickColor ?? '#7DD3FC')
      : status === 'failed'
        ? '#FCA5A5'
        : onDark
          ? (tickColor ?? 'rgba(255,255,255,0.78)')
          : 'rgba(0,0,0,0.45)';

  if (status === 'sending') {
    return (
      <Ionicons name="time-outline" size={13} color={color} accessibilityLabel="Gönderiliyor" />
    );
  }
  if (status === 'failed') {
    return (
      <Ionicons name="alert-circle" size={13} color={color} accessibilityLabel="Gönderilemedi" />
    );
  }
  if (status === 'sent') {
    return <Ionicons name="checkmark" size={13} color={color} accessibilityLabel="Gönderildi" />;
  }
  return (
    <Ionicons
      name="checkmark-done"
      size={13}
      color={color}
      accessibilityLabel={status === 'read' ? 'Okundu' : 'İletildi'}
    />
  );
}

/** Tek medyalı sohbet balonunda kutunun en büyük kenarı. */
const SINGLE_MEDIA_MAX_SIDE = 220;
/** Tek video mesajı fotoğraftan daha geniş ve dikdörtgen gösterilir. */
const SINGLE_VIDEO_MAX_WIDTH = 300;

/** Çoklu medya ızgarasının en büyük genişliği. */
const MEDIA_GRID_MAX_WIDTH = 280;
const MEDIA_GRID_GAP = 4;

/** Medya kutusunun genişliği (balon en fazla ~%72). */
function bubbleMediaEstimate(single: boolean, windowWidth: number): number {
  const bubble = Math.max(120, windowWidth * 0.72 - 24);
  return single ? Math.min(SINGLE_MEDIA_MAX_SIDE, bubble) : Math.min(MEDIA_GRID_MAX_WIDTH, bubble);
}

/** Medya ve geçerli paylaşım kartları balonsuz (şeffaf kenarlı) çizilir; ses hariç. */
function hasVisualMedia(message: ChatMessage): boolean {
  if (message.deleted_at || message.kind === 'audio') {
    return false;
  }
  if (message.kind === 'share') {
    const share = ((message.media_meta ?? {}) as {
      share?: { id?: string; type?: string };
    }).share;
    return Boolean(share?.id && (share.type === 'post' || share.type === 'reel'));
  }
  return message.media.length > 0 || Boolean(message.media_path);
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type ShareMessagePayload = {
  type?: string;
  id?: string;
  title?: string;
  subtitle?: string;
  kind_label?: string;
  image_url?: string | null;
  avatar_url?: string | null;
  author_name?: string;
  author_username?: string;
  ratio?: number | null;
  is_video?: boolean;
  media_url?: string | null;
  media_type?: string | null;
  has_note?: boolean;
};

/**
 * `kind='share'` mesajı: büyük medya penceresi + ince bilgi satırı.
 * Balon/kart zemini yok — medya kendisi ana görsel, kenarlar şeffaf.
 * Dokununca içeriği açar; not varsa balon dalındaki caption balonu gösterir.
 */
function ShareMessageCard({
  message,
  onLongPress,
}: {
  message: ChatMessage;
  onLongPress?: () => void;
}) {
  const { theme } = useTheme();
  const router = useRouter();
  const { width: windowWidth } = useWindowDimensions();
  const share = ((message.media_meta ?? {}) as { share?: ShareMessagePayload }).share;

  if (!share?.id || (share.type !== 'post' && share.type !== 'reel')) {
    return message.body ? (
      <AppText variant="body" style={styles.bubbleText}>
        {message.body}
      </AppText>
    ) : null;
  }

  const open = () =>
    router.push(
      (share.type === 'reel' ? `/reel/${share.id}` : `/post/${share.id}`) as never,
    );

  const mediaW = Math.min(300, Math.max(200, Math.round(windowWidth * 0.62)));
  // Video paylaşımları sohbet videolarıyla aynı dikdörtgen oranı kullanır
  // (16:9); kapak görseli cover ile kırpılır. Görsel gönderiler kendi
  // oranını korur.
  const ratio = share.is_video
    ? 16 / 9
    : typeof share.ratio === 'number' && share.ratio > 0
      ? share.ratio
      : 1.25;
  const mediaH = share.image_url ? Math.round(mediaW / ratio) : 190;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${share.kind_label ?? 'İçerik'} aç`}
      onPress={open}
      onLongPress={onLongPress}
      delayLongPress={350}
      style={({ pressed }) => [styles.shareWrap, { opacity: pressed ? 0.85 : 1 }]}
    >
      <View
        style={[
          styles.shareMedia,
          { width: mediaW, height: mediaH, backgroundColor: theme.colors.surfaceMuted },
        ]}
      >
        {share.image_url ? (
          <AppImage
            source={{ uri: share.image_url }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
          />
        ) : (
          <View style={styles.shareMediaFallback}>
            <Ionicons
              name={share.type === 'reel' ? 'videocam-outline' : 'document-text-outline'}
              size={30}
              color={theme.colors.textTertiary}
            />
          </View>
        )}
        {share.is_video ? (
          <View style={styles.sharePlay} pointerEvents="none">
            <Ionicons name="play" size={22} color="#FFFFFF" />
          </View>
        ) : null}
      </View>
      <View style={[styles.shareInfo, { width: mediaW }]}>
        <Avatar
          uri={share.avatar_url ?? undefined}
          name={share.author_name ?? share.author_username ?? share.subtitle ?? ''}
          size={26}
        />
        <View style={styles.shareInfoText}>
          {share.kind_label ? (
            <AppText variant="caption" color="primaryDeep">
              {share.kind_label}
            </AppText>
          ) : null}
          {share.title ? (
            <AppText variant="label" color="text" numberOfLines={1}>
              {share.title}
            </AppText>
          ) : null}
          {share.subtitle ? (
            <AppText variant="caption" color="textTertiary" numberOfLines={1}>
              {share.subtitle}
            </AppText>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

type StoryReplyMeta = {
  id?: string;
  media_path?: string | null;
  media_type?: string | null;
  media_bucket?: string | null;
};

/** `story_reply` RPC'si `media_meta.story`'ye hikâye medyasını gömer. */
function storyReplyOf(message: ChatMessage): StoryReplyMeta | null {
  const story = ((message.media_meta ?? {}) as { story?: StoryReplyMeta }).story;
  return story && typeof story === 'object' ? story : null;
}

/**
 * Hikâye yanıtı: mesaj üstünde kompakt "bağlam kartı" olarak görünür —
 * sol tarafta story halkalı portre küçük görsel, yanında "Hikâye" etiketi
 * ve yön bilgisi; altında yanıt metni. Hikâye kalktığında/süresi dolduğunda
 * küçük görsel yerine saat simgesi ve "artık mevcut değil" notu gösterir.
 */
function StoryReplyBubble({
  message,
  story,
  textColor,
  onPress,
  onLongPress,
}: {
  message: ChatMessage;
  story: StoryReplyMeta;
  textColor: string;
  onPress?: () => void;
  onLongPress?: () => void;
}) {
  const { theme } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const { data: status, isLoading } = useStoryActiveStatus(story.id);

  const isUnavailable = !isLoading && status && status.is_active === false;

  const uri = story.media_path && !isUnavailable
    ? publicMediaUrl(
        (story.media_bucket as 'stories' | 'posts' | 'reels' | null) ?? 'stories',
        story.media_path,
      )
    : null;
  const isVideo = story.media_type === 'video';
  // Balon içeriğe göre daraldığı için kart genişliği ekrandan hesaplanır;
  // aksi halde kısa yanıtlarda kart ince bir sütuna çöker.
  const cardWidth = Math.min(228, Math.max(176, Math.round(windowWidth * 0.58)));

  // Giden balon renkli zeminde durur; kart alıntı alanıyla aynı cam dilini kullanır.
  const light = message.is_mine;
  const cardBg = light ? 'rgba(255,255,255,0.16)' : theme.colors.surfaceMuted;
  const labelColor = light ? 'rgba(255,255,255,0.95)' : 'text';
  const subColor = light ? 'rgba(255,255,255,0.7)' : 'textSecondary';
  const accentColor = light ? '#FFFFFF' : theme.colors.accent;
  const mutedIcon = light ? 'rgba(255,255,255,0.7)' : theme.colors.textSecondary;

  return (
    <View style={{ width: cardWidth, gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={350}
        accessibilityLabel="Hikâye yanıtını aç"
        style={({ pressed }) => [
          styles.storyReplyCard,
          { backgroundColor: cardBg, opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <View
          style={[
            styles.storyReplyThumb,
            {
              borderColor: isUnavailable ? (light ? 'rgba(255,255,255,0.35)' : theme.colors.border) : accentColor,
              backgroundColor: 'rgba(0,0,0,0.2)',
            },
          ]}
        >
          {isUnavailable ? (
            <Ionicons name="time-outline" size={18} color={mutedIcon} />
          ) : isVideo ? (
            <View style={styles.storyReplyPlay} pointerEvents="none">
              <Ionicons name="play" size={12} color="#FFFFFF" />
            </View>
          ) : uri ? (
            <AppImage
              source={{ uri }}
              style={StyleSheet.absoluteFill}
              contentFit="cover"
            />
          ) : (
            <Ionicons name="image-outline" size={16} color={mutedIcon} />
          )}
        </View>

        <View style={styles.storyReplyTexts}>
          <View style={styles.storyReplyLabelRow}>
            <Ionicons name="sparkles" size={11} color={accentColor} />
            <AppText
              variant="caption"
              color={labelColor}
              numberOfLines={1}
              style={styles.storyReplyLabel}
            >
              Hikâye
            </AppText>
          </View>
          <AppText variant="caption" color={subColor} numberOfLines={2}>
            {isUnavailable
              ? 'Artık mevcut değil'
              : (message.is_mine ? 'Yanıtladın' : 'Yanıt verdi')}
          </AppText>
        </View>
      </Pressable>

      {message.body ? (
        <AppText variant="body" color={textColor} style={styles.bubbleText}>
          {message.body}
        </AppText>
      ) : null}
    </View>
  );
}

/** Paylaşım/dosya sistemi için güvenli dosya adı (uzantı korunur). */
function safeFileName(name: string | null, fallbackId: string): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/[^\w.\- ]/g, '_').slice(0, 80).trim();
  return clean || `dosya-${fallbackId.slice(0, 8)}`;
}

function MessageMedia({
  message,
  signed,
  onOpen,
  onOpenFile,
  onLongPress,
}: {
  message: ChatMessage;
  signed: Record<string, string> | undefined;
  onOpen: (index: number) => void;
  onOpenFile?: (index: number) => void;
  onLongPress?: () => void;
}) {
  const { theme } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const meta = (message.media_meta ?? {}) as {
    name?: string;
    size?: number;
    width?: number;
    height?: number;
    duration?: number;
    thumb_path?: string;
  };

  const legacy =
    message.media.length === 0 && message.media_path
      ? [
          {
            id: message.id,
            media_type: message.kind,
            storage_path: message.media_path,
            thumbnail_path: typeof meta.thumb_path === 'string' ? meta.thumb_path : null,
            width: meta.width ?? null,
            height: meta.height ?? null,
            duration_ms: typeof meta.duration === 'number' ? meta.duration : null,
            sort_order: 0,
            local_uri: null,
          },
        ]
      : [];
  const items = message.media.length > 0 ? message.media : legacy;
  const single = items.length === 1;

  /**
   * Hücre boyutları pencere genişliğinden sayısal olarak hesaplanır.
   * Yüzde genişlik + `aspectRatio` kombinasyonu Yoga'da yüksekliği 0'a
   * düşürebiliyor; balonsuz düzende ölçüme bağlı genişlik de her ölçümde
   * küçülerek daralıyordu.
   */
  const gridWidth = Math.round(bubbleMediaEstimate(false, windowWidth));
  const cellWidth = Math.floor((gridWidth - MEDIA_GRID_GAP) / 2);
  const cellHeight = Math.round(cellWidth / 1.08);
  const singleWidth = Math.round(bubbleMediaEstimate(true, windowWidth));
  const bubbleWidth = Math.max(120, windowWidth * 0.72 - 24);
  const singleVideoWidth = Math.round(Math.min(SINGLE_VIDEO_MAX_WIDTH, bubbleWidth));
  const singleIsVideo = single && items[0]?.media_type === 'video';
  const singleBoxWidth = singleIsVideo ? singleVideoWidth : singleWidth;

  if (items.length === 0) {
    return null;
  }

  if (message.kind === 'audio' || items.some((item) => item.media_type === 'audio')) {
    return <VoiceMessageCard message={message} signed={signed} />;
  }

  if (message.kind === 'file') {
    return (
      <View style={styles.fileList}>
        {items.slice(0, 4).map((fileItem, fileIndex) => {
          const isFirst = fileIndex === 0;
          const size =
            isFirst && typeof meta.size === 'number' && meta.size > 0
              ? formatFileSize(meta.size)
              : null;
          return (
            <Pressable
              key={fileItem.id}
              accessibilityRole="button"
              accessibilityLabel="Dosyayı aç"
              onPress={() => onOpenFile?.(fileIndex)}
              onLongPress={onLongPress}
              delayLongPress={260}
              style={({ pressed }) => [
                styles.fileRow,
                {
                  backgroundColor: theme.colors.surfaceMuted,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <View style={[styles.fileIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons
                  name="document-outline"
                  size={17}
                  color={theme.colors.primaryDeep}
                />
              </View>
              <View style={styles.fileText}>
                <AppText variant="caption" color="text" numberOfLines={1}>
                  {isFirst ? (meta.name ?? 'Dosya') : 'Dosya'}
                </AppText>
                {size ? (
                  <AppText variant="caption" color="textTertiary" numberOfLines={1}>
                    {size}
                  </AppText>
                ) : null}
              </View>
              <Ionicons
                name="chevron-forward"
                size={14}
                color={theme.colors.textTertiary}
              />
            </Pressable>
          );
        })}
        {items.length > 4 ? (
          <AppText variant="caption" color="textTertiary">
            +{items.length - 4} dosya daha
          </AppText>
        ) : null}
      </View>
    );
  }

  const visible = items.slice(0, 4);

  return (
    <View style={[styles.mediaGrid, { width: single ? singleBoxWidth : gridWidth }]}>
      {visible.map((item, index) => {
        const remote = signed?.[item.storage_path] ?? null;
        const local = item.local_uri ?? null;
        // Yükleme bitmeden yerel dosya gösterilir; sunucu adresi gelince yerini alır.
        const uri = remote ?? local;
        const remoteThumb = item.thumbnail_path ? (signed?.[item.thumbnail_path] ?? null) : null;
        const thumb = remoteThumb ?? (local ? cachedVideoPoster(local) : null);
        const isVideo = item.media_type === 'video';
        const ratio =
          item.width && item.height
            ? Math.min(Math.max(item.width / item.height, 0.72), isVideo ? 2 : 1.7)
            : isVideo
              ? 16 / 9
              : 4 / 3;
        const tileWidth = single ? (isVideo ? singleVideoWidth : singleWidth) : cellWidth;
        const tileHeight = single
          ? Math.round(tileWidth / ratio)
          : isVideo
            ? Math.round(cellWidth / ratio)
            : cellHeight;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="imagebutton"
            accessibilityLabel={
              item.media_type === 'video' ? 'Videoyu tam ekran aç' : 'Fotoğrafı tam ekran aç'
            }
            onPress={() => onOpen(index)}
            onLongPress={onLongPress}
            delayLongPress={260}
            style={[
              styles.mediaTile,
              { width: tileWidth, height: tileHeight },
              !uri ? { backgroundColor: theme.colors.surfaceMuted } : null,
            ]}
          >
            {!uri ? (
              <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            ) : item.media_type === 'video' ? (
              <VideoThumbnail posterUri={thumb} hideDuration style={StyleSheet.absoluteFill} />
            ) : (
              <AppImage
                source={{ uri }}
                style={StyleSheet.absoluteFill}
                recycleKey={item.id}
                contentFit="cover"
              />
            )}
            {!remote && local && item.media_type !== 'video' ? (
              <View style={styles.mediaSending}>
                <ActivityIndicator size="small" color="#FFFFFF" />
              </View>
            ) : null}
            {item.media_type === 'video' ? (
              <View style={styles.videoBadge}>
                <Ionicons name="videocam" size={12} color="#FFFFFF" />
                {formatVideoDuration(item.duration_ms) ? (
                  <AppText variant="caption" color="#FFFFFF">
                    {formatVideoDuration(item.duration_ms)}
                  </AppText>
                ) : null}
              </View>
            ) : null}
            {index === 3 && items.length > 4 ? (
              <View style={styles.moreBadge}>
                <AppText variant="caption" color="#FFFFFF">
                  +{items.length - 4}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  headerWrap: { paddingHorizontal: 16, paddingTop: 4 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
  headerSpacer: { flex: 1 },
  headerPerson: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerText: { flexShrink: 1, gap: 1 },
  headerAction: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  state: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 40 },
  stateIcon: {
    width: 54,
    height: 54,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  dayRow: { alignItems: 'center', paddingVertical: 10 },
  dayPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  senderLabel: { marginLeft: 42, marginBottom: 2 },
  senderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginLeft: 42,
    marginBottom: 2,
  },
  headerTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  headerTitle: { flexShrink: 1 },
  bubbleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7, marginVertical: 2 },
  rowMine: { justifyContent: 'flex-end' },
  rowOther: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '78%', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, gap: 4 },
  bubbleText: { lineHeight: 21 },
  shareWrap: { gap: 8 },
  shareMedia: { borderRadius: 16, overflow: 'hidden' },
  shareMediaFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  sharePlay: {
    position: 'absolute',
    alignSelf: 'center',
    top: '50%',
    marginTop: -19,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shareInfo: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 2 },
  shareInfoText: { flex: 1, gap: 1 },
  storyReplyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    padding: 8,
    paddingRight: 12,
  },
  storyReplyThumb: {
    width: 42,
    height: 60,
    borderRadius: 10,
    borderWidth: 1.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  storyReplyTexts: { flex: 1, gap: 2 },
  storyReplyLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  storyReplyLabel: { fontWeight: '700', letterSpacing: 0.2 },
  storyReplyPlay: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubbleFoot: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-end' },
  retryRow: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-end' },
  replyPreviewRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  replyQuote: { borderRadius: 10, paddingHorizontal: 9, paddingVertical: 6, gap: 1 },
  mediaBubble: { maxWidth: '78%', gap: 4 },
  mediaBubbleMine: { alignItems: 'flex-end' },
  mediaBubbleOther: { alignItems: 'flex-start' },
  captionBubble: { maxWidth: '100%' },
  mediaStamp: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  mediaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: MEDIA_GRID_GAP,
  },
  mediaTile: {
    borderRadius: 16,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaCell: { width: '48.6%' },
  videoBadge: {
    position: 'absolute',
    left: 6,
    bottom: 6,
    minWidth: 24,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.45)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  mediaSending: {
    position: 'absolute',
    right: 7,
    top: 7,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreBadge: {
    position: 'absolute',
    right: 7,
    top: 7,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  mediaImage: { width: 210, height: 210, borderRadius: 12 },
  mediaVideo: { width: 220, borderRadius: 12, overflow: 'hidden' },
  mediaPlaceholder: {
    width: 190,
    height: 130,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  fileList: { gap: 6 },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 12,
    maxWidth: 260,
  },
  fileIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileText: { flexShrink: 1, gap: 1 },
  pendingRow: { gap: 8, paddingVertical: 2, paddingHorizontal: 2 },
  pendingTile: {
    width: 62,
    height: 62,
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingImage: { width: '100%', height: '100%' },
  pendingIcon: { alignItems: 'center', justifyContent: 'center', gap: 2, paddingHorizontal: 4 },
  pendingRemove: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 19,
    height: 19,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  composerWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
    gap: 6,
  },
  jumpLatest: {
    position: 'absolute',
    right: 16,
    bottom: 14,
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 12,
  },
  uploadTrack: {
    height: 2.5,
    borderRadius: 2,
    overflow: 'hidden',
    marginHorizontal: 4,
  },
  uploadFill: { height: 2.5, borderRadius: 2 },
  replyBar: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderRadius: 12 },
  replyText: { flex: 1, gap: 1 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  recordBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 24,
    paddingHorizontal: 6,
    paddingVertical: 5,
  },
  recordInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
  },
  recordDot: { width: 8, height: 8, borderRadius: 4 },
  levelMeter: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: 14 },
  levelBar: { width: 3, borderRadius: 1.5 },
  attach: { width: 34, height: 40, alignItems: 'center', justifyContent: 'center' },
  inputShell: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    justifyContent: 'center',
    minHeight: 42,
  },
  input: { fontSize: 15, maxHeight: 110, paddingTop: 9, paddingBottom: 9 },
  send: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  /**
   * Yazıyor göstergesi için ayrılan satır. İçerik boşken de yer kaplar;
   * böylece etiket belirdiğinde/kaybolduğunda sohbet listesi yeniden
   * ölçülmez (mesajların yukarı-aşağı zıplaması engellenir).
   */
  typingRow: { height: 15, justifyContent: 'center' },
  olderLoader: { paddingVertical: 14 },
});
