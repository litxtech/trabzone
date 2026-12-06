import Ionicons from '@expo/vector-icons/Ionicons';
import { useEvent } from 'expo';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from '@/utils/router';
import { VideoView, useVideoPlayer } from 'expo-video';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { FadeIn, FadeOut, runOnJS } from 'react-native-reanimated';

import { ActionSheet, AppImage, AppText, Avatar } from '@/components/ui';
import { useToggleFollow } from '@/features/profile/hooks/use-follow';
import { useIsAdmin } from '@/features/profile/hooks/use-my-profile';
import { useCanModerate } from '@/features/moderation/hooks/use-moderation';
import { ModerationSheet } from '@/features/moderation/components/ModerationSheet';
import type { ModerationTarget } from '@/features/moderation/types';
import { useBlockUser } from '@/features/profile/hooks/use-profile-mutations';
import { mediaPublicUrl } from '@/features/profile/services/media-service';
import { FounderBadge } from '@/features/founder/FounderBadge';
import { SupporterBadge } from '@/features/subscription/SupporterBadge';

import { useReportSheet } from '@/features/safety/components/ReportSheetProvider';
import { reelShareLink, liveNewsShareLink, shareSnippet } from '@/features/share/links';
import { didShare, shareContent } from '@/features/share/share-action';
import { openInAppShare } from '@/features/share/in-app/share-store';
import { perf } from '@/perf';
import { haptics } from '@/utils/haptics';
import { afterSheetDismiss } from '@/utils/sheet';

import {
  useDeleteReel,
  useShareReel,
  useToggleReelLike,
  useToggleReelSave,
} from '../hooks/use-reels';
import { reelUrl, type Reel } from '../services/reels-service';
import { ReelLikersSheet } from './ReelLikersSheet';
import { formatCount } from '../utils/format';
import { ViewCount } from '@/features/views/components/ViewCount';
import { ContentStatsSheet } from '@/features/views/components/ContentStatsSheet';
import { useContentViewRegistration, useViewSettings } from '@/features/views/use-content-views';
import { VerifiedBadge } from '@/components/ui/VerifiedBadge';

/** Aktif reel'in otomatik tekrar hakkı: bu tur sayısından sonra video
    son karede durur (native sonsuz döngü kullanılmıyor — trafik/decode
    israfını önler). Yeniden aktifleşme veya dokunma sayacı sıfırlar. */
const MAX_REEL_LOOPS = 3;

/** `m:ss` biçiminde süre etiketi (sürükleme önizlemesi için). */
function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

type Props = {
  reel: Reel;
  active: boolean;
  muted: boolean;
  height: number;
  /** Cihazin alt guvenli alan boslugu (tam ekran goruntuleyici icin). */
  bottomInset?: number;
  onOpenComments: (reel: Reel) => void;
  onEdit: (reel: Reel) => void;
  onDeleted?: (reelId: string) => void;
};

/* expo-video oynatıcısı zorunlu (imperative) bir yerel nesnedir; bu
   bileşende seek/gesture geri çağrılarıyla kullanılır. */
/* eslint-disable react-hooks/immutability, react-hooks/refs */

/**
 * İnce video ilerleme çubuğu + sürükleme (scrub).
 *
 * Veri kaynağı oynatıcının gerçek `timeUpdate` olayıdır — tahmini animasyon
 * yoktur. Dokunma (tap) ve yatay sürükleme (pan) `Gesture.Race` ile
 * birleştirilir: dikey hareket başladığında gesture başarısız olur, Reels
 * dikey kaydırması çubuk üzerinden başlasa bile bozulmaz. Yatay pan
 * aktifleşince ebeveyn sekme-swipe gesture'ı kazanamaz (alt handler
 * öncelikli); bu da ilerleme çubuğuna gesture önceliği verir.
 */
