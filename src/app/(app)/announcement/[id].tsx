import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';

import { ActionSheet, AppText, Badge, Button, Screen, ScreenHeader, Skeleton } from '@/components/ui';
import {
  useAnnouncementDetail,
  useAnnouncementState,
  useTrackAnnouncement,
} from '@/features/announcements/hooks/use-announcements';
import { ANNOUNCEMENT_TYPES } from '@/features/announcements/announcement-types';
import {
  announcementMediaUrl,
  isSafeAnnouncementUrl,
} from '@/features/announcements/announcement-utils';
import { AnnouncementContent } from '@/features/announcements/components/announcement-content';
import { useTheme } from '@/theme/ThemeProvider';
import { formatDateTimeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';
import { useRouter } from '@/utils/router';

const TYPE_LABELS = Object.fromEntries(ANNOUNCEMENT_TYPES.map((t) => [t.key, t.label]));

const TYPE_TONES: Record<string, 'neutral' | 'accent' | 'warning' | 'success' | 'danger'> = {
  general: 'neutral',
  app_update: 'accent',
  important: 'warning',
  maintenance: 'danger',
  event: 'success',
  campaign: 'accent',
  feature: 'success',
  personal: 'neutral',
};

/** Okuma eşiği: içeriğin ~%55'i görünür olduğunda veya 12 sn kalındığında. */
const READ_SCROLL_RATIO = 0.55;
const READ_DWELL_MS = 12_000;

export default function AnnouncementDetailScreen() {
  const { theme } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id ?? '';

  const detail = useAnnouncementDetail(id);
  const announcement = detail.data;
  const track = useTrackAnnouncement(id);
  const setState = useAnnouncementState(id);

  const [menuOpen, setMenuOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSent, setFeedbackSent] = useState(false);

  const readFired = useRef(false);
  const completedFired = useRef(false);
  const contentHeight = useRef(0);
  const viewportHeight = useRef(0);
  const maxScroll = useRef(0);

  const blocks = useMemo(() => announcement?.content ?? [], [announcement?.content]);

  // Dwell timer: kullanıcı detayı açık tutuyorsa okundu sayılır.
  useEffect(() => {
    if (!announcement || readFired.current) return;
    const timer = setTimeout(() => {
      if (!readFired.current) {
        readFired.current = true;
        track.mutate({ event: 'read' });
      }
    }, READ_DWELL_MS);
    return () => clearTimeout(timer);
  }, [announcement, track]);

  const handleScroll = useCallback(
    (event: {
      nativeEvent: {
        contentOffset: { y: number };
        contentSize: { height: number };
        layoutMeasurement: { height: number };
      };
    }) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      contentHeight.current = contentSize.height;
      viewportHeight.current = layoutMeasurement.height;
      maxScroll.current = Math.max(0, contentSize.height - layoutMeasurement.height);
      const progress =
        maxScroll.current > 0 ? contentOffset.y / maxScroll.current : 1;

      if (!readFired.current && progress >= READ_SCROLL_RATIO) {
        readFired.current = true;
        track.mutate({ event: 'read' });
      }
      if (!completedFired.current && progress >= 0.92) {
        completedFired.current = true;
        track.mutate({ event: 'completed' });
      }
    },
    [track],
  );

  const openLink = useCallback(
    (url: string, linkKey?: string) => {
      if (!isSafeAnnouncementUrl(url)) return;
      haptics.tap();
      if (linkKey) {
        track.mutate({ event: 'link_click', linkKey, linkUrl: url });
      }
      if (url.startsWith('/')) {
        router.push(url as never);
      } else {
        void Linking.openURL(url).catch(() => undefined);
      }
    },
    [router, track],
  );

  const handleShare = useCallback(async () => {
    if (!announcement) return;
    haptics.tap();
    track.mutate({ event: 'shared' });
    try {
      await Share.share({
        message: `${announcement.title}\n\n${announcement.subtitle ?? ''}`.trim(),
        title: announcement.title,
      });
    } catch {
      // Paylaşım iptal edildi — sessizce geç.
    }
  }, [announcement, track]);

  const sendFeedback = useCallback(async () => {
    const text = feedbackText.trim();
    if (!text) return;
    haptics.tap();
    try {
      await track.mutateAsync({
        event: 'feedback',
        meta: { text: text.slice(0, 500) },
      });
      setFeedbackSent(true);
      setTimeout(() => {
        setFeedbackOpen(false);
        setFeedbackSent(false);
        setFeedbackText('');
      }, 1200);
    } catch {
      // Hata durumunda pencere açık kalır.
    }
  }, [feedbackText, track]);

  const state = announcement?.state;
  const coverUrl = announcementMediaUrl(announcement?.cover_image);

  const menuItems = useMemo(
    () => [
      ...(state?.favorited
        ? [{ key: 'unfavorite', label: 'Favorilerden çıkar', icon: 'bookmark' as const }]
        : [{ key: 'favorite', label: 'Favorilere ekle', icon: 'bookmark-outline' as const }]),
      { key: 'unread', label: 'Okunmadı olarak işaretle', icon: 'mail-unread-outline' as const },
      { key: 'share', label: 'Paylaş', icon: 'share-social-outline' as const },
      { key: 'feedback', label: 'Geri bildirim gönder', icon: 'chatbox-ellipses-outline' as const },
      { key: 'hide', label: 'Duyuruyu gizle', destructive: true, icon: 'eye-off-outline' as const },
    ],
    [state],
  );

  return (
    <Screen edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader
        title="Duyuru"
        onBack={() => router.back()}
        right={
          announcement ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Duyuru seçenekleri"
              hitSlop={8}
              onPress={() => {
                haptics.tap();
                setMenuOpen(true);
              }}
              style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Ionicons name="ellipsis-horizontal" size={21} color={theme.colors.text} />
            </Pressable>
          ) : undefined
        }
      />

      {detail.isLoading ? (
        <View style={styles.skeletons}>
          <Skeleton height={28} radius={8} width="70%" />
          <Skeleton height={16} radius={6} width="45%" />
          <Skeleton height={180} radius={12} />
          <Skeleton height={16} radius={6} />
          <Skeleton height={16} radius={6} width="85%" />
        </View>
      ) : detail.isError || !announcement ? (
        <View style={styles.empty}>
          <Ionicons name="megaphone-outline" size={36} color={theme.colors.textSecondary} />
          <AppText variant="body" color="textSecondary" align="center">
            Duyuru bulunamadı veya yayından kaldırılmış.
          </AppText>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          onScroll={handleScroll}
          scrollEventThrottle={100}
          showsVerticalScrollIndicator={false}
        >
          {/* Başlık bloğu */}
          <View style={styles.head}>
            <View style={styles.headMeta}>
              <Badge
                label={TYPE_LABELS[announcement.type] ?? announcement.type}
                tone={TYPE_TONES[announcement.type] ?? 'neutral'}
              />
              {announcement.pinned ? (
                <View style={styles.pinnedTag}>
                  <Ionicons name="pin" size={11} color={theme.colors.primaryDeep} />
                  <AppText variant="caption" color="primaryDeep">
                    Sabitlenmiş
                  </AppText>
                </View>
              ) : null}
            </View>
            <AppText variant="h2" style={styles.title}>
              {announcement.title}
            </AppText>
            {announcement.subtitle ? (
              <AppText variant="body" color="textSecondary" style={styles.subtitle}>
                {announcement.subtitle}
              </AppText>
            ) : null}
            <View style={styles.authorRow}>
              <View style={[styles.authorDot, { backgroundColor: theme.colors.primarySoft }]}>
                <Ionicons name="megaphone" size={14} color={theme.colors.primaryDeep} />
              </View>
              <AppText variant="caption" color="textSecondary">
                {announcement.author_name} · {formatDateTimeTr(announcement.published_at)}
              </AppText>
              {state?.completed ? (
                <Ionicons name="checkmark-circle" size={15} color={theme.colors.success} />
              ) : null}
            </View>
          </View>

          {/* Kapak görseli */}
          {coverUrl ? (
            <Image
              source={{ uri: coverUrl }}
              style={[styles.cover, { backgroundColor: theme.colors.surfaceMuted }]}
              contentFit="cover"
              transition={200}
              cachePolicy="memory-disk"
              accessibilityLabel={announcement.cover_alt || announcement.title}
            />
          ) : null}

          {/* Blok içeriği */}
          <View style={styles.content}>
            <AnnouncementContent blocks={blocks} onLinkPress={openLink} />
          </View>

          {/* Alt bilgi + okunma durumu */}
          <View style={[styles.foot, { borderColor: theme.colors.divider }]}>
            <AppText variant="caption" color="textTertiary">
              {state?.read ? 'Okundu' : 'Okunmadı'}
              {state?.completed ? ' · Sonuna kadar görüntülendi' : ''}
            </AppText>
            {announcement.expires_at ? (
              <AppText variant="caption" color="textTertiary">
                {formatDateTimeTr(announcement.expires_at)} tarihine kadar yayında
              </AppText>
            ) : null}
          </View>
        </ScrollView>
      )}

      <ActionSheet
        visible={menuOpen}
        title={announcement?.title}
        items={menuItems}
        onClose={() => setMenuOpen(false)}
        onSelect={(key) => {
          setMenuOpen(false);
          if (!announcement) return;
          if (key === 'favorite' || key === 'unfavorite') {
            setState.mutate({ favorite: key === 'favorite' });
          } else if (key === 'unread') {
            setState.mutate({ unread: true });
            router.back();
          } else if (key === 'share') {
            void handleShare();
          } else if (key === 'feedback') {
            setFeedbackOpen(true);
          } else if (key === 'hide') {
            setState.mutate({ hidden: true });
            router.back();
          }
        }}
      />

      {/* Geri bildirim penceresi */}
      <Modal visible={feedbackOpen} transparent animationType="fade" onRequestClose={() => setFeedbackOpen(false)}>
        <View style={[styles.modalBackdrop, { backgroundColor: theme.colors.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setFeedbackOpen(false)} />
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
            ]}
          >
            <AppText variant="h3">Geri bildirim</AppText>
            <AppText variant="caption" color="textSecondary">
              Bu duyuru hakkında düşüncelerinizi paylaşın (isteğe bağlı).
            </AppText>
            {feedbackSent ? (
              <View style={styles.feedbackDone}>
                <Ionicons name="checkmark-circle" size={22} color={theme.colors.success} />
                <AppText variant="body" color="success">
                  Teşekkürler, geri bildiriminiz alındı.
                </AppText>
              </View>
            ) : (
              <>
                <TextInput
                  value={feedbackText}
                  onChangeText={setFeedbackText}
                  placeholder="Geri bildiriminiz…"
                  placeholderTextColor={theme.colors.textTertiary}
                  multiline
                  maxLength={500}
                  style={[
                    styles.feedbackInput,
                    {
                      backgroundColor: theme.colors.inputBackground,
                      borderColor: theme.colors.border,
                      color: theme.colors.text,
                    },
                  ]}
                />
                <View style={styles.modalActions}>
                  <Button
                    label="Vazgeç"
                    size="sm"
                    variant="ghost"
                    fullWidth={false}
                    onPress={() => setFeedbackOpen(false)}
                  />
                  <Button
                    label="Gönder"
                    size="sm"
                    variant="primary"
                    fullWidth={false}
                    disabled={!feedbackText.trim()}
                    loading={track.isPending}
                    onPress={() => void sendFeedback()}
                  />
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  iconButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  skeletons: { padding: 20, gap: 14 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32 },
  scrollContent: { padding: 20, paddingBottom: 48, gap: 18 },
  head: { gap: 8 },
  headMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pinnedTag: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { lineHeight: 30 },
  subtitle: { lineHeight: 22 },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  authorDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cover: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 14,
  },
  content: { gap: 4 },
  foot: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 14,
    gap: 4,
  },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 10,
  },
  feedbackInput: {
    minHeight: 96,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    textAlignVertical: 'top',
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  feedbackDone: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
});
