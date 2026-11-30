import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View , ScrollView } from 'react-native';


import { AppText, Avatar, TextField } from '@/components/ui';
import { SafetySheet } from '@/features/safety/components/SafetySheet';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import {
  useAddVideoComment,
  useDeleteVideoComment,
  useEditVideoComment,
  useVideoComments,
} from '../hooks/use-videos';
import type { VideoComment } from '../types';

/**
 * Video yorumları: mevcut gönderi yorum davranışının aynısı — liste,
 * yanıt, sahibine/video sahibine silme, comments_locked desteği.
 */
export function VideoCommentsSheet({
  videoId,
  locked,
  visible,
  onClose,
}: {
  videoId: string | null;
  locked?: boolean;
  visible: boolean;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const comments = useVideoComments(videoId, visible);
  const addComment = useAddVideoComment();
  const editComment = useEditVideoComment();
  const deleteComment = useDeleteVideoComment();
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<VideoComment | null>(null);
  const [editing, setEditing] = useState<VideoComment | null>(null);

  const send = useCallback(async () => {
    const text = body.trim();
    if (!text || !videoId) {
      return;
    }
    haptics.tap();
    try {
      if (editing) {
        await editComment.mutateAsync({ commentId: editing.id, videoId, body: text });
        setEditing(null);
      } else {
        await addComment.mutateAsync({ videoId, body: text, parentId: replyTo?.id ?? null });
        setReplyTo(null);
      }
      setBody('');
    } catch {
      // Hata mesajı hook üst katmanda ele alınır; alan temizlenmez.
    }
  }, [addComment, body, editComment, editing, replyTo, videoId]);

  const name = (comment: VideoComment) =>
    [comment.profile?.first_name, comment.profile?.last_name].filter(Boolean).join(' ').trim() ||
    comment.profile?.username ||
    'Kullanıcı';

  return (
    <SafetySheet visible={visible} onClose={onClose} title="Yorumlar">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView style={styles.flex} keyboardShouldPersistTaps="handled">
          {(comments.data?.items ?? []).length === 0 ? (
            <AppText variant="body" color="textSecondary" align="center" style={styles.empty}>
              {comments.isLoading ? 'Yükleniyor…' : 'İlk yorumu sen yaz.'}
            </AppText>
          ) : (
            (comments.data?.items ?? []).map((comment) => (
              <View
                key={comment.id}
                style={[
                  styles.row,
                  { borderColor: theme.colors.border },
                  comment.parent_id ? styles.replyRow : null,
                ]}
              >
                <Avatar
                  uri={mediaPublicUrl('avatar', comment.profile?.avatar_path)}
                  name={name(comment)}
                  size={30}
                />
                <View style={styles.rowText}>
                  <AppText variant="caption" color="textSecondary">
                    {name(comment)}
                    {comment.is_edited ? ' · düzenlendi' : ''}
                  </AppText>
                  <AppText variant="body">{comment.body}</AppText>
                  <View style={styles.rowActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        haptics.tap();
                        setReplyTo(comment);
                        setEditing(null);
                      }}
                    >
                      <AppText variant="caption" color="primary">
                        Yanıtla
                      </AppText>
                    </Pressable>
                    {comment.is_mine ? (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => {
                            haptics.tap();
                            setEditing(comment);
                            setReplyTo(null);
                            setBody(comment.body);
                          }}
                        >
                          <AppText variant="caption" color="primary">
                            Düzenle
                          </AppText>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Yorumu sil"
                          onPress={() => {
                            haptics.tap();
                            void deleteComment.mutateAsync({
                              commentId: comment.id,
                              videoId: comment.video_id,
                            });
                          }}
                        >
                          <AppText variant="caption" color="danger">
                            Sil
                          </AppText>
                        </Pressable>
                      </>
                    ) : null}
                  </View>
                </View>
              </View>
            ))
          )}
        </ScrollView>

        {locked ? (
          <AppText variant="caption" color="textSecondary" align="center" style={styles.locked}>
            Bu videoda yorumlar kapalı.
          </AppText>
        ) : (
          <View style={[styles.composer, { borderColor: theme.colors.border }]}>
            {editing ? (
              <View style={styles.replyBanner}>
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  Yorumu düzenleniyor
                </AppText>
                <Pressable
                  onPress={() => {
                    setEditing(null);
                    setBody('');
                  }}
                  accessibilityRole="button"
                >
                  <Ionicons name="close" size={14} color={theme.colors.textSecondary} />
                </Pressable>
              </View>
            ) : replyTo ? (
              <View style={styles.replyBanner}>
                <AppText variant="caption" color="textSecondary" numberOfLines={1}>
                  {name(replyTo)} kullanıcısına yanıt
                </AppText>
                <Pressable onPress={() => setReplyTo(null)} accessibilityRole="button">
                  <Ionicons name="close" size={14} color={theme.colors.textSecondary} />
                </Pressable>
              </View>
            ) : null}
            <View style={styles.inputRow}>
              <TextField
                value={body}
                onChangeText={setBody}
                placeholder="Yorum yaz…"
                multiline
                style={styles.input}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Yorumu gönder"
                disabled={
                  !body.trim() || addComment.isPending || editComment.isPending
                }
                onPress={() => void send()}
                style={({ pressed }) => [
                  styles.sendButton,
                  { backgroundColor: theme.colors.primary, opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Ionicons name="send" size={15} color={theme.colors.onPrimary} />
              </Pressable>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafetySheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  empty: { paddingVertical: 26 },
  row: {
    flexDirection: 'row',
    gap: 9,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  replyRow: { marginLeft: 26 },
  rowText: { flex: 1, gap: 2 },
  rowActions: { flexDirection: 'row', gap: 14, marginTop: 4 },
  locked: { paddingVertical: 14 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 6,
  },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, maxHeight: 90 },
  sendButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
