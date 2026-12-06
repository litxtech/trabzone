import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import { useQueryClient } from '@tanstack/react-query';
import { useVideoPlayer, VideoView } from 'expo-video';
import { forwardRef, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Image as SvgImage,
  LinearGradient,
  Polygon,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import { AppImage, AppText, Avatar, Button, GlassSheet, TextField } from '@/components/ui';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboard } from '@/providers/keyboard';
import {
  DraggableOverlayText,
  type OverlayText,
} from '@/features/feed/components/DraggableOverlayText';
import { feedQueryKeys, repostPost } from '@/features/feed/services/feed-service';
import { createStory } from '@/features/feed/services/stories-service';
import { useDiscoverPeople } from '@/features/discovery/hooks/use-discover';
import type { DiscoverProfile } from '@/features/discovery/services/discover-service';
import { uploadMedia } from '@/features/media/media-service';
import {
  chatQueryKeys,
  sendMessage,
  startDirectConversation,
} from '@/features/messaging/services/messaging-service';
import { useConversations } from '@/features/messaging/hooks/use-chat';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import {
  capsShareLink,
  liveNewsShareLink,
  postShareLink,
  reelShareLink,
} from '@/features/share/links';
import { useTheme } from '@/theme/ThemeProvider';
import { errorMessage } from '@/services/errors';
import { useSession } from '@/stores/auth-store';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';
import { useDebouncedValue } from '@/hooks/use-debounced-value';

import { shareMetaFor, sharePayload, type ShareMeta } from './share-meta';
import { useInAppShareStore, type ShareableContent } from './share-store';

const STORY_W = 1080;
const STORY_H = 1920;

type SheetView = 'dm' | 'story';

/**
 * "Trabzone içinde paylaş" alt paneli. Dış paylaşımdan (`share-action.ts`)
 * bağımsızdır: akışa repost, hikâyeye bağlantı kartı ve DM içerik kartı sunar.
 */
export function InAppShareSheet() {
  const content = useInAppShareStore((state) => state.content);
  const close = useInAppShareStore((state) => state.close);
  const [view, setView] = useState<SheetView>('dm');
  const [note, setNote] = useState('');

  const meta = useMemo(() => (content ? shareMetaFor(content) : null), [content]);

  const handleClose = () => {
    setView('dm');
    setNote('');
    close();
  };

  return (
    <GlassSheet
      visible={Boolean(content && meta)}
      onClose={handleClose}
      title="Paylaş"
      subtitle={meta ? `${meta.kindLabel} · @${meta.authorUsername}` : undefined}
    >
      {content && meta ? (
        <ShareSheetBody
          key={`${content.kind}-${meta.id}`}
          content={content}
          meta={meta}
          view={view}
          setView={(next) => {
            haptics.selection();
            setView(next);
          }}
          note={note}
          setNote={setNote}
          onClose={handleClose}
        />
      ) : null}
    </GlassSheet>
  );
}

// -----------------------------------------------------------------------------
// Gövde: önizleme + hedef seçimi
// -----------------------------------------------------------------------------

type SheetAction = 'feed' | 'copy' | null;

