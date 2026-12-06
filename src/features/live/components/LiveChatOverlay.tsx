import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, IconButton } from '@/components/ui';
import { openUrl } from '@/features/in-app-browser/open-url';
import { useLiveComments } from '@/features/live/hooks/use-live';
import type { LiveStreamComment } from '@/features/live/services/live-stream-service';
import {
  fetchProfileById,
  fetchProfileView,
  type DirectoryProfile,
  type ProfileView,
} from '@/features/profile/services/social-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useKeyboard } from '@/providers/keyboard';
import { useAuthStore } from '@/stores/auth-store';
import { useTheme } from '@/theme/ThemeProvider';
import { unwrap } from '@/utils/result';
import { haptics } from '@/utils/haptics';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

const MAX_VISIBLE = 30;

const URL_PATTERN = /(https?:\/\/[^\s]+|www\.[^\s]+)/gi;
// Cümlenin sonundaki noktalama URL'nin parçası sanılmasın.
const TRAILING_PUNCT = /[.,;:!?)\]}'"”’]+$/;

type CommentPart = { text: string; href: string | null };

/** Yorum gövdesini URL parçalara böler; tıklanabilir linkler için. */
function splitCommentLinks(body: string): CommentPart[] {
  const parts: CommentPart[] = [];
  let lastIndex = 0;
  for (const match of body.matchAll(URL_PATTERN)) {
    const raw = match[0];
    const start = match.index ?? 0;
    const clean = raw.replace(TRAILING_PUNCT, '');
    const trailing = raw.slice(clean.length);
    if (start > lastIndex) {
      parts.push({ text: body.slice(lastIndex, start), href: null });
    }
    const href = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    parts.push({ text: clean, href });
    if (trailing) {
      parts.push({ text: trailing, href: null });
    }
    lastIndex = start + raw.length;
  }
  if (lastIndex < body.length) {
    parts.push({ text: body.slice(lastIndex), href: null });
  }
  return parts.length > 0 ? parts : [{ text: body, href: null }];
}

// openUrl: uygulamanın tek link açma yolu — http(s) linkleri uygulama
// içi tarayıcı kartında açılır, dış tarayıcıya geçilmez. Canlı yayın
// ekranında Linking.openURL activity'yi pause ettirip dönünce LiveKit
// video/ses katmanını donduruyordu.
function openCommentLink(href: string) {
  void openUrl(href);
}

function authorName(comment: LiveStreamComment): string {
  const full = `${comment.author_first_name ?? ''} ${comment.author_last_name ?? ''}`.trim();
  return full || comment.author_username || 'Kullanıcı';
}

function commentTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

type ProfileCardTarget = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