function ReelProgressBar({
  player,
  bottom,
}: {
  player: ReturnType<typeof useVideoPlayer>;
  bottom: number;
}) {
  // `timeUpdate` aboneliği burada tutulur: 5 Hz'lik yeniden render yalnızca
  // bu küçük çubuğu etkiler; ReelItem'ın tamamı (video + overlay) her olayda
  // yeniden render olsaydı kaydırma sırasında titreme oluşuyordu.
  const status = useEvent(player, 'statusChange', { status: player.status }).status;
  const { currentTime: position, bufferedPosition: buffered } = useEvent(player, 'timeUpdate', {
    currentTime: player.currentTime,
    currentLiveTimestamp: player.currentLiveTimestamp,
    currentOffsetFromLive: player.currentOffsetFromLive,
    bufferedPosition: player.bufferedPosition,
  });
  const duration = status === 'readyToPlay' ? player.duration : 0;
  const [trackW, setTrackW] = useState(0);
  const [dragFrac, setDragFrac] = useState<number | null>(null);
  const lastSeekAt = useRef(0);

  const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
  const frac = dragFrac ?? (duration > 0 ? clamp01(position / duration) : 0);
  const bufferFrac = duration > 0 ? clamp01(buffered / duration) : 0;

  const seek = useCallback(
    (fraction: number, force: boolean) => {
      if (duration <= 0) {
        return;
      }
      // Sürükleme sırasında ardışık seek isteklerini seyrelt (~11/sn).
      const now = Date.now();
      if (!force && now - lastSeekAt.current < 90) {
        return;
      }
      lastSeekAt.current = now;
      player.currentTime = clamp01(fraction) * duration;
    },
    [duration, player],
  );

  const scrub = useCallback(
    (x: number, force: boolean) => {
      if (trackW <= 0) {
        return;
      }
      const next = clamp01(x / trackW);
      setDragFrac(next);
      seek(next, force);
    },
    [trackW, seek],
  );
  const scrubEnd = useCallback(() => setDragFrac(null), []);

  const gesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Pan()
          .activeOffsetX([-4, 4])
          .failOffsetY([-14, 14])
          .onUpdate((e) => runOnJS(scrub)(e.x, false))
          .onEnd((e) => runOnJS(scrub)(e.x, true))
          .onFinalize(() => runOnJS(scrubEnd)()),
        Gesture.Tap().onEnd((e) => runOnJS(scrub)(e.x, true)),
      ),
    [scrub, scrubEnd],
  );

  const dragTime = dragFrac !== null ? dragFrac * duration : null;

  return (
    <View style={[styles.progressWrap, { bottom }]} pointerEvents="box-none">
      {dragTime !== null ? (
        <View style={styles.progressTime} pointerEvents="none">
          <AppText variant="caption" color="#FFFFFF">
            {formatTime(dragTime)} / {formatTime(duration)}
          </AppText>
        </View>
      ) : null}
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          style={styles.progressTouch}
          accessibilityRole="adjustable"
          accessibilityLabel="Video konumu"
          onLayout={(event) => setTrackW(event.nativeEvent.layout.width)}
        >
          <View style={styles.progressTrack}>
            <View
              style={[styles.progressBuffer, { width: `${bufferFrac * 100}%` }]}
            />
            <View style={[styles.progressFill, { width: `${frac * 100}%` }]} />
          </View>
        </View>
      </GestureDetector>
    </View>
  );
}
/* eslint-enable react-hooks/immutability, react-hooks/refs */

function RailAction({
  icon,
  activeIcon,
  label,
  active,
  tone = 'light',
  onPress,
  onLongPress,
  longPressLabel,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  activeIcon?: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  active?: boolean;
  tone?: 'light' | 'like';
  onPress: () => void;
  onLongPress?: () => void;
  longPressLabel?: string;
}) {
  const color = tone === 'like' && active ? '#FF4D67' : '#FFFFFF';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={longPressLabel}
      accessibilityState={{ selected: Boolean(active) }}
      hitSlop={8}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={280}
      style={({ pressed }) => [styles.railAction, { opacity: pressed ? 0.6 : 1 }]}
    >
      <Ionicons name={active && activeIcon ? activeIcon : icon} size={29} color={color} />
      <AppText variant="caption" color="#FFFFFF" style={styles.railLabel}>
        {label}
      </AppText>
    </Pressable>
  );
}

