import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';

import {
  ActionSheet,
  AppImage,
  AppText,
  Avatar,
  GlassSheet,
  IconButton,
  Screen,
  VerifiedBadge,
} from '@/components/ui';
import { CapsVideo } from '@/features/caps/components/CapsVideo';
import { saveCapsImage, shareCapsImage } from '@/features/caps/services/caps-export';
import {
  useCapsCollectionIds,
  useCapsCollectionMutations,
  useCapsCollections,
  useCapsCommentMutations,
  useCapsComments,
  useCapsPost,
  useCapsPostMutations,
  useCapsShare,
  useRecordCapsView,
  useToggleCapsLike,
  useToggleCapsSave,
} from '@/features/caps/hooks/use-caps';
import type { CapsComment, CapsPost } from '@/features/caps/types';
import { publicMediaUrl } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { didShare, shareContent } from '@/features/share/share-action';
import { capsShareLink } from '@/features/share/links';
import { openInAppShare } from '@/features/share/in-app/share-store';
import { useTheme } from '@/theme/ThemeProvider';
import { formatRelativeTr } from '@/utils/date';
import { toMessage } from '@/utils/error-message';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const count = (value: number) =>
  value > 999 ? `${(value / 1000).toFixed(1)}B` : String(value);

/** Caps detayı: büyük görsel + üretici + etkileşimler + yorumlar. */
export default function CapsDetailScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const postId = typeof id === 'string' ? id : '';

  const post = useCapsPost(postId);
  const comments = useCapsComments(postId);
  const commentMutations = useCapsCommentMutations(postId);
  const recordView = useRecordCapsView();
  const toggleLike = useToggleCapsLike();
  const toggleSave = useToggleCapsSave();
  const recordShare = useCapsShare();
  const postMutations = useCapsPostMutations();
  const { openReport } = useReportSheet();

  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<CapsComment | null>(null);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const viewedRef = useRef<string | null>(null);

  // Görüntülenme sayacı — detay açılışında bir kez.
  useEffect(() => {
    if (postId && viewedRef.current !== postId) {
      viewedRef.current = postId;
      recordView.mutate(postId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);

  const data = post.data ?? null;
  const imageUri = data ? publicMediaUrl('caps', data.image_path) : null;
  const videoUri =
    data?.media_type === 'video' && data.video_path
      ? publicMediaUrl('caps', data.video_path)
      : null;
  const aspect =
    data?.width && data?.height
      ? Math.min(1.6, Math.max(0.6, data.width / data.height))
      : 1;
  const imageWidth = Math.min(width - 32, 560);
  const commentItems = useMemo(
    () => comments.data?.pages.flatMap((page) => page.items) ?? [],
    [comments.data],
  );

  const authorName = data
    ? `${data.author_first_name ?? ''} ${data.author_last_name ?? ''}`.trim() ||
      `@${data.author_username}`
    : '';

  const openProfile = () => {
    if (data) {
      router.push(`/profile/${data.author_username}` as never);
    }
  };

  const sendComment = (body: string) => {
    const text = body.trim();
    if (!text || sending) {
      return;
    }
    setSending(true);
    commentMutations.add.mutate(
      { body: text, parentId: replyTo?.id ?? null },
      {
        onSettled: () => setSending(false),
        onSuccess: () => {
          setReplyTo(null);
          haptics.success();
        },
        onError: (error) => Alert.alert('Yorum gönderilemedi', toMessage(error)),
      },
    );
  };

  const onMenuSelect = (key: string) => {
    setMenuOpen(false);
    if (!data) {
      return;
    }
    if (key === 'edit') {
      setDraft(data.caption);
      setEditOpen(true);
    } else if (key === 'collection') {
      setCollectionsOpen(true);
    } else if (key === 'report') {
      openReport({
        targetType: 'caps',
        targetId: data.id,
        targetUserId: data.author_id,
      });
    } else if (key === 'delete') {
      Alert.alert('Caps’i sil', 'Bu caps kalıcı olarak silinsin mi?', [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () =>
            postMutations.remove.mutate(data.id, {
              onSuccess: () => router.back(),
              onError: (error) => Alert.alert('Silinemedi', toMessage(error)),
            }),
        },
      ]);
    }
  };

  const onShareSelect = async (key: string) => {
    setShareOpen(false);
    if (!data) {
      return;
    }
    if (key === 'inapp') {
      openInAppShare({ kind: 'caps', caps: data });
      return;
    }
    if (key === 'copy') {
      await Clipboard.setStringAsync(capsShareLink(data.id));
      haptics.success();
      return;
    }
    if (key === 'system') {
      const outcome = await shareContent({
        title: 'Trabzone Caps',
        message: data.caption || `${authorName} bir caps paylaştı`,
        url: capsShareLink(data.id),
      });
      if (didShare(outcome)) {
        recordShare.mutate(data.id);
      }
      return;
    }
    if (key === 'image' && imageUri) {
      const outcome = await shareCapsImage(imageUri);
      if (outcome === 'shared') {
        recordShare.mutate(data.id);
      } else if (outcome === 'failed') {
        Alert.alert('Paylaşılamadı', 'Görsel hazırlanamadı. Tekrar dene.');
      }
      return;
    }
    if (key === 'save' && imageUri) {
      const outcome = await saveCapsImage(imageUri);
      if (outcome === 'saved' || outcome === 'downloaded') {
        haptics.success();
      } else if (outcome === 'failed') {
        Alert.alert('Kaydedilemedi', 'Galeriye erişim izni gerekli olabilir.');
      }
    }
  };

  const repost = () => {
    if (!data) {
      return;
    }
    haptics.tap();
    postMutations.repost.mutate(data.id, {
      onSuccess: (created) => {
        haptics.success();
        Alert.alert('Paylaşıldı', 'Caps kendi akışında yeniden paylaşıldı.', [
          { text: 'Tamam' },
          { text: 'Görüntüle', onPress: () => router.push(`/caps/${created.id}` as never) },
        ]);
      },
      onError: (error) => Alert.alert('Paylaşılamadı', toMessage(error)),
    });
  };

  // ---------------------------------------------------------------------------
  // Durum gövdeleri
  // ---------------------------------------------------------------------------

  let body: React.ReactNode;
  if (post.isLoading) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  } else if (!data || data.status !== 'active') {
    body = (
      <View style={styles.center}>
        <Ionicons name="image-outline" size={30} color={theme.colors.textSecondary} />
        <AppText variant="body" color="textSecondary" align="center">
          {data?.status === 'removed'
            ? 'Bu caps moderasyon tarafından kaldırıldı.'
            : 'Bu caps artık mevcut değil.'}
        </AppText>
      </View>
    );
  } else {
    body = (
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        {/* Repost şeridi */}
        {data.repost_of ? (
          <View
            style={[
              styles.repostBar,
              { backgroundColor: theme.colors.surfaceMuted, borderColor: theme.colors.border },
            ]}
          >
            <Ionicons name="repeat" size={14} color={theme.colors.primaryDeep} />
            <AppText variant="caption" color="textSecondary" style={{ flex: 1 }}>
              {data.is_mine ? 'Sen' : authorName} yeniden paylaştı
              {data.original_author_username
                ? ` · orijinal: @${data.original_author_username}`
                : ''}
            </AppText>
          </View>
        ) : null}

        {/* Görsel */}
        <View
          style={[
            styles.imageCard,
            {
              width: imageWidth,
              aspectRatio: aspect,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surfaceMuted,
            },
          ]}
        >
          {videoUri ? (
            <CapsVideo
              uri={videoUri}
              posterUri={imageUri}
              active
              interactive
              style={StyleSheet.absoluteFill}
            />
          ) : imageUri ? (
            <AppImage
              source={{ uri: imageUri }}
              style={StyleSheet.absoluteFill}
              contentFit="contain"
              recycleKey={data.id}
            />
          ) : null}
        </View>

        {/* Etkileşim çubuğu */}
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={data.liked ? 'Beğeniyi geri al' : 'Beğen'}
            onPress={() => {
              haptics.tap();
              toggleLike.mutate(data.id);
            }}
            style={styles.action}
          >
            <Ionicons
              name={data.liked ? 'heart' : 'heart-outline'}
              size={24}
              color={data.liked ? theme.colors.danger : theme.colors.text}
            />
            <AppText variant="caption" color="textSecondary">
              {count(data.like_count)}
            </AppText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yorumlar"
            onPress={() => inputRef.current?.focus()}
            style={styles.action}
          >
            <Ionicons name="chatbubble-outline" size={22} color={theme.colors.text} />
            <AppText variant="caption" color="textSecondary">
              {count(data.comment_count)}
            </AppText>
          </Pressable>
          {!data.is_mine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Yeniden paylaş"
              onPress={repost}
              style={styles.action}
            >
              {postMutations.repost.isPending ? (
                <ActivityIndicator size="small" color={theme.colors.primary} />
              ) : (
                <Ionicons name="repeat" size={24} color={theme.colors.text} />
              )}
              {data.repost_count > 0 ? (
                <AppText variant="caption" color="textSecondary">
                  {count(data.repost_count)}
                </AppText>
              ) : null}
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={data.saved ? 'Kaydı geri al' : 'Kaydet'}
            onPress={() => {
              haptics.tap();
              toggleSave.mutate(data.id);
            }}
            style={styles.action}
          >
            <Ionicons
              name={data.saved ? 'bookmark' : 'bookmark-outline'}
              size={22}
              color={data.saved ? theme.colors.primary : theme.colors.text}
            />
            {data.save_count > 0 ? (
              <AppText variant="caption" color="textSecondary">
                {count(data.save_count)}
              </AppText>
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Paylaş"
            onPress={() => {
              haptics.tap();
              setShareOpen(true);
            }}
            style={styles.action}
          >
            <Ionicons name="paper-plane-outline" size={22} color={theme.colors.text} />
          </Pressable>
          <View style={styles.views}>
            <Ionicons name="eye-outline" size={15} color={theme.colors.textTertiary} />
            <AppText variant="caption" color="textTertiary">
              {count(data.view_count)}
            </AppText>
          </View>
        </View>

        {/* Üretici + açıklama */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${authorName} profiline git`}
          onPress={openProfile}
          style={styles.authorRow}
        >
          <Avatar
            uri={mediaPublicUrl('avatar', data.author_avatar_path)}
            name={authorName}
            size={40}
          />
          <View style={styles.authorText}>
            <View style={styles.authorNameRow}>
              <AppText variant="label" numberOfLines={1}>
                {authorName}
              </AppText>
              {data.author_is_verified ? <VerifiedBadge size={13} /> : null}
            </View>
            <AppText variant="caption" color="textTertiary">
              @{data.author_username} · {formatRelativeTr(data.created_at)}
              {data.template_title ? ` · ${data.template_title}` : ''}
            </AppText>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.colors.textTertiary} />
        </Pressable>
        {data.caption ? (
          <AppText variant="body" style={styles.caption}>
            {data.caption}
          </AppText>
        ) : null}

        {/* Yorumlar */}
        <View style={styles.commentsHead}>
          <AppText variant="label">Yorumlar</AppText>
          <AppText variant="caption" color="textTertiary">
            {count(data.comment_count)}
          </AppText>
        </View>
        {commentItems.length === 0 && !comments.isLoading ? (
          <AppText
            variant="caption"
            color="textTertiary"
            style={styles.noComments}
          >
            İlk yorumu sen yaz.
          </AppText>
        ) : (
          commentItems.map((item) => (
            <CommentRow
              key={item.id}
              comment={item}
              onReply={(target) => {
                setReplyTo(target);
                inputRef.current?.focus();
              }}
              onDelete={(target) =>
                Alert.alert('Yorumu sil', 'Bu yorum silinsin mi?', [
                  { text: 'Vazgeç', style: 'cancel' },
                  {
                    text: 'Sil',
                    style: 'destructive',
                    onPress: () => commentMutations.remove.mutate(target.id),
                  },
                ])
              }
              onProfile={(username) => router.push(`/profile/${username}` as never)}
            />
          ))
        )}
        {comments.hasNextPage ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void comments.fetchNextPage()}
            style={styles.moreComments}
          >
            {comments.isFetchingNextPage ? (
              <ActivityIndicator size="small" color={theme.colors.primary} />
            ) : (
              <AppText variant="caption" color="primaryDeep">
                Daha fazla yorum
              </AppText>
            )}
          </Pressable>
        ) : null}
      </ScrollView>
    );
  }

  const composer = data && data.status === 'active' ? (
    <View
      style={[
        styles.composer,
        { borderTopColor: theme.colors.border, backgroundColor: theme.colors.surface },
      ]}
    >
      {replyTo ? (
        <View style={styles.replyBar}>
          <AppText variant="caption" color="textSecondary" style={{ flex: 1 }} numberOfLines={1}>
            @{replyTo.author_username} kullanıcısına yanıt
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yanıtı iptal et"
            onPress={() => setReplyTo(null)}
            hitSlop={8}
          >
            <Ionicons name="close" size={16} color={theme.colors.textSecondary} />
          </Pressable>
        </View>
      ) : null}
      <CommentComposer
        inputRef={inputRef}
        sending={sending}
        replying={Boolean(replyTo)}
        onSend={sendComment}
      />
    </View>
  ) : null;

  return (
    <Screen edges={['top', 'left', 'right']} scroll={false} footer={composer}>
      <View style={styles.header}>
        <IconButton
          name="chevron-back"
          accessibilityLabel="Geri"
          variant="surface"
          size={20}
          onPress={() => router.back()}
        />
        <AppText variant="h3">Caps</AppText>
        <IconButton
          name="ellipsis-horizontal"
          accessibilityLabel="Seçenekler"
          variant="surface"
          size={20}
          onPress={() => setMenuOpen(true)}
        />
      </View>
      {body}

      {/* Üst menü */}
      <ActionSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        title="Caps"
        items={[
          { key: 'collection', label: 'Koleksiyona ekle', icon: 'albums-outline' },
          ...(data?.is_mine
            ? [
                { key: 'edit', label: 'Açıklamayı düzenle', icon: 'create-outline' as const },
                {
                  key: 'delete',
                  label: 'Caps’i sil',
                  icon: 'trash-outline' as const,
                  destructive: true,
                },
              ]
            : [
                {
                  key: 'report',
                  label: 'Bildir',
                  icon: 'flag-outline' as const,
                  destructive: true,
                },
              ]),
        ]}
        onSelect={(key) => void onMenuSelect(key)}
      />

      {/* Paylaşım menüsü */}
      <ActionSheet
        visible={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Caps’i paylaş"
        items={[
          { key: 'inapp', label: 'Trabzone’da paylaş', icon: 'people-outline' },
          { key: 'copy', label: 'Bağlantıyı kopyala', icon: 'link-outline' },
          { key: 'system', label: 'Diğer uygulamalar…', icon: 'share-social-outline' },
          { key: 'image', label: 'Görsel olarak paylaş', icon: 'image-outline' },
          { key: 'save', label: 'Görseli kaydet', icon: 'download-outline' },
        ]}
        onSelect={(key) => void onShareSelect(key)}
      />

      {/* Koleksiyon seçici */}
      <CollectionPicker
        visible={collectionsOpen}
        postId={postId}
        onClose={() => setCollectionsOpen(false)}
      />

      {/* Açıklama düzenleme */}
      <CaptionEditor
        visible={editOpen}
        post={data}
        draft={draft}
        setDraft={setDraft}
        saving={postMutations.update.isPending}
        onClose={() => setEditOpen(false)}
        onSave={() => {
          if (!data) {
            return;
          }
          postMutations.update.mutate(
            { id: data.id, caption: draft.trim() },
            {
              onSuccess: () => {
                haptics.success();
                setEditOpen(false);
              },
              onError: (error) => Alert.alert('Kaydedilemedi', toMessage(error)),
            },
          );
        }}
      />
    </Screen>
  );
}

// -----------------------------------------------------------------------------
// Alt bileşenler
// -----------------------------------------------------------------------------

function CommentComposer({
  inputRef,
  sending,
  replying,
  onSend,
}: {
  inputRef: React.RefObject<ComponentRef<typeof TextInput> | null>;
  sending: boolean;
  replying: boolean;
  onSend: (body: string) => void;
}) {
  const { theme } = useTheme();
  const [text, setText] = useState('');
  return (
    <View style={styles.composerRow}>
      <TextInput
        ref={inputRef}
        value={text}
        onChangeText={setText}
        placeholder={replying ? 'Yanıtını yaz…' : 'Yorum yaz…'}
        placeholderTextColor={theme.colors.textTertiary}
        style={[
          styles.input,
          {
            color: theme.colors.text,
            backgroundColor: theme.colors.surfaceMuted,
            borderColor: theme.colors.border,
          },
        ]}
        maxLength={500}
        multiline
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Yorumu gönder"
        disabled={!text.trim() || sending}
        onPress={() => {
          onSend(text);
          setText('');
        }}
        style={({ pressed }) => [
          styles.sendButton,
          {
            backgroundColor: theme.colors.primary,
            opacity: !text.trim() || sending ? 0.45 : pressed ? 0.8 : 1,
          },
        ]}
      >
        {sending ? (
          <ActivityIndicator size="small" color={theme.colors.onPrimary} />
        ) : (
          <Ionicons name="send" size={16} color={theme.colors.onPrimary} />
        )}
      </Pressable>
    </View>
  );
}

function CommentRow({
  comment,
  depth = 0,
  onReply,
  onDelete,
  onProfile,
}: {
  comment: CapsComment;
  depth?: number;
  onReply: (comment: CapsComment) => void;
  onDelete: (comment: CapsComment) => void;
  onProfile: (username: string) => void;
}) {
  const name =
    `${comment.author_first_name ?? ''} ${comment.author_last_name ?? ''}`.trim() ||
    `@${comment.author_username}`;
  return (
    <View style={[styles.comment, depth > 0 && { marginLeft: 40 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name} profiline git`}
        onPress={() => onProfile(comment.author_username)}
      >
        <Avatar
          uri={mediaPublicUrl('avatar', comment.author_avatar_path)}
          name={name}
          size={depth > 0 ? 24 : 30}
        />
      </Pressable>
      <View style={styles.commentBody}>
        <View style={styles.commentHead}>
          <AppText variant="caption" style={{ fontWeight: '700' }} numberOfLines={1}>
            {name}
          </AppText>
          {comment.author_is_verified ? <VerifiedBadge size={11} /> : null}
          <AppText variant="caption" color="textTertiary">
            · {formatRelativeTr(comment.created_at)}
          </AppText>
        </View>
        <AppText variant="body" style={styles.commentText}>
          {comment.body}
        </AppText>
        <View style={styles.commentActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Yanıtla"
            onPress={() => onReply(comment)}
            hitSlop={6}
          >
            <AppText variant="caption" color="primaryDeep">
              Yanıtla
            </AppText>
          </Pressable>
          {comment.can_delete ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Yorumu sil"
              onPress={() => onDelete(comment)}
              hitSlop={6}
            >
              <AppText variant="caption" color="danger">
                Sil
              </AppText>
            </Pressable>
          ) : null}
        </View>
        {(comment.replies ?? []).map((reply) => (
          <CommentRow
            key={reply.id}
            comment={reply}
            depth={depth + 1}
            onReply={onReply}
            onDelete={onDelete}
            onProfile={onProfile}
          />
        ))}
      </View>
    </View>
  );
}

/** Koleksiyon seçici: üyelik işaretli liste + yeni koleksiyon oluşturma. */
function CollectionPicker({
  visible,
  postId,
  onClose,
}: {
  visible: boolean;
  postId: string;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const collections = useCapsCollections(visible);
  const membership = useCapsCollectionIds(postId, visible);
  const mutations = useCapsCollectionMutations();
  const [newName, setNewName] = useState('');

  const memberOf = useMemo(() => new Set(membership.data ?? []), [membership.data]);

  const toggle = (collectionId: string) => {
    const inside = memberOf.has(collectionId);
    const run = inside ? mutations.removeItem : mutations.addItem;
    run.mutate(
      { collectionId, postId },
      {
        onSuccess: () => membership.refetch(),
        onError: (error) => Alert.alert('İşlem başarısız', toMessage(error)),
      },
    );
  };

  return (
    <GlassSheet visible={visible} onClose={onClose} title="Koleksiyona ekle">
      <View style={{ gap: 6 }}>
        {(collections.data ?? []).map((item) => {
          const inside = memberOf.has(item.id);
          return (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={item.name}
              onPress={() => {
                haptics.selection();
                toggle(item.id);
              }}
              style={({ pressed }) => [
                styles.collectionRow,
                {
                  backgroundColor: pressed ? theme.colors.surfaceMuted : theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Ionicons
                name={inside ? 'checkmark-circle' : 'albums-outline'}
                size={20}
                color={inside ? theme.colors.primary : theme.colors.textSecondary}
              />
              <AppText variant="label" style={{ flex: 1 }} numberOfLines={1}>
                {item.name}
              </AppText>
              <AppText variant="caption" color="textTertiary">
                {item.item_count}
              </AppText>
              {!item.is_public ? (
                <Ionicons name="lock-closed-outline" size={13} color={theme.colors.textTertiary} />
              ) : null}
            </Pressable>
          );
        })}
        {collections.data?.length === 0 ? (
          <AppText variant="caption" color="textTertiary" align="center">
            Henüz koleksiyonun yok — aşağıdan oluştur.
          </AppText>
        ) : null}
        <View style={styles.newCollection}>
          <TextInput
            value={newName}
            onChangeText={setNewName}
            placeholder="Yeni koleksiyon adı"
            placeholderTextColor={theme.colors.textTertiary}
            maxLength={60}
            style={[
              styles.input,
              {
                flex: 1,
                color: theme.colors.text,
                backgroundColor: theme.colors.surfaceMuted,
                borderColor: theme.colors.border,
              },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Koleksiyon oluştur"
            disabled={!newName.trim() || mutations.create.isPending}
            onPress={() => {
              const name = newName.trim();
              mutations.create.mutate(
                { name, isPublic: false },
                {
                  onSuccess: () => {
                    setNewName('');
                    haptics.success();
                  },
                  onError: (error) => Alert.alert('Oluşturulamadı', toMessage(error)),
                },
              );
            }}
            style={({ pressed }) => [
              styles.sendButton,
              {
                backgroundColor: theme.colors.primary,
                opacity: !newName.trim() ? 0.45 : pressed ? 0.8 : 1,
              },
            ]}
          >
            <Ionicons name="add" size={18} color={theme.colors.onPrimary} />
          </Pressable>
        </View>
      </View>
    </GlassSheet>
  );
}

/** Açıklama düzenleme paneli. */
function CaptionEditor({
  visible,
  post,
  draft,
  setDraft,
  saving,
  onClose,
  onSave,
}: {
  visible: boolean;
  post: CapsPost | null;
  draft: string;
  setDraft: (value: string) => void;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  const { theme } = useTheme();
  return (
    <GlassSheet visible={visible} onClose={onClose} title="Açıklamayı düzenle">
      <TextInput
        value={draft}
        onChangeText={setDraft}
        placeholder="Caps açıklaması…"
        placeholderTextColor={theme.colors.textTertiary}
        multiline
        maxLength={280}
        style={[
          styles.captionInput,
          {
            color: theme.colors.text,
            backgroundColor: theme.colors.surfaceMuted,
            borderColor: theme.colors.border,
          },
        ]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Açıklamayı kaydet"
        disabled={saving}
        onPress={onSave}
        style={({ pressed }) => [
          styles.saveButton,
          {
            backgroundColor: theme.colors.primary,
            opacity: saving ? 0.6 : pressed ? 0.85 : 1,
          },
        ]}
      >
        {saving ? (
          <ActivityIndicator size="small" color={theme.colors.onPrimary} />
        ) : (
          <AppText variant="label" color="onPrimary">
            Kaydet
          </AppText>
        )}
      </Pressable>
    </GlassSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 24,
  },
  repostBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  imageCard: {
    alignSelf: 'center',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 4,
  },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  views: { marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 4 },
  authorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  authorText: { flex: 1, gap: 1 },
  authorNameRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  caption: { paddingHorizontal: 16, paddingBottom: 6 },
  commentsHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  noComments: { paddingHorizontal: 16, paddingVertical: 8 },
  moreComments: { alignItems: 'center', paddingVertical: 10 },
  comment: {
    flexDirection: 'row',
    gap: 9,
    paddingHorizontal: 16,
    paddingVertical: 7,
  },
  commentBody: { flex: 1, gap: 3 },
  commentHead: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  commentText: { lineHeight: 19 },
  commentActions: { flexDirection: 'row', gap: 16, paddingTop: 2 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingBottom: 2 },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  input: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 9,
    fontSize: 14,
    maxHeight: 110,
  },
  sendButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  collectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  newCollection: { flexDirection: 'row', gap: 8, marginTop: 10 },
  captionInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    minHeight: 90,
    textAlignVertical: 'top',
  },
  saveButton: {
    marginTop: 12,
    borderRadius: 12,
    alignItems: 'center',
    paddingVertical: 12,
  },
});