function ShareSheetBody({
  content,
  meta,
  view,
  setView,
  note,
  setNote,
  onClose,
}: {
  content: ShareableContent;
  meta: ShareMeta;
  view: SheetView;
  setView: (view: SheetView) => void;
  note: string;
  setNote: (value: string) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const session = useSession();
  const myId = session?.user?.id ?? null;

  const [busy, setBusy] = useState<SheetAction>(null);
  const [copied, setCopied] = useState(false);

  const shareLink = useMemo(() => {
    if (content.kind === 'reel') {
      const reel = content.reel;
      return reel.live_news_id ? liveNewsShareLink(reel.live_news_id) : reelShareLink(reel.id);
    }
    if (content.kind === 'caps') {
      return capsShareLink(content.caps.id);
    }
    const post = content.post;
    return post.live_news ? liveNewsShareLink(post.id) : postShareLink(post.id);
  }, [content]);

  // Kendi gönderisi ve yeniden paylaşım akışa repost edilemez
  // (feed_repost yalnızca başkalarının gönderilerini kabul eder).
  const canRepost =
    content.kind === 'post' && !content.post.is_mine && !content.post.is_repost;
  // Hikâye bağlantısı story_create'de yalnızca post|reel kabul eder; caps
  // için hikâye kartı bağlantısız kalacağından seçenek gizlenir.
  const canStory = content.kind !== 'caps';

  // Alt çubuktaki kopyalama paneli kapatmaz; simge kısa süreli onaya döner.
  const copyLink = async () => {
    haptics.tap();
    setBusy('copy');
    await Clipboard.setStringAsync(shareLink);
    haptics.success();
    setCopied(true);
    setBusy(null);
    setTimeout(() => setCopied(false), 1600);
  };

  const repostToFeed = async () => {
    if (content.kind !== 'post') {
      return;
    }
    haptics.tap();
    setBusy('feed');
    const result = await repostPost(content.post.id, note.trim() || null);
    setBusy(null);
    if (!result.ok) {
      Alert.alert('Paylaşılamadı', result.error.message);
      return;
    }
    haptics.success();
    void queryClient.invalidateQueries({ queryKey: ['feed'] });
    onClose();
  };

  if (view === 'story') {
    return (
      <StoryShareView
        meta={meta}
        note={note}
        setNote={setNote}
        myId={myId}
        onBack={() => setView('dm')}
        onDone={onClose}
      />
    );
  }

  return (
    <DmPicker
      meta={meta}
      note={note}
      setNote={setNote}
      myId={myId}
      canRepost={canRepost}
      canStory={canStory}
      actionBusy={busy}
      copied={copied}
      onOpenStory={() => setView('story')}
      onRepost={() => void repostToFeed()}
      onCopy={() => void copyLink()}
      onBack={onClose}
      onSent={onClose}
    />
  );
}

// -----------------------------------------------------------------------------
// Mesajla gönder — alıcı seçici
// -----------------------------------------------------------------------------

function DmPicker({
  meta,
  note,
  setNote,
  myId,
  canRepost,
  canStory,
  actionBusy,
  copied,
  onOpenStory,
  onRepost,
  onCopy,
  onBack,
  onSent,
}: {
  meta: ShareMeta;
  note: string;
  setNote: (value: string) => void;
  myId: string | null;
  canRepost: boolean;
  canStory: boolean;
  actionBusy: SheetAction;
  copied: boolean;
  onOpenStory: () => void;
  onRepost: () => void;
  onCopy: () => void;
  onBack: () => void;
  onSent: () => void;
}) {
  const { theme } = useTheme();
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { height: keyboardHeight } = useKeyboard();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Record<string, DiscoverProfile>>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const debouncedQuery = useDebouncedValue(query, 300);
  const discovery = useDiscoverPeople({
    query: debouncedQuery,
    city: null,
    sort: 'popular',
    enabled: Boolean(myId),
  });
  const conversations = useConversations();

  // Alıcı ızgarası: satır başına tam 5 hücre; cam panel padding'i 18*2,
  // kalan alan 4 adet 8px boşluğa bölünür.
  const personCellWidth = Math.floor((winW - 36 - 4 * 8) / 5);

  // En son mesajlaşılan kişiler keşif sonuçlarının önüne geçer; konuşma
  // listesinde olup keşifte görünmeyenler de sentetik profille eklenir.
  const recentPeers = useMemo(
    () =>
      (conversations.data ?? [])
        .filter((conv) => conv.kind === 'direct' && conv.peer_id)
        .slice()
        .sort((a, b) =>
          (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''),
        ),
    [conversations.data],
  );

  const { recentPeople, otherPeople } = useMemo(() => {
    const discovered = discovery.data ?? [];
    // Arama aktifken yalnızca eşleşen sonuçlar listelenir; sık yazışılanlar
    // bölümü sorguyla kirlenmez.
    if (debouncedQuery.trim()) {
      return { recentPeople: [] as DiscoverProfile[], otherPeople: discovered };
    }
    const byId = new Map(discovered.map((person) => [person.id, person]));
    const recent: DiscoverProfile[] = [];
    const seen = new Set<string>();
    for (const conv of recentPeers) {
      const peerId = conv.peer_id;
      if (!peerId || peerId === myId || seen.has(peerId)) {
        continue;
      }
      const found = byId.get(peerId);
      recent.push(
        found ?? {
          id: peerId,
          username: conv.peer_username ?? '',
          first_name: null,
          last_name: null,
          bio: null,
          city: null,
          avatar_path: conv.avatar_path,
          is_verified: conv.peer_verified,
          is_supporter: conv.peer_is_supporter,
          is_founder: conv.peer_is_founder,
          followers_count: 0,
          created_at: '',
          is_following: false,
          profile_visibility: 'public',
        },
      );
      seen.add(peerId);
    }
    return {
      recentPeople: recent,
      otherPeople: discovered.filter((person) => !seen.has(person.id)),
    };
  }, [discovery.data, recentPeers, debouncedQuery, myId]);
  const selectedList = useMemo(() => Object.values(selected), [selected]);

  // Cam panelin sabit chrome'u (grabber + padding + gap) düşülünce kalan
  // yükseklik kök yüksekliği olur; klavye açılınca panel kökü kadar kısalır
  // ki başlık ve alt eylem çubuğu ekran dışında kalmasın.
  const baseHeight = Math.max(
    320,
    Math.round(winH * 0.86 - insets.bottom - 48),
  );
  const rootHeight = useAnimatedStyle(() => {
    const kb =
      keyboardHeight.value + (Platform.OS === 'android' ? insets.bottom : 0);
    return { height: Math.max(280, baseHeight - (kb > 0 ? kb : 0)) };
  });

  const toggle = (person: DiscoverProfile) => {
    haptics.selection();
    setSelected((current) => {
      const next = { ...current };
      if (next[person.id]) {
        delete next[person.id];
      } else {
        next[person.id] = person;
      }
      return next;
    });
  };

  const send = async () => {
    if (selectedList.length === 0 || sending) {
      return;
    }
    haptics.tap();
    setSending(true);
    setError(null);
    const body = note.trim() || null;
    const mediaMeta = { share: { ...sharePayload(meta), has_note: Boolean(body) } };
    let sent = 0;
    let failed = 0;
    let firstError: string | null = null;
    for (const person of selectedList) {
      try {
        const conversation = await unwrap(startDirectConversation(person.id));
        await unwrap(
          sendMessage({
            conversationId: conversation.id,
            kind: 'share',
            body,
            mediaMeta,
            clientId: Crypto.randomUUID(),
          }),
        );
        sent += 1;
      } catch (cause) {
        failed += 1;
        // AppError nesnesi (Error değil) fırlatılır; mesajı yüzeye çıkar.
        firstError ??= (cause as { message?: string } | null)?.message ?? null;
      }
    }
    setSending(false);
    void queryClient.invalidateQueries({ queryKey: chatQueryKeys.list });
    if (sent > 0) {
      haptics.success();
    }
    if (failed === 0) {
      onSent();
      return;
    }
    setError(
      sent > 0
        ? `${sent} kişiye gönderildi, ${failed} kişiye gönderilemedi.`
        : (firstError ?? 'Mesaj gönderilemedi. Daha sonra tekrar dene.'),
    );
  };

  const renderPerson = (person: DiscoverProfile) => {
    const name =
      `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() ||
      person.username;
    const isSelected = Boolean(selected[person.id]);
    return (
      <Pressable
        key={person.id}
        accessibilityRole="button"
        accessibilityLabel={`${name} ${isSelected ? 'seçimini kaldır' : 'seç'}`}
        accessibilityState={{ selected: isSelected }}
        onPress={() => toggle(person)}
        style={({ pressed }) => [
          styles.personCell,
          { width: personCellWidth, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <View
          style={[
            styles.personAvatarRing,
            { borderColor: isSelected ? theme.colors.primary : 'transparent' },
          ]}
        >
          <Avatar
            uri={mediaPublicUrl('avatar', person.avatar_path)}
            name={name}
            size={52}
          />
          {isSelected ? (
            <View style={[styles.personCheck, { backgroundColor: theme.colors.primary }]}>
              <Ionicons name="checkmark" size={11} color={theme.colors.onPrimary} />
            </View>
          ) : null}
        </View>
        <AppText variant="caption" numberOfLines={1} align="center" style={styles.personName}>
          {name}
        </AppText>
      </Pressable>
    );
  };

  return (
    <Animated.View style={[styles.dmRoot, rootHeight]}>
      <View style={styles.subHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Geri"
          onPress={onBack}
          hitSlop={8}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={20} color={theme.colors.text} />
          <AppText variant="label">Geri</AppText>
        </Pressable>
        <AppText variant="label">
          {selectedList.length > 0 ? `${selectedList.length} kişi seçildi` : 'Kişi seç'}
        </AppText>
        <View style={{ width: 56 }} />
      </View>

      <DmPreviewBar meta={meta} />

      <DmSearchBar value={query} onChangeText={setQuery} />
      <TextField
        placeholder="Mesajla birlikte not (isteğe bağlı)"
        value={note}
        onChangeText={(value) => setNote(value.slice(0, 200))}
        maxLength={200}
        leftIcon="chatbox-ellipses-outline"
      />

      {error ? (
        <View style={[styles.errorBox, { backgroundColor: theme.colors.dangerSoft }]}>
          <AppText variant="caption" color="danger">
            {error}
          </AppText>
        </View>
      ) : null}

      {sending ? (
        <View style={styles.dmSending}>
          <View style={styles.dmSendingAvatars}>
            {selectedList.slice(0, 5).map((person, index) => (
              <View
                key={person.id}
                style={[
                  styles.dmSendingAvatar,
                  { marginLeft: index === 0 ? 0 : -14, borderColor: theme.colors.surface },
                ]}
              >
                <Avatar
                  uri={mediaPublicUrl('avatar', person.avatar_path)}
                  name={
                    `${person.first_name ?? ''} ${person.last_name ?? ''}`.trim() ||
                    person.username
                  }
                  size={44}
                />
              </View>
            ))}
          </View>
          <ActivityIndicator color={theme.colors.primary} />
          <AppText variant="body" color="textSecondary" align="center">
            {selectedList.length > 1
              ? `${selectedList.length} kişiye gönderiliyor…`
              : 'Gönderiliyor…'}
          </AppText>
        </View>
      ) : discovery.isLoading && recentPeople.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator color={theme.colors.primary} />
        </View>
      ) : recentPeople.length === 0 && otherPeople.length === 0 ? (
        <View style={styles.centerBox}>
          <AppText variant="body" color="textSecondary" align="center">
            {debouncedQuery ? 'Kimse bulunamadı.' : 'Kişiler yükleniyor…'}
          </AppText>
        </View>
      ) : (
        <ScrollView
          style={styles.dmList}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.dmListContent}
        >
          {recentPeople.length > 0 ? (
            <>
              <AppText variant="label" color="textTertiary" style={styles.dmSection}>
                Sık gönderilenler
              </AppText>
              <View style={styles.dmGrid}>
                {recentPeople.map(renderPerson)}
              </View>
            </>
          ) : null}
          {otherPeople.length > 0 ? (
            <>
              {recentPeople.length > 0 ? (
                <AppText variant="label" color="textTertiary" style={styles.dmSection}>
                  Kişiler
                </AppText>
              ) : null}
              <View style={styles.dmGrid}>{otherPeople.map(renderPerson)}</View>
            </>
          ) : null}
        </ScrollView>
      )}

      <View style={styles.dmFooter}>
        {canStory ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hikâyende paylaş"
            disabled={sending || actionBusy !== null}
            onPress={onOpenStory}
            style={({ pressed }) => [
              styles.dmActionChip,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: sending || actionBusy !== null ? 0.5 : pressed ? 0.75 : 1,
              },
            ]}
          >
            <Ionicons name="ellipse-outline" size={17} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="textSecondary" numberOfLines={1}>
              Hikâye
            </AppText>
          </Pressable>
        ) : null}
        {canRepost ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Alıntılayarak akışta paylaş"
            disabled={sending || actionBusy !== null}
            onPress={onRepost}
            style={({ pressed }) => [
              styles.dmActionChip,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                opacity: sending || actionBusy !== null ? 0.5 : pressed ? 0.75 : 1,
              },
            ]}
          >
            {actionBusy === 'feed' ? (
              <ActivityIndicator size="small" color={theme.colors.primaryDeep} />
            ) : (
              <Ionicons
                name="newspaper-outline"
                size={17}
                color={theme.colors.primaryDeep}
              />
            )}
            <AppText variant="caption" color="textSecondary" numberOfLines={1}>
              Alıntıla
            </AppText>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Bağlantıyı kopyala"
          disabled={sending || actionBusy !== null}
          onPress={onCopy}
          style={({ pressed }) => [
            styles.dmActionChip,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              opacity: sending || actionBusy !== null ? 0.5 : pressed ? 0.75 : 1,
            },
          ]}
        >
          {actionBusy === 'copy' ? (
            <ActivityIndicator size="small" color={theme.colors.primaryDeep} />
          ) : (
            <Ionicons
              name={copied ? 'checkmark' : 'link-outline'}
              size={17}
              color={theme.colors.primaryDeep}
            />
          )}
          <AppText variant="caption" color="textSecondary" numberOfLines={1}>
            {copied ? 'Kopyalandı' : 'Bağlantı'}
          </AppText>
        </Pressable>
        <View style={styles.dmFooterSpacer} />
        {selectedList.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${selectedList.length} kişiye gönder`}
            accessibilityState={{ busy: sending }}
            disabled={sending}
            onPress={() => void send()}
            style={({ pressed }) => [
              styles.dmSendButton,
              {
                backgroundColor: theme.colors.primaryDeep,
                opacity: sending ? 0.7 : pressed ? 0.85 : 1,
                transform: [{ scale: pressed && !sending ? 0.92 : 1 }],
              },
            ]}
          >
            {sending ? (
              <ActivityIndicator size="small" color={theme.colors.onPrimary} />
            ) : (
              <Ionicons name="send" size={20} color={theme.colors.onPrimary} />
            )}
            <View
              style={[
                styles.dmSendBadge,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.primaryDeep,
                },
              ]}
            >
              <AppText
                variant="caption"
                color="primaryDeep"
                style={styles.dmSendBadgeText}
              >
                {selectedList.length}
              </AppText>
            </View>
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

// Modern arama çubuğu: odakta primary halka, metin varken temizleme düğmesi.
function DmSearchBar({
  value,
  onChangeText,
}: {
  value: string;
  onChangeText: (value: string) => void;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        styles.dmSearch,
        {
          backgroundColor: theme.colors.surface,
          borderColor: focused ? theme.colors.primary : theme.colors.border,
        },
      ]}
    >
      <Ionicons name="search" size={16} color={theme.colors.textTertiary} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder="Kişi ara"
        placeholderTextColor={theme.colors.textTertiary}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.dmSearchInput, { color: theme.colors.text }]}
      />
      {value.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Aramayı temizle"
          hitSlop={8}
          onPress={() => onChangeText('')}
        >
          <Ionicons name="close-circle" size={17} color={theme.colors.textTertiary} />
        </Pressable>
      ) : null}
    </View>
  );
}