export const ReelItem = memo(function ReelItem({
  reel,
  active,
  muted,
  height,
  bottomInset = 0,
  onOpenComments,
  onEdit,
  onDeleted,
}: Props) {
  const router = useRouter();
  const { openReport } = useReportSheet();

  const videoUri = reelUrl(reel.video_path, reel.storage_bucket ?? 'reels');
  const posterUri = reelUrl(reel.cover_path, reel.storage_bucket ?? 'reels');
  const fullName =
    `${reel.author_first_name ?? ''} ${reel.author_last_name ?? ''}`.trim() || reel.author_username;
  const avatarUri = mediaPublicUrl('avatar', reel.author_avatar_path);

  const player = useVideoPlayer(videoUri, (instance) => {
    // Native sonsuz döngü yerine elle sayımlı tekrar: trafik/decode
    // israfını önlemek için video MAX_REEL_LOOPS tur sonra durur.
    instance.loop = false;
    instance.muted = true;
    // Android'de ExoPlayer varsayilan 20sn ileri tampon ayirir; arka arkaya
    // acilan oynaticilarda bu bellek/bant israfidir. Kisa Reels videolari icin
    // 4sn + 16MB yeterli, ilk kare daha hizli gelir.
    if (perf.reelBuffer) {
      instance.bufferOptions = perf.reelBuffer;
    }
    // İlerleme çubuğunun gerçek zamanla akması için zaman güncelleme aralığı.
    instance.timeUpdateEventInterval = 0.2;
  });
  const status = useEvent(player, 'statusChange', { status: player.status }).status;
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });

  // Tekrar sayacı: video MAX_REEL_LOOPS kez oynar, sonra son karede
  // duraklatılmış kalır — sayaç dolunca dokunma/aktifleşme baştan oynatır.
  const loopsDone = useRef(0);
  useEffect(() => {
    const sub = player.addListener('playToEnd', () => {
      loopsDone.current += 1;
      if (loopsDone.current < MAX_REEL_LOOPS) {
        try {
          player.replay();
        } catch {
          // Oynatıcı serbest bırakılmış olabilir.
        }
      }
    });
    return () => sub.remove();
  }, [player]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [modTarget, setModTarget] = useState<ModerationTarget | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [likersOpen, setLikersOpen] = useState(false);
  // Basılı tutarak 2x oynatma durumu; uzun basış bırakılınca dokunmanın
  // play/pause'a dönüşmesini engelleyen bayrak.
  const [speeding, setSpeeding] = useState(false);
  const suppressTapRef = useRef(false);
  // Keşfet görüntüleyicisiyle aynı kural: açıklama 2 satır + "… devamı";
  // yazar bloğu uzun açıklamayla yukarı kaymaz, dokununca yerinde açılır.
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [captionTruncated, setCaptionTruncated] = useState(false);
  const [following, setFollowing] = useState(reel.following_author);
  const isAdmin = useIsAdmin();
  const canModerate = useCanModerate();

  // Tekil görüntüleme yalnızca video gerçekten oynarken ve yönetici eşiği
  // kadar (varsayılan 2 sn) kesintisiz oynatıldığında kaydedilir. Duraklatma,
  // sekme değişimi veya arka plan zamanlayıcıyı iptal eder.
  const viewSettings = useViewSettings();
  useContentViewRegistration({
    type: 'reel',
    id: reel.id,
    surface: 'reels',
    enabled: active && isPlaying,
    delayMs: viewSettings.video_min_play_ms,
  });

  const toggleFollow = useToggleFollow();
  const toggleLike = useToggleReelLike();
  const toggleSave = useToggleReelSave();
  const share = useShareReel();
  const remove = useDeleteReel();
  const blockAuthor = useBlockUser();

  const confirmBlockAuthor = () => {
    Alert.alert(
      'Kullanıcıyı engelle',
      `@${reel.author_username} engellenecek. İçeriklerini artık göremez, sana ulaşamaz.`,
      [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Engelle',
          style: 'destructive',
          onPress: () =>
            blockAuthor.mutate(reel.author_id, {
              onSuccess: () => haptics.success(),
              onError: (error) => Alert.alert('Engellenemedi', error.message),
            }),
        },
      ],
    );
  };

  useEffect(() => {
    // Yalnızca görünen video ses çıkarır: aktif olmayan öğeler (bitişik
    // reel'ler, sekme odakta değilken monte kalanlar) player seviyesinde
    // susturulur; aktif öğe kullanıcının ses tercihini izler. Böylece
    // Reels'e girmeden/odak dışında hiçbir oynatıcı ses veremez.
    // eslint-disable-next-line react-hooks/immutability
    player.muted = !active || muted;
  }, [muted, active, player]);

  // eslint-disable-next-line react-hooks/immutability
  useEffect(() => {
    if (!active) {
      player.pause();
      // Sekme/video değişiminde 2x durumu taşınmaz.
      // eslint-disable-next-line react-hooks/immutability
      player.playbackRate = 1;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSpeeding(false);
      return;
    }
    // Sayaç dolmuşken yeniden aktifleşme (kaydırıp dönme, dokunma)
    // son kareden devam etmek yerine temiz baştan başlar.
    if (loopsDone.current >= MAX_REEL_LOOPS) {
      loopsDone.current = 0;
      player.replay();
      return;
    }
    // Durumdan bağımsız play() çağrısı: oynatıcı hazır olur olmaz başlar,
    // readyToPlay olayını bekleme turu ortadan kalkar. status bağımlılığı
    // hazır olunca ikinci bir play() daha atar (idempotent, garanti).
    player.play();
  }, [active, player, status]);

  // Bilesen sokuldugunde (sekme degisimi, geri donus) ses kesin olarak durur;
  // expo-video oynaticisi kendi basina arka planda calmaya devam etmesin.
  useEffect(
    () => () => {
      player.pause();
      player.playbackRate = 1;
    },
    [player],
  );

  /**
   * Basılı tutma 2x: yalnızca oynatılan videoda devreye girer; duraklatılmış
   * videoda long-press yalnızca tap'i yutar (yanlışlıkla oynatma başlamaz).
   */
  // expo-video oynatıcısı zorunlu (imperative) bir yerel nesnedir.
  /* eslint-disable react-hooks/immutability */
  const onHoldSpeedStart = useCallback(() => {
    suppressTapRef.current = true;
    if (!isPlaying) {
      return;
    }
    haptics.tap();
    player.playbackRate = 2;
    setSpeeding(true);
  }, [isPlaying, player]);

  const onHoldSpeedEnd = useCallback(() => {
    if (speeding) {
      player.playbackRate = 1;
      setSpeeding(false);
    }
  }, [player, speeding]);
  /* eslint-enable react-hooks/immutability */

  const openProfile = useCallback(() => {
    router.push(`/profile/${reel.author_username}` as never);
  }, [reel.author_username, router]);

  const onLike = useCallback(() => {
    haptics.tap();
    toggleLike.mutate(reel.id);
  }, [reel.id, toggleLike]);

  const onSave = useCallback(() => {
    haptics.tap();
    toggleSave.mutate(reel.id);
  }, [reel.id, toggleSave]);

  const onShare = useCallback(async () => {
    haptics.tap();
    const link = reel.live_news_id
      ? liveNewsShareLink(reel.live_news_id)
      : reelShareLink(reel.id);
    const caption = shareSnippet(reel.caption);
    const outcome = await shareContent({
      title: `${fullName} · Trabzone Reels`,
      message: `${fullName} (@${reel.author_username}) Trabzone Reels'te bir video paylaştı.${
        caption ? `\n\n${caption}` : ''
      }\n\n${link}`,
      url: link,
    });
    // Paylaşım sayacı yalnızca paylaşım/kopyalama tamamlandığında artar.
    if (didShare(outcome)) {
      share.mutate(reel.id);
    }
  }, [fullName, reel.author_username, reel.caption, reel.id, reel.live_news_id, share]);

  const confirmDelete = useCallback(() => {
    Alert.alert('Reels videosunu sil', 'Video kalıcı olarak silinecek. Emin misin?', [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: () =>
          remove.mutate(reel.id, {
            onSuccess: () => onDeleted?.(reel.id),
            onError: (error) => Alert.alert('Silinemedi', error.message),
          }),
      },
    ]);
  }, [onDeleted, reel.id, remove]);

  const onToggleFollow = useCallback(() => {
    const next = !following;
    setFollowing(next);
    haptics.selection();
    toggleFollow.mutate(
      { userId: reel.author_id, follow: next },
      {
        onError: () => setFollowing(!next),
      },
    );
  }, [following, reel.author_id, toggleFollow]);

  const retry = useCallback(() => {
    if (!videoUri) {
      return;
    }
    void player
      .replaceAsync(videoUri)
      .then(() => {
        if (active) {
          player.play();
        }
      })
      .catch(() => undefined);
  }, [active, player, videoUri]);

  const audioLabel = reel.audio_title || `Orijinal ses · @${reel.author_username}`;
  const showPoster = !posterUri || status !== 'readyToPlay';

  return (
    <View style={[styles.root, { height }]}>
      {videoUri ? (
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          // 'cover' videoyu ekranı doldurmak için kırpıyordu; 'contain' tüm
          // kareyi gösterir, kenarlarda siyah bant kalır (arka plan zaten siyah).
          contentFit="contain"
          nativeControls={false}
          allowsPictureInPicture={false}
          // Drawer/sekme kapsayicisi donusum uyguladigi icin SurfaceView bazi
          // Android cihazlarda siyah kaliyordu: ses vardi, goruntu yoktu.
          surfaceType="textureView"
        />
      ) : null}

      {posterUri && showPoster ? (
        <AppImage
          source={{ uri: posterUri }}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          recycleKey={reel.id}
        />
      ) : !posterUri && showPoster ? (
        <LinearGradient
          colors={['#111A2E', '#0A0F1C', '#050810']}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? 'Videoyu duraklat' : 'Videoyu oynat'}
        onPressIn={() => {
          suppressTapRef.current = false;
        }}
        onPress={() => {
          // Uzun basışın (2x) ardından gelen tap play/pause'a dönüşmesin.
          if (suppressTapRef.current) {
            suppressTapRef.current = false;
            return;
          }
          haptics.tap();
          if (isPlaying) {
            player.pause();
          } else if (loopsDone.current >= MAX_REEL_LOOPS) {
            // Tekrar hakkı dolmuş video son karede durur: dokunma
            // kaldığı yerden değil baştan oynatır.
            loopsDone.current = 0;
            player.replay();
          } else {
            player.play();
          }
        }}
        onLongPress={onHoldSpeedStart}
        delayLongPress={320}
        onPressOut={onHoldSpeedEnd}
        style={StyleSheet.absoluteFill}
      />

      <LinearGradient
        pointerEvents="none"
        colors={[
          'rgba(3,6,14,0.55)',
          'rgba(3,6,14,0.05)',
          'rgba(3,6,14,0.10)',
          'rgba(3,6,14,0.92)',
        ]}
        locations={[0, 0.22, 0.55, 1]}
        style={StyleSheet.absoluteFill}
      />

      {status === 'loading' || status === 'idle' ? (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color="rgba(255,255,255,0.9)" />
        </View>
      ) : null}

      {status === 'error' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Videoyu yeniden yükle"
          onPress={retry}
          style={styles.errorBox}
        >
          <Ionicons name="refresh" size={20} color="#FFFFFF" />
          <AppText variant="caption" color="#FFFFFF">
            Video yüklenemedi · Tekrar dene
          </AppText>
        </Pressable>
      ) : null}

      {!isPlaying && status === 'readyToPlay' ? (
        <View style={styles.pausedIcon} pointerEvents="none">
          <Ionicons name="play" size={42} color="rgba(255,255,255,0.92)" />
        </View>
      ) : null}

      {/* Basılı tutma 2x göstergesi: küçük, sağ üstte, video içeriğini
          kapatmaz. */}
      <View style={styles.speedBadgeWrap} pointerEvents="none">
        {speeding ? (
          <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(140)}
            style={styles.speedBadge}
          >
            <Ionicons name="play-forward" size={12} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF" style={styles.speedBadgeText}>
              2x
            </AppText>
          </Animated.View>
        ) : null}
      </View>

      <View style={[styles.bottom, { bottom: 22 + bottomInset }]} pointerEvents="box-none">
        {reel.live_news ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Anlık gelişmeyi aç"
            onPress={() => {
              haptics.tap();
              router.push(`/anlik-haber/${reel.live_news!.post_id}` as never);
            }}
            style={({ pressed }) => [styles.liveBadge, { opacity: pressed ? 0.75 : 1 }]}
          >
            <Ionicons name="radio-outline" size={11} color="#FFFFFF" />
            <AppText variant="caption" color="#FFFFFF" numberOfLines={1}>
              {reel.live_news.verification_status === 'verified'
                ? 'Doğrulanmış Anlık Gelişme'
                : reel.live_news.verification_status === 'corrected'
                  ? 'Düzeltilmiş Anlık Gelişme'
                  : 'Vatandaş Paylaşımı'}
              {reel.live_news.district ? ` · ${reel.live_news.district}` : ''}
            </AppText>
            <Ionicons name="chevron-forward" size={12} color="#FFFFFF" />
          </Pressable>
        ) : null}
        <View style={styles.authorRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${fullName} profilini aç`}
            onPress={openProfile}
            style={styles.authorPress}
          >
            <Avatar
              uri={avatarUri}
              name={fullName}
              size={36}
              borderColor="#FFFFFF"
              ring
              recycleKey={reel.author_id}
            />
            <View style={styles.authorText}>
              <View style={styles.nameRow}>
                <AppText variant="bodyStrong" color="#FFFFFF" numberOfLines={1} style={styles.name}>
                  {reel.author_username}
                </AppText>
                {reel.author_is_verified ? (
                  <VerifiedBadge name="checkmark-circle" size={14} color="#7AA2FF" />
                ) : null}
                {reel.author_is_founder ? (
                  <FounderBadge
                    size={14}
                    username={reel.author_username}
                    displayName={reel.author_username}
                  />
                ) : null}
                {reel.author_is_supporter ? <SupporterBadge size={14} /> : null}
              </View>
              <AppText variant="caption" color="rgba(255,255,255,0.72)" numberOfLines={1}>
                {fullName}
              </AppText>
              {reel.location_label ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${reel.location_label} konumundaki paylaşımları aç`}
                  onPress={
                    reel.location
                      ? () => {
                          haptics.tap();
                          router.push(
                            `/location/${reel.location!.kind}/${reel.location!.id}` as never,
                          );
                        }
                      : undefined
                  }
                  style={({ pressed }) => [
                    styles.locationRow,
                    { opacity: pressed ? 0.7 : 1 },
                  ]}
                >
                  <Ionicons name="location" size={11} color="rgba(255,255,255,0.8)" />
                  <AppText variant="caption" color="rgba(255,255,255,0.8)" numberOfLines={1}>
                    {reel.location_label}
                    {reel.location_precise === false ? ' · zone approx.' : ''}
                  </AppText>
                  {reel.location ? (
                    <Ionicons name="chevron-forward" size={10} color="rgba(255,255,255,0.5)" />
                  ) : null}
                </Pressable>
              ) : null}
            </View>
          </Pressable>

          {!reel.is_mine ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={following ? 'Bağlantıyı kaldır' : 'Bağlantı kur'}
              onPress={onToggleFollow}
              style={({ pressed }) => [
                styles.follow,
                {
                  borderColor: following ? 'rgba(255,255,255,0.45)' : '#FFFFFF',
                  backgroundColor: following ? 'rgba(255,255,255,0.12)' : '#FFFFFF',
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <AppText
                variant="caption"
                color={following ? '#FFFFFF' : '#0B1020'}
                style={styles.followLabel}
              >
                {following ? 'Bağlantı kuruldu' : 'Bağlantı kur'}
              </AppText>
            </Pressable>
          ) : null}
        </View>

        {reel.caption ? (
          <View pointerEvents="box-none">
            {/* Kırpılma ölçümü: aynı stil/genişlikle gizli çizilir. */}
            {!captionExpanded ? (
              <AppText
                variant="body"
                style={[styles.caption, styles.captionMeasure]}
                pointerEvents="none"
                onTextLayout={(event) =>
                  setCaptionTruncated(event.nativeEvent.lines.length > 2)
                }
              >
                {reel.caption}
              </AppText>
            ) : null}
            {captionExpanded ? (
              <ScrollView
                style={{ maxHeight: Math.min(height * 0.45, 340) }}
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
              >
                <AppText variant="body" color="#FFFFFF" style={styles.caption}>
                  {reel.caption}
                </AppText>
              </ScrollView>
            ) : (
              <View pointerEvents="none">
                <AppText variant="body" color="#FFFFFF" numberOfLines={2} style={styles.caption}>
                  {reel.caption}
                </AppText>
              </View>
            )}
            {!captionExpanded && captionTruncated ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Açıklamanın devamını göster"
                onPress={() => setCaptionExpanded(true)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              >
                <AppText
                  variant="caption"
                  color="rgba(255,255,255,0.75)"
                  style={styles.captionMore}
                >
                  … devamı
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Metin ve ses satırı tıklamayı yutmaz: videonun üstüne dokununca
            duraklatma çalışmaya devam eder. */}
        <View pointerEvents="none" style={styles.audioRow}>
          <View style={styles.audioIcon}>
            <Ionicons name="musical-notes" size={13} color="#FFFFFF" />
          </View>
          <AppText
            variant="caption"
            color="rgba(255,255,255,0.9)"
            numberOfLines={1}
            style={styles.audio}
          >
            {audioLabel}
          </AppText>
        </View>

        {/* Tekil görüntüleme sayacı mevcut kontrol düzenini bozmadan,
            etkileşim eklemeyen küçük bir satırda gösterilir. */}
        <View pointerEvents="none" style={styles.viewMeta}>
          <ViewCount
            type="reel"
            id={reel.id}
            initial={reel.view_count}
            color="rgba(255,255,255,0.86)"
          />
        </View>
      </View>

      <View style={[styles.rail, { bottom: 26 + bottomInset }]} pointerEvents="box-none">
        <RailAction
          icon="heart-outline"
          activeIcon="heart"
          label={formatCount(reel.like_count)}
          active={reel.liked}
          tone="like"
          onPress={onLike}
          onLongPress={() => {
            haptics.tap();
            setLikersOpen(true);
          }}
          longPressLabel="Beğenenleri gör"
        />
        <RailAction
          icon="chatbubble-outline"
          label={formatCount(reel.comment_count)}
          onPress={() => onOpenComments(reel)}
        />
        <RailAction
          icon="bookmark-outline"
          activeIcon="bookmark"
          label={formatCount(reel.save_count)}
          active={reel.saved}
          onPress={onSave}
        />
        {/* Dışarıya paylaşım: telefonun yerel paylaşım penceresi (değişmedi). */}
        <RailAction
          icon="share-social-outline"
          label="Paylaş"
          onPress={() => void onShare()}
        />
        {/* Uygulama içi paylaşım: hikâye/mesaj paneli. */}
        <RailAction
          icon="paper-plane-outline"
          label="Gönder"
          onPress={() => {
            haptics.tap();
            openInAppShare({ kind: 'reel', reel });
          }}
        />
        <RailAction
          icon="ellipsis-horizontal"
          label="Daha fazla"
          onPress={() => setMenuOpen(true)}
        />
      </View>

      {/* İnce ilerleme çubuğu: yüzen tab kapsülünün hemen üstünde, video
          alt kısmında. */}
      <ReelProgressBar player={player} bottom={8 + bottomInset} />

      <ActionSheet
        visible={menuOpen}
        title="Reels"
        items={[
          ...(reel.is_mine
            ? reel.live_news_id
              ? [
                  {
                    key: 'live-edit',
                    label: 'Anlık gelişmeyi düzenle',
                    icon: 'radio-outline' as const,
                    description: 'Aynı içerik; ayrı video yüklemeden',
                  },
                  {
                    key: 'stats',
                    label: 'Video istatistikleri',
                    icon: 'eye-outline' as const,
                    description: 'Tekil görüntüleme ve etkileşim özeti',
                  },
                ]
              : [
                  { key: 'edit', label: 'Açıklamayı düzenle', icon: 'create-outline' as const },
                  {
                    key: 'stats',
                    label: 'Video istatistikleri',
                    icon: 'eye-outline' as const,
                    description: 'Tekil görüntüleme ve etkileşim özeti',
                  },
                  {
                    key: 'delete',
                    label: 'Videoyu sil',
                    icon: 'trash-outline' as const,
                    destructive: true,
                  },
                ]
            : [
                ...(isAdmin
                  ? [
                      {
                        key: 'stats',
                        label: 'Video istatistikleri',
                        icon: 'eye-outline' as const,
                        description: 'Tekil görüntüleme ve görüntüleyenler',
                      },
                    ]
                  : []),
                { key: 'profile', label: 'Profili görüntüle', icon: 'person-outline' as const },
                ...(canModerate
                  ? [
                      {
                        key: 'moderate',
                        label: 'Moderasyon',
                        icon: 'shield-half-outline' as const,
                        description: 'İçerik kaldırma ve hesap yaptırımı',
                      },
                    ]
                  : []),
                {
                  key: 'block',
                  label: 'Kullanıcıyı engelle',
                  icon: 'ban-outline' as const,
                  destructive: true,
                },
                {
                  key: 'report',
                  label: 'Videoyu şikâyet et',
                  icon: 'flag-outline' as const,
                  destructive: true,
                },
              ]),
          { key: 'share', label: 'Bağlantıyı paylaş', icon: 'share-social-outline' as const },
        ]}
        onClose={() => setMenuOpen(false)}
        onSelect={(key) => {
          setMenuOpen(false);
          if (key === 'live-edit' && reel.live_news_id) {
            router.push(`/compose/live-news?postId=${reel.live_news_id}` as never);
          } else if (key === 'edit') {
            onEdit(reel);
          } else if (key === 'stats') {
            afterSheetDismiss(() => setStatsOpen(true));
          } else if (key === 'delete') {
            confirmDelete();
          } else if (key === 'profile') {
            openProfile();
          } else if (key === 'moderate') {
            afterSheetDismiss(() =>
              setModTarget({
                kind: 'reel',
                id: reel.id,
                label: reel.caption || 'Reels videosu',
                ownerId: reel.author_id,
                ownerName: reel.author_username ? `@${reel.author_username}` : null,
              }),
            );
          } else if (key === 'block') {
            confirmBlockAuthor();
          } else if (key === 'report') {
            afterSheetDismiss(() =>
              openReport({
                targetType: 'reel',
                targetId: reel.id,
                targetUserId: reel.author_id,
                targetLabel: reel.caption || 'Reels videosu',
              }),
            );
          } else if (key === 'share') {
            void onShare();
          }
        }}
      />

      {reel.is_mine || isAdmin ? (
        <ContentStatsSheet
          visible={statsOpen}
          onClose={() => setStatsOpen(false)}
          type="reel"
          id={reel.id}
          title={reel.caption || 'Reels videosu'}
        />
      ) : null}

      <ReelLikersSheet
        reelId={reel.id}
        visible={likersOpen}
        onClose={() => setLikersOpen(false)}
      />

      <ModerationSheet target={modTarget} onClose={() => setModTarget(null)} />
    </View>
  );
});

const styles = StyleSheet.create({
  root: { width: '100%', backgroundColor: '#000000', overflow: 'hidden' },
  loading: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBox: {
    position: 'absolute',
    alignSelf: 'center',
    top: '44%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(9,14,28,0.72)',
  },
  pausedIcon: {
    position: 'absolute',
    alignSelf: 'center',
    top: '44%',
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: 'rgba(9,14,28,0.42)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bottom: {
    position: 'absolute',
    left: 16,
    right: 92,
    bottom: 22,
    gap: 10,
  },
  liveBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(47,107,255,0.86)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  authorPress: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 1 },
  authorText: { flexShrink: 1, gap: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { flexShrink: 1 },
  follow: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1.2,
    minHeight: 32,
    justifyContent: 'center',
  },
  followLabel: { fontSize: 12, fontWeight: '700' },
  caption: { lineHeight: 21, textShadowColor: 'rgba(0,0,0,0.35)', textShadowRadius: 6 },
  // Kırpılma ölçümü: aynı tipografi/genişlikle gizli çizilir, resimlenmez.
  captionMeasure: { position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 },
  captionMore: { marginTop: 2 },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: 3, marginTop: 2 },
  audioRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  viewMeta: { marginTop: -2 },
  audioIcon: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  audio: { flex: 1 },
  rail: {
    position: 'absolute',
    right: 10,
    bottom: 26,
    alignItems: 'center',
    gap: 17,
  },
  railAction: { alignItems: 'center', gap: 3, minWidth: 52 },
  railLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.4)',
    textShadowRadius: 4,
  },
  // ——— İlerleme çubuğu ———
  progressWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'stretch',
  },
  progressTime: {
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(9,14,28,0.62)',
    marginBottom: 8,
  },
  // İnce görünümlü çizginin dokunma alanını genişleten sarmal.
  progressTouch: { paddingHorizontal: 0, paddingVertical: 10, justifyContent: 'center' },
  progressTrack: {
    height: 2.5,
    backgroundColor: 'rgba(255,255,255,0.24)',
    overflow: 'hidden',
  },
  progressBuffer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.30)',
  },
  progressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
  },
  // ——— 2x göstergesi ———
  speedBadgeWrap: {
    position: 'absolute',
    top: '18%',
    right: 14,
    alignItems: 'flex-end',
  },
  speedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(9,14,28,0.62)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  speedBadgeText: { fontWeight: '800' },
});