// memo: yayın ekranında media state her değiştiğinde overlay yeniden
// render edilse bile yorum satırları (avatar + link ayrıştırma) atlanır.
const ChatRow = memo(function ChatRow({
  comment,
  onOpenProfile,
}: {
  comment: LiveStreamComment;
  onOpenProfile: (target: ProfileCardTarget) => void;
}) {
  const name = authorName(comment);
  const avatar = mediaPublicUrl('avatar', comment.author_avatar_path);
  const mine = useAuthStore((state) => state.session?.user?.id === comment.author_id);
  const parts = useMemo(() => splitCommentLinks(comment.body), [comment.body]);
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profil kartını aç`}
        onPress={() => {
          haptics.tap();
          onOpenProfile({
            id: comment.author_id,
            name,
            username: comment.author_username || null,
            avatarUrl: avatar,
          });
        }}
        hitSlop={6}
      >
        <Avatar uri={avatar} name={name} size={26} recycleKey={comment.author_id} />
      </Pressable>
      <View style={styles.bubble}>
        <View style={styles.bubbleHead}>
          <AppText variant="caption" color="#9EC5FF" numberOfLines={1}>
            {mine ? 'Sen' : name}
          </AppText>
          <AppText variant="caption" color="rgba(255,255,255,0.45)">
            {commentTime(comment.created_at)}
          </AppText>
        </View>
        <AppText variant="label" color="#FFFFFF" numberOfLines={3}>
          {parts.map((part, index) =>
            part.href ? (
              <Text
                key={index}
                style={styles.commentLink}
                suppressHighlighting
                onPress={() => {
                  haptics.tap();
                  openCommentLink(part.href as string);
                }}
              >
                {part.text}
              </Text>
            ) : (
              part.text
            ),
          )}
        </AppText>
      </View>
    </View>
  );
});

/**
 * Yorum satırındaki avatarın açtığı alt profil kartı. Yayını kapatmadan
 * (navigasyon yok) yazarın özetini gösterir; içerik `profiles`'tan
 * zenginleştirilir.
 */
function CommentProfileSheet({
  target,
  onClose,
}: {
  target: ProfileCardTarget | null;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [loaded, setLoaded] = useState<{
    key: string;
    view: ProfileView | null;
    profile: DirectoryProfile | null;
  } | null>(null);

  const targetKey = target ? `${target.id}:${target.username ?? ''}` : null;

  // Kart açıkken Android geri tuşu/gesturesi önce kartı kapatmalı;
  // aksi halde navigation canlı ekranı pop eder (host'ta yayın biter).
  useEffect(() => {
    if (!target) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [target, onClose]);

  useEffect(() => {
    if (!target) {
      return;
    }
    let cancelled = false;
    // Zengin profil görünümü (bio, istatistikler, ilişki) username ile
    // çekilir; username yoksa temel dizin kaydına düşülür.
    const request = target.username
      ? unwrap(fetchProfileView(target.username)).then((view) => ({
          view,
          profile: null as DirectoryProfile | null,
        }))
      : unwrap(fetchProfileById(target.id)).then((profile) => ({
          view: null as ProfileView | null,
          profile,
        }));
    void request
      .then((result) => {
        if (!cancelled) {
          setLoaded({
            key: `${target.id}:${target.username ?? ''}`,
            view: result.view,
            profile: result.profile,
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id, target?.username]);

  if (!target) {
    return null;
  }

  // Yalnızca bu hedef için yüklenen veri gösterilir; önceki kartın
  // verisi yeni hedefe sızmaz.
  const current = loaded && loaded.key === targetKey ? loaded : null;
  const view = current?.view ?? null;
  const profile = current?.profile ?? null;

  const name = view
    ? `${view.first_name ?? ''} ${view.last_name ?? ''}`.trim() || view.username
    : profile
      ? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || profile.username
      : target.name;
  const username = view?.username ?? profile?.username ?? target.username;
  const avatarPath = view?.avatar_path ?? profile?.avatar_path ?? null;
  const avatar = mediaPublicUrl('avatar', avatarPath) ?? target.avatarUrl;
  const bio = view?.bio ?? profile?.bio ?? null;
  const verified = view?.is_verified ?? profile?.is_verified ?? false;
  const followers = view?.followers_count ?? profile?.followers_count ?? 0;
  const following = view?.following_count ?? null;
  const posts = view?.posts_count ?? null;
  const city = view?.city ?? profile?.city ?? null;
  const district = view?.district ?? null;
  const isFriend = view?.is_friend ?? false;
  const iFollow = view?.i_follow ?? false;
  const followsMe = view?.follows_me ?? false;

  const relationLabel = isFriend
    ? 'Bağlantısınız'
    : iFollow
      ? 'Bağlantı kurdun'
      : followsMe
        ? 'Seni bağlantılarına ekledi'
        : null;

  // RN Modal KULLANILMAZ: Android'de ayrı pencere açar ve altındaki
  // LiveKit native VideoView yüzeyiyle çakışıp ekranı dondurur.
  // Bunun yerine aynı view hiyerarşisinde absolute overlay çizilir.
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Pressable style={styles.sheetBackdrop} onPress={onClose} />
      <View
        style={[
          styles.profileCard,
          {
            backgroundColor: theme.colors.surface,
            paddingBottom: insets.bottom + 16,
          },
        ]}
      >
          <View style={styles.profileHead}>
            <Avatar uri={avatar} name={name} size={72} />
            <View style={styles.profileText}>
              <View style={styles.profileNameRow}>
                <AppText variant="h3" numberOfLines={1}>
                  {name}
                </AppText>
                {verified ? (
                  <VerifiedBadge name="checkmark-circle" size={16} color={theme.colors.primary} />
                ) : null}
              </View>
              {username ? (
                <AppText variant="caption" color="textTertiary">
                  @{username}
                </AppText>
              ) : null}
              {relationLabel ? (
                <View style={styles.relationChip}>
                  <AppText variant="caption" color="primary">
                    {relationLabel}
                  </AppText>
                </View>
              ) : null}
            </View>
            <IconButton name="close" accessibilityLabel="Kapat" onPress={onClose} />
          </View>

          {bio ? (
            <AppText variant="body" color="textSecondary">
              {bio}
            </AppText>
          ) : null}

          {/* İstatistikler: bağlantı / bağlantı kurulan / gönderi */}
          <View style={styles.statsRow}>
            <View style={styles.statItem}>
              <AppText variant="bodyStrong">{followers}</AppText>
              <AppText variant="caption" color="textTertiary">
                Bağlantı
              </AppText>
            </View>
            {following !== null ? (
              <View style={styles.statItem}>
                <AppText variant="bodyStrong">{following}</AppText>
                <AppText variant="caption" color="textTertiary">
                  Kurulan
                </AppText>
              </View>
            ) : null}
            {posts !== null ? (
              <View style={styles.statItem}>
                <AppText variant="bodyStrong">{posts}</AppText>
                <AppText variant="caption" color="textTertiary">
                  Gönderi
                </AppText>
              </View>
            ) : null}
          </View>

          <View style={styles.profileMeta}>
            {city || district ? (
              <View style={styles.metaChip}>
                <Ionicons name="location-outline" size={13} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="textSecondary">
                  {[city, district].filter(Boolean).join(', ')}
                </AppText>
              </View>
            ) : null}
            {view?.website ? (
              <View style={styles.metaChip}>
                <Ionicons name="link-outline" size={13} color={theme.colors.textTertiary} />
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {view.website}
                </AppText>
              </View>
            ) : null}
          </View>
      </View>
    </View>
  );
}

/**
 * Canlı yayın yorum katmanı: kaydırılabilir şeffaf yorum balonları +
 * altta şeffaf giriş satırı. `bottom` pikseli kontrol çubuğunun üstüne
 * denk getirmek için kullanılır. `actions` giriş satırının sağına eklenen
 * yayına özel düğmelerdir (mikrofon, kamera vb.).
 * Boş alana dokunmak klavyeyi kapatır; klavye açıkken katman klavyenin
 * üstüne taşınır.
 */
// memo: parent (yayın/izleyici ekranı) media state her değiştiğinde
// yeniden render edilse bile prop'lar aynıysa tüm katman atlanır;
// `actions` parent'ta useMemo ile sabitlenmeli.
export const LiveChatOverlay = memo(function LiveChatOverlay({
  streamId,
  bottom = 0,
  canComment = true,
  visible = true,
  actions,
}: {
  streamId: string;
  /** Giriş çubuğunun oturacağı alt boşluk (güvenli alan yüksekliği vb.). */
  bottom?: number;
  canComment?: boolean;
  /** Yayıncının "yorumları gizle" anahtarı. */
  visible?: boolean;
  /** Giriş satırına eklenen özel düğmeler (yayıncı medya kontrolleri). */
  actions?: ReactNode;
}) {
  const { comments, send } = useLiveComments(streamId);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profileTarget, setProfileTarget] = useState<ProfileCardTarget | null>(null);
  // Boş alana dokununca yorum katmanı geçici olarak gizlenir; ikinci
  // dokunuş geri getirir. Klavye açıkken dokunuş yalnızca klavyeyi kapatır.
  const [uiHidden, setUiHidden] = useState(false);

  const { height: keyboardHeight } = useKeyboard();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const androidBarInset = Platform.OS === 'android' ? insets.bottom : 0;
  const keyboardShift = useAnimatedStyle(() => {
    const kb = keyboardHeight.value + androidBarInset;
    return { transform: [{ translateY: Math.min(0, bottom - kb) }] };
  }, [bottom, androidBarInset]);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const visibleComments = useMemo(() => comments.slice(-MAX_VISIBLE), [comments]);
  // Yorum listesi ekranın en fazla yarısına kadar yükselir; fazlası
  // kendi içinde kaydırılır.
  const listMaxHeight = Math.round(windowHeight * 0.5);

  const submit = useCallback(async () => {
    const body = draft.trim();
    if (!body || sending) {
      return;
    }
    haptics.tap();
    setSending(true);
    setError(null);
    const result = await send(body);
    setSending(false);
    if (result?.ok) {
      setDraft('');
    } else {
      setError(result?.error.message ?? 'Yorum gönderilemedi.');
    }
  }, [draft, send, sending]);

  const onBackdropPress = useCallback(() => {
    if (keyboardHeight.value > 0) {
      Keyboard.dismiss();
      return;
    }
    setUiHidden((value) => !value);
  }, [keyboardHeight]);

  const commentsVisible = visible && !uiHidden;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {/* Boş alana dokunma: klavye açıkken kapatır, değilse yorum
          katmanını gizler/gösterir. Medya kontrolleri bu katmanın
          üstünde render edildiği için etkilenmez. */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onBackdropPress}
        accessibilityLabel="Yorumları gizle"
      />
      <Animated.View style={[StyleSheet.absoluteFill, keyboardShift]} pointerEvents="box-none">
        {commentsVisible ? (
          <>
            {/* Kaydırılabilir yorum listesi: parmakla yukarı kaydırılıp
                eski yorumlar okunur; en yeni yorum alta yapışır. */}
            <View
              style={[
                styles.list,
                { bottom: bottom + (canComment ? 64 : 12) },
                { maxHeight: listMaxHeight },
              ]}
              pointerEvents="box-none"
            >
              <ScrollView
                ref={scrollRef}
                style={styles.listScroll}
                contentContainerStyle={styles.listContent}
                showsVerticalScrollIndicator={false}
                onContentSizeChange={() =>
                  scrollRef.current?.scrollToEnd({ animated: false })
                }
              >
                {visibleComments.map((comment) => (
                  <ChatRow
                    key={comment.id}
                    comment={comment}
                    onOpenProfile={setProfileTarget}
                  />
                ))}
              </ScrollView>
            </View>

            {canComment ? (
              <View style={[styles.inputBar, { bottom }]}>
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  placeholder="Yorum yaz…"
                  placeholderTextColor="rgba(255,255,255,0.55)"
                  maxLength={200}
                  style={[styles.input, { color: '#FFFFFF' }]}
                  onSubmitEditing={() => void submit()}
                  returnKeyType="send"
                  blurOnSubmit={false}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Yorumu gönder"
                  onPress={() => void submit()}
                  disabled={sending || !draft.trim()}
                  style={({ pressed }) => [
                    styles.sendButton,
                    { opacity: pressed || sending || !draft.trim() ? 0.5 : 1 },
                  ]}
                >
                  <Ionicons name="send" size={17} color="#FFFFFF" />
                </Pressable>
              </View>
            ) : null}

            {error ? (
              <View style={[styles.error, { bottom: bottom + 68 }]} pointerEvents="none">
                <AppText variant="caption" color="#FFB4B6" align="center">
                  {error}
                </AppText>
              </View>
            ) : null}
          </>
        ) : null}
      </Animated.View>

      {/* Yayına özel medya kontrolleri (mikrofon, kamera, çevir):
          ekranın sağ ortasında dikey dizilir; yorumlar gizliyken de
          görünür kalır. */}
      {actions ? (
        <View style={styles.sideControls} pointerEvents="box-none">
          {actions}
        </View>
      ) : null}

      <CommentProfileSheet target={profileTarget} onClose={() => setProfileTarget(null)} />
    </View>
  );
});

const styles = StyleSheet.create({
  list: {
    position: 'absolute',
    left: 12,
    right: 12,
  },
  listScroll: { flexGrow: 0 },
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
  commentLink: { color: '#8AB4FF' },
  inputBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  input: {
    flex: 1,
    minWidth: 0,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 15,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#4169F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Medya kontrolleri: ekranın sağ kenarında, dikey ortada aşağı dizilir.
  sideControls: {
    position: 'absolute',
    right: 10,
    top: '40%',
    gap: 10,
    alignItems: 'center',
  },
  error: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  sheetBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  profileCard: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 18,
    gap: 12,
  },
  profileHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  profileText: { flex: 1, gap: 2 },
  profileNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  profileMeta: { flexDirection: 'row', gap: 14, flexWrap: 'wrap' },
  metaChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statsRow: {
    flexDirection: 'row',
    gap: 22,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(128,128,128,0.25)',
  },
  statItem: { gap: 1 },
  relationChip: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    backgroundColor: 'rgba(65,105,245,0.15)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    marginTop: 2,
  },
});