// DM görünümünde içerik tek satırlık kompakt önizleme: listeye maksimum
// yer kalsın diye büyük kart yerine şerit kullanılır.
function DmPreviewBar({ meta }: { meta: ShareMeta }) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.dmPreview,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      {meta.imageUrl ? (
        <AppImage
          source={{ uri: meta.imageUrl }}
          style={[
            styles.dmPreviewThumb,
            { backgroundColor: theme.colors.surfaceMuted },
          ]}
          contentFit="cover"
          transition={120}
        />
      ) : (
        <View
          style={[
            styles.dmPreviewThumb,
            styles.dmPreviewFallback,
            { backgroundColor: theme.colors.surfaceMuted },
          ]}
        >
          <Ionicons
            name={meta.isVideo ? 'videocam-outline' : 'document-text-outline'}
            size={18}
            color={theme.colors.textTertiary}
          />
        </View>
      )}
      <View style={styles.dmPreviewText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {meta.authorName}
        </AppText>
        <AppText variant="caption" color="textTertiary" numberOfLines={1}>
          {meta.title ?? meta.subtitle}
        </AppText>
      </View>
      <View style={[styles.kindPill, { backgroundColor: theme.colors.primarySoft }]}>
        <AppText variant="caption" color="primaryDeep" numberOfLines={1}>
          {meta.kindLabel}
        </AppText>
      </View>
    </View>
  );
}

