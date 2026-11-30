import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Modal, PanResponder, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Avatar, IconButton } from '@/components/ui';
import { publicMediaUrl, removeMedia } from '@/features/media/media-service';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { profileShareLink } from '@/features/share/links';
import { shareContent } from '@/features/share/share-action';
import { formatRelativeTr } from '@/utils/date';
import { haptics } from '@/utils/haptics';

import { useDeleteStory, useMarkStoryViewed } from '../hooks/use-stories';
import type { StoryGroup } from '../services/stories-service';
import { StoryViewersSheet } from './StoryViewersSheet';

const IMAGE_DURATION = 5000;

// Üst çubuk yüksekliği: 6 (üst boşluk) + 9 (ilerleme çubuğu) + 10 (gap) +
// 44 (buton yüksekliği) = 69. 6px'lik hitSlop payıyla birlikte 80'e yuvarlanır.
// Dokunma alanları bu sınırın ALTINDAN başlamalı; aksi halde silme/kapat
// butonlarının üzerine binip dokunuşları yutuyorlar.
const HEADER_OFFSET = 80;

export function StoryViewer({
  group,
  startIndex,
  onClose,
}: {
  group: StoryGroup | null;
  startIndex: number;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(startIndex);
  const [progress, setProgress] = useState(0);
  const [showViewers, setShowViewers] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Sheet/menü açıkken hikâye ilerlemesi duraklar; kapanınca kaldığı
  // yerden devam eder (Instagram davranışı).
  const overlayOpen = showViewers || menuOpen;
  // Olay dinleyicileri (statusChange/sourceChange) render dışında çalışır;
  // güncel overlay durumunu ref üzerinden okurlar ki sheet açıkken gelen
  // bir "readyToPlay" sinyali videoyu yanlışlıkla tekrar başlatmasın.
  const overlayRef = useRef(overlayOpen);
  useEffect(() => {
    overlayRef.current = overlayOpen;
  }, [overlayOpen]);
  // Silinen hikâyeler yerelde de düşülür: sorgu yenilenene kadar izleyici
  // eski kareyi oynatmaya ve ilerleme çubuğunda göstermeye devam ediyordu.
  const [removedIds, setRemovedIds] = useState<Set<string>>(() => new Set());
  const markViewed = useMarkStoryViewed();
  const deleteStory = useDeleteStory();

  const items = useMemo(
    () => (group?.items ?? []).filter((item) => !removedIds.has(item.id)),
    [group?.items, removedIds],
  );
  const active = items[index];
  const isVideo = active?.media_type === 'video';
  const mediaUri = active ? publicMediaUrl('stories', active.media_path) : null;
  const avatarUrl = mediaPublicUrl('avatar', group?.avatar_path ?? null);
  const name = group ? `${group.first_name ?? ''} ${group.last_name ?? ''}`.trim() || group.username : '';

  // Yukarı kaydırma jesti: yalnızca kendi hikâyede görüntüleyenler
  // listesini açar (story_viewers RPC'si yalnızca yazara açık). PanResponder
  // hareket eşiğini geçince kök görünümü responder yapar; kısa dokunuşlar
  // alttaki önceki/sonraki Pressable'lara olduğu gibi ulaşır.
  const isMe = group?.is_me ?? false;

  const onShare = useCallback(async () => {
    if (!group) {
      return;
    }
    haptics.tap();
    const handle = group.username ? `@${group.username}` : name;
    const link = group.username ? profileShareLink(group.username) : undefined;
    await shareContent({
      title: 'Trabzone Hikâyesi',
      message: `${handle} Trabzone'da bir hikâye paylaştı.${link ? `\n\n${link}` : ''}`,
      url: link,
    }).catch(() => {
      // Paylaşım penceresi kapatılırsa sessizce geç.
    });
  }, [group, name]);

  const player = useVideoPlayer(isVideo ? mediaUri : null, (instance) => {
    instance.loop = false;
    instance.muted = false;
    instance.timeUpdateEventInterval = 0.1;
  });

  const itemsLength = items.length;

  // Kapanis ve ilerleme karari setState guncelleyicisi icinde verilemez:
  // guncelleyici saf olmali, icine yazilan `onClose()` render sirasinda
  // calisarak "Cannot update a component while rendering" hatasi uretiyordu.
  // Bu yuzden guncel index bir ref ile aynalanir ve karar senkron verilir.
  const indexRef = useRef(index);

  const close = useCallback(() => {
    try {
      player.pause();
    } catch {
      // Oynatıcı zaten kapanmış olabilir.
    }
    onClose();
  }, [onClose, player]);

  const advance = useCallback(
    (direction: 1 | -1) => {
      const next = indexRef.current + direction;
      if (next < 0) {
        setProgress(0);
        return;
      }
      if (next >= itemsLength) {
        close();
        return;
      }
      setProgress(0);
      indexRef.current = next;
      setIndex(next);
    },
    [close, itemsLength],
  );

  // Mark the visible story as viewed once.
  const viewedIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  useEffect(() => {
    if (!active || viewedIds.current.has(active.id)) {
      return;
    }
    viewedIds.current.add(active.id);
    markViewed.mutate(active.id);
  }, [active, markViewed]);

  // Image timer. elapsed ref'te tutulur: sheet/menü açılınca interval
  // temizlenir ama biriken süre korunur, kapanınca kaldığı yerden devam eder.
  const imageElapsed = useRef(0);
  useEffect(() => {
    imageElapsed.current = 0;
  }, [active?.id]);
  useEffect(() => {
    if (!active || active.media_type !== 'image' || overlayOpen) {
      return;
    }
    const timer = setInterval(() => {
      imageElapsed.current += 80;
      const ratio = imageElapsed.current / IMAGE_DURATION;
      setProgress(Math.min(ratio, 1));
      if (ratio >= 1) {
        clearInterval(timer);
        advance(1);
      }
    }, 80);
    return () => clearInterval(timer);
  }, [active, advance, overlayOpen]);

  // Video playback. Kaynak değişimi replaceAsync ile geldiği için hazır olma
  // durumunu olay üzerinden bekleriz; aksi halde ilk kare oynamayabilir.
  useEffect(() => {
    if (!active || active.media_type !== 'video') {
      return;
    }

    const play = () => {
      try {
        if (!player.playing && !overlayRef.current) {
          player.play();
        }
      } catch {
        // Oynatıcı henüz hazır değilse statusChange olayı tekrar dener.
      }
    };

    play();
    const statusSub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay') {
        play();
      }
    });
    const sourceSub = player.addListener('sourceChange', play);

    return () => {
      statusSub.remove();
      sourceSub.remove();
    };
  }, [active, player]);

  // Overlay (görüntüleyenler/menü) açıkken video da duraklar.
  useEffect(() => {
    if (!isVideo || !active) {
      return;
    }
    try {
      if (overlayOpen) {
        player.pause();
      } else if (!player.playing && !overlayRef.current) {
        player.play();
      }
    } catch {
      // Oynatıcı henüz hazır değilse statusChange olayı telafi eder.
    }
  }, [active, isVideo, overlayOpen, player]);

  useEffect(() => {
    if (!isVideo) {
      return;
    }
    const timeSub = player.addListener('timeUpdate', ({ currentTime }) => {
      const duration = player.duration || 1;
      setProgress(Math.min(currentTime / duration, 1));
    });
    const endSub = player.addListener('playToEnd', () => advance(1));
    return () => {
      timeSub.remove();
      endSub.remove();
    };
  }, [advance, isVideo, player]);

  const confirmDelete = useCallback(() => {
    if (!active) {
      return;
    }
    const deleted = active;
    Alert.alert('Hikâyeyi sil', 'Bu hikâye kalıcı olarak silinecek.', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () =>
          deleteStory.mutate(deleted.id, {
            onSuccess: () => {
              const remaining = items.filter((item) => item.id !== deleted.id);
              setRemovedIds((current) => {
                const next = new Set(current);
                next.add(deleted.id);
                return next;
              });
              // Kayıt silinse bile dosya depolamada kalırsa hikâye
              // "platformdan kalkmamış" gibi görünür; en iyi çabayla temizle.
              void removeMedia('stories', [deleted.media_path]).catch(() => {
                // Depolama temizliği başarısız olsa da hikâye kaydı silindi.
              });
              if (remaining.length === 0) {
                close();
                return;
              }
              const nextIndex = Math.min(index, remaining.length - 1);
              setProgress(0);
              indexRef.current = nextIndex;
              setIndex(nextIndex);
            },
            onError: (error) => Alert.alert('Silinemedi', error.message),
          }),
      },
    ]);
  }, [active, close, deleteStory, index, items]);

  // PanResponder `is_me`/`close` değişince yeniden kurulur.
  // - Yukarı kaydırma (yalnızca kendi hikâye): görüntüleyenler sheet'i.
  // - Aşağı kaydırma (her hikâye): X'e basıp çıkmak gibi kapatır.
  // Eşik geçilince kök görünüm responder olur; basılı kalan alt
  // Pressable'ların (önceki/sonraki) basışı iptal edilir.
  const pan = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_event, gesture) => {
          // Sheet/menü açıkken jest kapalı: listeyi kaydırmak aşağı
          // yönde hareket üretir ve hikâyeyi yanlışlıkla kapatırdı.
          if (overlayOpen) {
            return false;
          }
          const vertical =
            Math.abs(gesture.dx) < 80 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2;
          if (!vertical) {
            return false;
          }
          if (gesture.dy < -25) {
            return isMe;
          }
          return gesture.dy > 25;
        },
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dy <= -50 && Math.abs(gesture.dx) <= 110 && isMe) {
            haptics.tap();
            setShowViewers(true);
            return;
          }
          if (gesture.dy >= 55 && Math.abs(gesture.dx) <= 110) {
            haptics.tap();
            close();
          }
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [close, isMe, overlayOpen],
  );

  const segments = useMemo(() => items.map((item) => item.id), [items]);

  if (!group || !active) {
    return null;
  }

  return (
    <>
      <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={close}>
        <View style={styles.root} {...pan.panHandlers}>
        {active.media_type === 'video' && mediaUri ? (
          <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} surfaceType="textureView" />
        ) : (
          <Image
            source={mediaUri ? { uri: mediaUri } : undefined}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            transition={120}
            cachePolicy="memory-disk"
          />
        )}
        <View style={styles.scrim} pointerEvents="none" />

        {/* Dokunma alanları header'dan ÖNCE çizilir ve header'ın altından
            başlar. Önceden sonra çiziliyorlardı: absolute konumlu bu iki alan
            üst çubuğun üzerine binince trash (sil) ve close (kapat)
            butonlarına yapılan dokunuşlar bu alanlara gidiyor, buton hiç
            tepki vermiyor gibi görünüyordu. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Önceki hikâye"
          style={[styles.prevZone, { top: insets.top + HEADER_OFFSET }]}
          onPress={() => advance(-1)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sonraki hikâye"
          style={[styles.nextZone, { top: insets.top + HEADER_OFFSET }]}
          onPress={() => advance(1)}
        />

        <View pointerEvents="box-none" style={[styles.top, { paddingTop: insets.top + 6 }]}>
          <View style={styles.progress}>
            {segments.map((id, segmentIndex) => (
              <View key={id} style={styles.segmentTrack}>
                <View
                  style={[
                    styles.segmentFill,
                    {
                      backgroundColor: '#FFFFFF',
                      width:
                        segmentIndex < index
                          ? '100%'
                          : segmentIndex === index
                            ? `${Math.round(progress * 100)}%`
                            : '0%',
                    },
                  ]}
                />
              </View>
            ))}
          </View>

          <View style={styles.header}>
            <Avatar uri={avatarUrl} name={name} size={36} />
            <View style={styles.headerText}>
              <AppText variant="label" color="#FFFFFF" numberOfLines={1}>
                {name}
                {group.is_verified ? ' ✓' : ''}
              </AppText>
              <AppText variant="caption" color="rgba(255,255,255,0.7)">
                {formatRelativeTr(active.created_at)}
              </AppText>
            </View>
            <IconButton
              name="ellipsis-horizontal"
              accessibilityLabel="Hikâye seçenekleri"
              variant="glass"
              size={18}
              color="#FFFFFF"
              onPress={() => setMenuOpen(true)}
            />
            <IconButton
              name="close"
              accessibilityLabel="Kapat"
              variant="glass"
              size={18}
              color="#FFFFFF"
              onPress={close}
            />
          </View>
        </View>

        <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
          {active.caption ? (
            <View style={styles.captionWrap}>
              <AppText variant="body" color="#FFFFFF" align="center">
                {active.caption}
              </AppText>
            </View>
          ) : null}

          {group.is_me ? (
            <View style={styles.ownerBar}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hikâye izleyenleri"
                onPress={() => {
                  haptics.tap();
                  setShowViewers(true);
                }}
                style={styles.viewerButton}
              >
                <Ionicons name="eye-outline" size={17} color="#FFFFFF" />
                <AppText variant="label" color="#FFFFFF">
                  {active.view_count ?? 0} görüntüleme
                </AppText>
              </Pressable>
            </View>
          ) : (
            <View style={styles.hintRow}>
              <Ionicons name="chevron-forward" size={16} color="rgba(255,255,255,0.7)" />
              <AppText variant="caption" color="rgba(255,255,255,0.7)">
                İlerlemek için dokun
              </AppText>
            </View>
          )}
        </View>

        {/* RN'de aynı anda tek Modal açılabildiği için görüntüleyenler
            listesi ve ⋯ menüsü ikinci Modal yerine bu pencerenin içine
            gömülü katmanlar olarak çizilir. */}
        {group.is_me && showViewers ? (
          <StoryViewersSheet
            embedded
            storyId={active.id}
            visible={showViewers}
            onClose={() => setShowViewers(false)}
            onNavigate={close}
          />
        ) : null}

        {menuOpen ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Menüyü kapat"
              onPress={() => setMenuOpen(false)}
              style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(3,7,14,0.55)' }]}
            />
            <View style={[styles.storyMenu, { paddingBottom: insets.bottom + 12 }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hikâyeyi paylaş"
                onPress={() => {
                  setMenuOpen(false);
                  void onShare();
                }}
                style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="share-social-outline" size={19} color="#FFFFFF" />
                <AppText variant="body" color="#FFFFFF">
                  Hikâyeyi paylaş
                </AppText>
              </Pressable>
              {group.is_me ? (
                <>
                  <View style={styles.menuDivider} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Hikâyeyi sil"
                    onPress={() => {
                      setMenuOpen(false);
                      confirmDelete();
                    }}
                    style={({ pressed }) => [styles.menuItem, { opacity: pressed ? 0.6 : 1 }]}
                  >
                    <Ionicons name="trash-outline" size={19} color="#FF6B6B" />
                    <AppText variant="body" style={{ color: '#FF6B6B' }}>
                      Hikâyeyi sil
                    </AppText>
                  </Pressable>
                </>
              ) : null}
              <View style={styles.menuDivider} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Vazgeç"
                onPress={() => setMenuOpen(false)}
                style={({ pressed }) => [styles.menuCancel, { opacity: pressed ? 0.6 : 1 }]}
              >
                <AppText variant="bodyStrong" color="rgba(255,255,255,0.75)">
                  Vazgeç
                </AppText>
              </Pressable>
            </View>
          </View>
        ) : null}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#05080F' },
  scrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(5,8,15,0.15)',
  },
  // `zIndex`: absolute konumlu dokunma alanları web'de varsayılan olarak
  // normal akıştaki bu çubuğun üzerine boyanıyor; bu yüzden üst çubuk açıkça
  // bir kat yukarı alınır (aksi halde sil/kapat butonları tıklanamıyordu).
  top: { paddingHorizontal: 12, gap: 10, zIndex: 2 },
  progress: { flexDirection: 'row', gap: 4, paddingTop: 6 },
  segmentTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.28)',
    overflow: 'hidden',
  },
  segmentFill: { height: '100%', borderRadius: 2 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  headerText: { flex: 1, gap: 1 },
  prevZone: { position: 'absolute', left: 0, bottom: 110, width: '32%' },
  nextZone: { position: 'absolute', right: 0, bottom: 110, width: '68%' },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, gap: 12 },
  captionWrap: {
    alignSelf: 'center',
    backgroundColor: 'rgba(9,14,28,0.55)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    maxWidth: '92%',
  },
  ownerBar: { gap: 10 },
  viewerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(9,14,28,0.5)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  hintRow: { flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: 'center' },
  storyMenu: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(16,22,38,0.98)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 15,
    minHeight: 50,
  },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255,255,255,0.14)',
    marginHorizontal: 16,
  },
  menuCancel: { alignItems: 'center', paddingVertical: 15 },
});
