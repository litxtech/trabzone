import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useRouter } from '@/utils/router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import { CheckinDetail } from '@/features/activity/components/CheckinDetail';
import { CommentsSheet } from '@/features/comments/components/CommentsSheet';
import { prefetchComments } from '@/features/comments/prefetch';
import { PostCard } from '@/features/feed/components/PostCard';
import { usePost } from '@/features/feed/hooks/use-feed';
import { NewsReaderScreen } from '@/features/news/components/NewsReaderScreen';
import { NewsReaderSkeleton } from '@/features/news/components/NewsReaderSkeleton';
import { useNewsDetail } from '@/features/news/hooks/use-news-reader';
import { useContentViewRegistration } from '@/features/views/use-content-views';
import { useTheme } from '@/theme/ThemeProvider';

export default function PostDetailScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ id: string; comment?: string }>();
  const postId = typeof params.id === 'string' ? params.id : '';
  const initialCommentId = typeof params.comment === 'string' ? params.comment : undefined;

  // Akış/profil önbelleğinde kayıt varsa `placeholderData` ile ilk karede boyanır;
  // RPC yanıtı geldiğinde aynı kart yerinde tazelenir.
  const post = usePost(postId);
  // Ağır `news_post_detail` çağrısı yalnızca haber olduğu bilindiğinde ya da
  // hiç önbellek yokken (derin bağlantı) başlatılır. Normal gönderilerde ikinci
  // bir tur beklenmez.
  const isNewsPost = Boolean(post.data?.news || post.data?.source);
  const news = useNewsDetail(postId, isNewsPost || !post.data);

  // Detay ekranı gerçekten yüklendiğinde tekil görüntüleme kaydedilir.
  useContentViewRegistration({
    type: 'post',
    id: postId || null,
    surface: news.data ? 'news_detail' : 'post_detail',
    enabled: Boolean(post.data || news.data),
  });
  // Paylaşılan yorum bağlantısı doğrudan aynı premium yorum kartını açar.
  const [commentsOpen, setCommentsOpen] = useState(Boolean(initialCommentId));

  // Haber gönderileri sosyal kart yerine ayrı editoryal okuma ekranında açılır.
  if (news.data) {
    return <NewsReaderScreen detail={news.data} initialCommentsOpen={Boolean(initialCommentId)} />;
  }

  // Haber olduğu biliniyor ama gövde henüz gelmedi: okuyucu düzenini akıştan
  // bilinen başlık/görselle hemen kur, gövdeyi arka planda tamamla.
  if (isNewsPost && !news.isError) {
    return (
      <NewsReaderSkeleton postId={postId} cachedPost={post.data} onBack={() => router.back()} />
    );
  }

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} scroll keyboardAware>
      <ScreenHeader title={post.data?.activity ? 'Check-in' : 'Gönderi'} onBack={() => router.back()} />

      {post.isLoading ? (
        <PostDetailSkeleton />
      ) : !post.data ? (
        <View style={styles.empty}>
          <Ionicons name="alert-circle-outline" size={28} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Bu gönderi bulunamadı veya kaldırıldı.
          </AppText>
        </View>
      ) : (
        <>
          {/* Detayda kart önizleme değil içeriğin kendisidir: "Devamını Oku"
              çağrısı gizlenir, aksi hâlde aynı gönderi üst üste açılıyordu. */}
          {post.data.activity ? (
            <CheckinDetail key={postId} entry={{ post: post.data, activity: post.data.activity }} />
          ) : (
            <PostCard post={post.data} detail />
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Yorumları aç, ${post.data.comment_count} yorum`}
            onPress={() => {
              prefetchComments(queryClient, 'post', post.data?.id ?? '');
              setCommentsOpen(true);
            }}
            style={({ pressed }) => [
              styles.commentCta,
              {
                borderColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.surfaceMuted : theme.colors.surface,
              },
            ]}
          >
            <Ionicons
              name="chatbubble-ellipses-outline"
              size={18}
              color={theme.colors.primaryDeep}
            />
            <View style={styles.commentCtaText}>
              <AppText variant="bodyStrong">Yorumlar</AppText>
              <AppText variant="caption" color="textTertiary">
                {post.data.comment_count > 0
                  ? `${post.data.comment_count} yorum · yanıtla, beğen, medya ekle`
                  : 'İlk yorumu sen yaz'}
              </AppText>
            </View>
            <Ionicons name="chevron-up" size={17} color={theme.colors.textTertiary} />
          </Pressable>
        </>
      )}

      {post.data ? (
        <CommentsSheet
          visible={commentsOpen}
          contentType="post"
          contentId={post.data.id}
          commentCount={post.data.comment_count}
          commentsLocked={Boolean(post.data.comments_locked) && !post.data.is_mine}
          onClose={() => setCommentsOpen(false)}
        />
      ) : null}
    </Screen>
  );
}

/**
 * Kart iskeleti. Önceden tam ekran tek bir spinner gösteriliyordu; yükleme
 * bitince ekran sıfırdan kuruluyordu. İskelet aynı düzeni önceden kurduğu için
 * geçiş daha kısa hissedilir ve başlık/geri tuşu hemen kullanılabilir olur.
 */
function PostDetailSkeleton() {
  return (
    <View style={styles.skeleton}>
      <View style={styles.skeletonHead}>
        <Skeleton height={42} width={42} radius={21} />
        <View style={styles.skeletonHeadText}>
          <Skeleton height={12} width="45%" radius={4} />
          <Skeleton height={10} width="30%" radius={4} />
        </View>
      </View>
      <View style={styles.skeletonBody}>
        <Skeleton height={14} width="92%" radius={4} />
        <Skeleton height={14} width="78%" radius={4} />
      </View>
      <Skeleton height={220} radius={18} />
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { paddingVertical: 40, alignItems: 'center', gap: 10 },
  skeleton: { paddingTop: 8, gap: 12 },
  skeletonHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  skeletonHeadText: { gap: 6 },
  skeletonBody: { gap: 8 },
  commentCta: {
    marginTop: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  commentCtaText: { flex: 1, gap: 1 },
});