// -----------------------------------------------------------------------------
// Hikâyede paylaş — sürüklenebilir metinli bağlantı kartı
// -----------------------------------------------------------------------------

const StoryShareSvg = forwardRef<Svg, { meta: ShareMeta; overlay: OverlayText | null }>(
  function StoryShareSvg({ meta, overlay }, ref) {
    const titleLines = useMemo(() => wrapSvgText(meta.title, 30, 2), [meta.title]);
    return (
      <Svg ref={ref} width="100%" height="100%" viewBox={`0 0 ${STORY_W} ${STORY_H}`}>
        <Defs>
          <LinearGradient id="cardBg" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#0A0F1E" />
            <Stop offset="0.55" stopColor="#141B3D" />
            <Stop offset="1" stopColor="#312E81" />
          </LinearGradient>
        </Defs>
        <Rect width={STORY_W} height={STORY_H} fill="url(#cardBg)" />
        <Circle cx={940} cy={230} r={280} fill="#6366F1" opacity={0.16} />
        <Circle cx={140} cy={1720} r={240} fill="#22D3EE" opacity={0.1} />

        <SvgText
          x={STORY_W / 2}
          y={180}
          textAnchor="middle"
          fill="#94A3B8"
          fontSize={44}
          fontWeight="800"
          letterSpacing={16}
        >
          TRABZONE
        </SvgText>

        <Rect x={390} y={252} width={300} height={76} rx={38} fill="#6366F1" opacity={0.92} />
        <SvgText
          x={STORY_W / 2}
          y={303}
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize={36}
          fontWeight="800"
          letterSpacing={8}
        >
          {meta.kindLabel.toUpperCase()}
        </SvgText>

        <Rect
          x={80}
          y={380}
          width={920}
          height={920}
          rx={48}
          fill="#0F172A"
          stroke="rgba(255,255,255,0.14)"
          strokeWidth={4}
        />
        {meta.imageUrl ? (
          <SvgImage
            href={meta.imageUrl}
            x={80}
            y={380}
            width={920}
            height={920}
            preserveAspectRatio="xMidYMid slice"
          />
        ) : null}
        {meta.isVideo ? (
          <>
            <Circle cx={540} cy={830} r={120} fill="rgba(0,0,0,0.5)" />
            <Polygon points="505,760 505,900 655,830" fill="#FFFFFF" />
          </>
        ) : (
          <SvgText
            x={540}
            y={900}
            textAnchor="middle"
            fill="#6366F1"
            fontSize={220}
            fontWeight="800"
          >
            “
          </SvgText>
        )}

        {titleLines.map((line, index) => (
          <SvgText
            key={index}
            x={STORY_W / 2}
            y={1420 + index * 92}
            textAnchor="middle"
            fill="#F8FAFC"
            fontSize={60}
            fontWeight="800"
          >
            {line}
          </SvgText>
        ))}
        <SvgText
          x={STORY_W / 2}
          y={1600}
          textAnchor="middle"
          fill="#94A3B8"
          fontSize={42}
          fontWeight="600"
        >
          {meta.subtitle}
        </SvgText>

        <Rect x={320} y={1680} width={440} height={92} rx={46} fill="#6366F1" />
        <SvgText
          x={STORY_W / 2}
          y={1742}
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize={40}
          fontWeight="800"
        >
          Trabzone&apos;da görüntüle
        </SvgText>

        {overlay && overlay.text.trim() ? (
          <SvgText
            x={overlay.x * STORY_W}
            y={overlay.y * STORY_H - 30}
            textAnchor="middle"
            fill="#FFFFFF"
            fontSize={84}
            fontWeight="800"
            stroke="#0A0F1E"
            strokeWidth={10}
            opacity={0.96}
          >
            {overlay.text.trim().slice(0, 40)}
          </SvgText>
        ) : null}
      </Svg>
    );
  },
);

function wrapSvgText(text: string, perLine: number, maxLines: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) {
    return [];
  }
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= perLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
      }
      current = word;
      if (lines.length >= maxLines) {
        break;
      }
    }
  }
  if (lines.length < maxLines && current) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const used = lines.join(' ').length;
    const last = lines[maxLines - 1];
    if (used < clean.length && last) {
      lines[maxLines - 1] = `${last.replace(/[\s.,;:!?…]+$/, '')}…`;
    }
  }
  return lines.slice(0, maxLines);
}

// Canlı medya önizlemesi: kart çizilmez, içeriğin kendisi şeffaf cam
// panelin içinde oynatılır/görüntülenir. Üstte sahip bilgisi bulunur.
function StoryLivePreview({
  meta,
  uri,
  width,
  height,
}: {
  meta: ShareMeta;
  uri: string;
  width: number;
  height: number;
}) {
  const { theme } = useTheme();
  const isVideo = meta.mediaType === 'video';
  return (
    <View
      style={[
        styles.storyLiveFrame,
        {
          width,
          height,
          borderRadius: theme.radius.xl,
          borderColor: theme.colors.glassBorder,
        },
      ]}
    >
      {isVideo ? (
        <StoryLiveVideo uri={uri} />
      ) : (
        <AppImage
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          transition={120}
        />
      )}
      <View style={styles.storyLiveAuthor} pointerEvents="none">
        <Avatar uri={meta.avatarUrl} name={meta.authorName} size={30} />
        <View style={styles.storyLiveAuthorText}>
          <AppText variant="caption" color="onPrimary" numberOfLines={1}>
            {meta.authorName}
          </AppText>
          <AppText variant="caption" color="onPrimary" numberOfLines={1} style={{ opacity: 0.75 }}>
            @{meta.authorUsername} · {meta.kindLabel}
          </AppText>
        </View>
      </View>
    </View>
  );
}

function StoryLiveVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = true;
    instance.muted = true;
    instance.play();
  });
  return (
    <VideoView
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      nativeControls={false}
      allowsPictureInPicture={false}
      surfaceType="textureView"
    />
  );
}

function StoryShareView({
  meta,
  note,
  setNote,
  myId,
  onBack,
  onDone,
}: {
  meta: ShareMeta;
  note: string;
  setNote: (value: string) => void;
  myId: string | null;
  onBack: () => void;
  onDone: () => void;
}) {
  const { theme } = useTheme();
  const queryClient = useQueryClient();
  const { width: winW, height: winH } = useWindowDimensions();
  const svgRef = useRef<Svg | null>(null);
  const previewBox = useRef({ w: 0, h: 0 });
  const [overlay, setOverlay] = useState<OverlayText | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishProgress, setPublishProgress] = useState<string | null>(null);
  const publishAbort = useRef<AbortController | null>(null);

  // Oynatılabilir asıl medya varsa hikâye kart yerine medya kendisi paylaşılır
  // (video doğrudan stories bucket'ına kopyalanır). Metin/ses içeriğinde
  // kart görünümüne düşülür.
  const liveUri =
    meta.mediaUrl && (meta.mediaType === 'video' || meta.mediaType === 'image')
      ? meta.mediaUrl
      : null;
  const liveIsVideo = meta.mediaType === 'video';

  // Canlı medya önizlemesi içeriğin kendi oranında açılır; kart fallback'i
  // eski sabit 9:16 tuvalini kullanır.
  const liveWidth = Math.min(winW - 56, 300);
  const liveRatio =
    meta.ratio && meta.ratio > 0 ? meta.ratio : liveIsVideo ? 9 / 16 : 4 / 3;
  const liveHeight = Math.min(
    winH * 0.5,
    Math.max(200, Math.round(liveWidth / liveRatio)),
  );

  // Metin/ses içeriğinde medya olmadığından kart görünümüne düşülür.
  const cardWidth = Math.min(winW - 56, 340);
  const cardHeight = (cardWidth * STORY_H) / STORY_W;

  const trimmedNote = note.trim();
  const effectiveOverlay = useMemo<OverlayText | null>(() => {
    if (!trimmedNote || liveUri) {
      return null;
    }
    return overlay ?? { text: trimmedNote, x: 0.5, y: 0.82 };
  }, [overlay, trimmedNote, liveUri]);

  // Paylaşılabilir medya doğrudan hikâyeye referanslanır: dosya kopyalanmaz,
  // `story_create` orijinal path + bucket'ı kaydeder. Böylece paylaşım
  // anında tamamlanır ve hikâye dokunulduğunda asıl içeriğe gidilir.
  const directMedia =
    liveUri && meta.mediaPath && meta.mediaBucket && myId
      ? {
          path: meta.mediaPath,
          bucket: meta.mediaBucket,
          type: (meta.mediaType === 'video' ? 'video' : 'image') as 'video' | 'image',
        }
      : null;

  const publishCard = async (
    signal: AbortSignal,
  ): Promise<{ path: string; type: 'image' }> => {
    const svg = svgRef.current;
    if (!svg || !myId) {
      throw new Error('no_svg');
    }
    const base64 = await new Promise<string>((resolve, reject) => {
      try {
        svg.toDataURL(
          (data) => resolve(data),
          { width: STORY_W, height: STORY_H },
        );
      } catch (error) {
        reject(error instanceof Error ? error : new Error('render_failed'));
      }
    });
    if (!base64) {
      throw new Error('empty_render');
    }
    const directory = FileSystem.cacheDirectory;
    if (!directory) {
      throw new Error('no_cache_dir');
    }
    const target = `${directory}trabzone-hikaye-${Date.now()}.png`;
    await FileSystem.writeAsStringAsync(target, base64, {
      encoding: FileSystem.EncodingType.Base64,
    });

    const uploaded = await uploadMedia({
      bucket: 'stories',
      folder: myId,
      uri: target,
      mime: 'image/png',
      compressImages: false,
      signal,
      onProgress: (stage, ratio) =>
        setPublishProgress(
          stage === 'uploading' ? `%${Math.round(ratio * 100)}` : 'Kart hazırlanıyor…',
        ),
    });
    if (!uploaded.ok) {
      throw uploaded.error;
    }
    return { path: uploaded.data.path, type: 'image' };
  };

  const cancelPublish = () => {
    publishAbort.current?.abort();
  };

  const publish = async () => {
    if (!myId || publishing) {
      return;
    }
    haptics.tap();
    const controller = new AbortController();
    publishAbort.current = controller;
    setPublishing(true);
    setPublishProgress(null);
    try {
      // Doğrudan referans varsa RPC tek çağrıda biter; kart fallback'i
      // (metin/ses içeriği) PNG üretip yüklemeyi gerektirir.
      const media = directMedia ?? (await publishCard(controller.signal));
      const created = await createStory({
        mediaPath: media.path,
        mediaBucket: directMedia ? directMedia.bucket : 'stories',
        mediaType: media.type,
        caption: trimmedNote || null,
        overlay: liveUri ? null : effectiveOverlay,
        link: { kind: meta.type as 'post' | 'reel', id: meta.id },
      });
      if (!created.ok) {
        throw created.error;
      }

      void queryClient.invalidateQueries({ queryKey: feedQueryKeys.storyFeed });
      haptics.success();
      onDone();
    } catch (error) {
      // Kullanıcı Vazgeç'e bastıysa sessizce önizlemeye dönülür.
      if (!controller.signal.aborted) {
        Alert.alert(
          'Paylaşılamadı',
          errorMessage(error, 'Hikâye oluşturulamadı. Tekrar dene.'),
        );
      }
      setPublishing(false);
      setPublishProgress(null);
    } finally {
      publishAbort.current = null;
    }
  };

  return (
    <View style={styles.storyRoot}>
      <View style={styles.subHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Geri"
          onPress={onBack}
          hitSlop={8}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={20} color={theme.colors.text} />
          <AppText variant="label">Geri</AppText>
        </Pressable>
        <AppText variant="label">Hikâyende paylaş</AppText>
        <View style={{ width: 56 }} />
      </View>

      <TextField
        placeholder={
          liveUri ? 'Hikâye altyazısı (isteğe bağlı)' : 'Kart üzerine metin ekle (isteğe bağlı)'
        }
        value={note}
        onChangeText={(value) => {
          const next = value.slice(0, liveUri ? 150 : 60);
          setNote(next);
          if (!liveUri) {
            setOverlay((current) =>
              current ? { ...current, text: next } : next ? { text: next, x: 0.5, y: 0.82 } : null,
            );
          }
        }}
        maxLength={liveUri ? 150 : 60}
        leftIcon="text-outline"
      />

      {liveUri ? (
        <View style={styles.storyPreviewWrap}>
          <StoryLivePreview meta={meta} uri={liveUri} width={liveWidth} height={liveHeight} />
          <AppText variant="caption" color="textTertiary" align="center">
            Paylaşılacak içerik olduğu gibi görünür
          </AppText>
        </View>
      ) : (
        <View style={styles.storyPreviewWrap}>
          <View
            style={[
              styles.storyCard,
              {
                width: cardWidth,
                height: cardHeight,
                borderRadius: theme.radius.xl,
                overflow: 'hidden',
                backgroundColor: '#0A0F1E',
              },
            ]}
            onLayout={(event) => {
              previewBox.current = {
                w: event.nativeEvent.layout.width,
                h: event.nativeEvent.layout.height,
              };
            }}
          >
            <StoryShareSvg ref={svgRef} meta={meta} overlay={effectiveOverlay} />
            {effectiveOverlay ? (
              <DraggableOverlayText
                overlay={effectiveOverlay}
                boxRef={previewBox}
                onMove={(next) =>
                  setOverlay((current) => ({ ...(current ?? effectiveOverlay), ...next }))
                }
                onTap={() => undefined}
              />
            ) : null}
          </View>
          <AppText variant="caption" color="textTertiary" align="center">
            Metni sürükleyerek konumlandır
          </AppText>
        </View>
      )}

      {publishProgress ? (
        <AppText variant="caption" color="textTertiary" align="center">
          {publishProgress}
        </AppText>
      ) : null}
      <View style={styles.storyActions}>
        {publishing ? (
          <Button
            label="Vazgeç"
            variant="ghost"
            onPress={cancelPublish}
            style={styles.storyCancelBtn}
          />
        ) : null}
        <View style={styles.storyPublishWrap}>
          <Button
            label={publishing ? 'Paylaşılıyor…' : 'Hikâyeye ekle'}
            onPress={() => void publish()}
            loading={publishing}
            disabled={!myId}
          />
        </View>
      </View>
    </View>
  );
}

// -----------------------------------------------------------------------------
// Stiller
// -----------------------------------------------------------------------------

const styles = StyleSheet.create({
  kindPill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  subHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: { flexDirection: 'row', alignItems: 'center', gap: 2, minWidth: 56 },
  dmRoot: { gap: 10 },
  dmPreview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 8,
  },
  dmPreviewThumb: { width: 44, height: 44, borderRadius: 10 },
  dmPreviewFallback: { alignItems: 'center', justifyContent: 'center' },
  dmPreviewText: { flex: 1, gap: 1 },
  dmList: { flex: 1 },
  dmListContent: { gap: 8, paddingBottom: 4 },
  dmSection: { marginTop: 4, marginBottom: -2 },
  dmGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  personCell: {
    alignItems: 'center',
    gap: 5,
  },
  personAvatarRing: {
    borderRadius: 999,
    borderWidth: 2,
    padding: 2,
  },
  personCheck: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  personName: { maxWidth: '100%' },
  dmSearch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    height: 42,
  },
  dmSearchInput: { flex: 1, fontSize: 14, paddingVertical: 0 },
  dmSending: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  dmSendingAvatars: { flexDirection: 'row', alignItems: 'center' },
  dmSendingAvatar: {
    borderRadius: 999,
    borderWidth: 2,
  },
  dmFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
  },
  dmFooterSpacer: { flex: 1 },
  dmActionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  dmSendButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dmSendBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  dmSendBadgeText: { fontWeight: '800', fontSize: 11, lineHeight: 13 },
  errorBox: { borderRadius: 12, padding: 10 },
  centerBox: { flex: 1, paddingVertical: 24, alignItems: 'center', justifyContent: 'center' },
  storyRoot: { gap: 10 },
  storyPreviewWrap: { alignItems: 'center', gap: 8, paddingVertical: 6 },
  storyLiveFrame: {
    alignSelf: 'center',
    overflow: 'hidden',
    backgroundColor: '#000000',
    borderWidth: StyleSheet.hairlineWidth,
  },
  storyLiveAuthor: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  storyLiveAuthorText: { flex: 1, gap: 0 },
  storyActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  storyCancelBtn: { paddingHorizontal: 8 },
  storyPublishWrap: { flex: 1 },
  storyCard: {
    alignSelf: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
});
