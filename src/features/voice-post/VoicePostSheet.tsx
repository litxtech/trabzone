import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import ReAnimated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Button, ScreenHeader } from '@/components/ui';
import { useCreatePost } from '@/features/feed/hooks/use-feed';
import { uploadMedia } from '@/features/media/media-service';
import { formatAudioDuration } from '@/features/messaging/voice/voice-utils';
import { useKeyboard, useKeyboardBottomInset } from '@/providers/keyboard';
import { useSession } from '@/stores/auth-store';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { toMessage } from '@/utils/error-message';

import { useVoicePostPlayer } from './player';
import { useVoicePostRecorder, VOICE_POST_MAX_SECONDS } from './recorder';

const MAX_BODY = 4000;

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Mikrofon çevresindeki sakin nabız halkaları (kayıt öncesi). */
function MicPulse({ color }: { color: string }) {
  const reduceMotion = useReduceMotion();
  const [pulse] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (reduceMotion) {
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 2400, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 0, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, reduceMotion]);

  return (
    <View style={styles.pulseWrap} pointerEvents="none">
      {[0, 1, 2].map((index) => {
        const scale = pulse.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 2.1 + index * 0.4],
        });
        const opacity = pulse.interpolate({
          inputRange: [0, 0.15, 1],
          outputRange: [0, 0.3 - index * 0.07, 0],
        });
        return (
          <Animated.View
            key={index}
            style={[
              styles.pulseRing,
              { borderColor: color, transform: [{ scale }], opacity },
            ]}
          />
        );
      })}
    </View>
  );
}

function LiveWaveform({ peaks, color, dim }: { peaks: number[]; color: string; dim: boolean }) {
  const bars = peaks.length > 0 ? peaks : new Array(56).fill(0.06);
  return (
    <View style={styles.waveRow}>
      {bars.map((peak, index) => (
        <View
          key={index}
          style={[
            styles.waveBar,
            {
              height: `${Math.round(10 + peak * 90)}%`,
              backgroundColor: color,
              opacity: dim ? 0.35 : 0.45 + peak * 0.55,
            },
          ]}
        />
      ))}
    </View>
  );
}

const PREVIEW_BARS = 48;

/** Kaydedilen sesin büyük önizleme oynatıcısı; akış kartıyla aynı çaları paylaşır. */
function PreviewVoicePlayer({
  mediaId,
  uri,
  peaks,
  durationMs,
}: {
  mediaId: string;
  uri: string;
  peaks: number[];
  durationMs: number;
}) {
  const { theme } = useTheme();
  const voice = useVoicePostPlayer();
  const accent = theme.colors.primary;

  const active = voice?.activeId === mediaId;
  const playing = active && Boolean(voice?.playing);
  const loading = active && Boolean(voice?.loading);
  const positionSec = active ? (voice?.positionSec ?? 0) : 0;
  const fileSec = durationMs / 1000;
  const totalSec = active && (voice?.durationSec ?? 0) > 0 ? voice.durationSec : fileSec;
  const progress = totalSec > 0 ? Math.min(1, positionSec / totalSec) : 0;

  const bars = useMemo(() => {
    const source =
      peaks.length > 0
        ? peaks
        : Array.from({ length: PREVIEW_BARS }, (_, i) => {
            const t = i / PREVIEW_BARS;
            return 0.25 + 0.55 * Math.abs(Math.sin(t * Math.PI * 3 + 0.6));
          });
    const out = new Array<number>(PREVIEW_BARS).fill(0);
    const per = source.length / PREVIEW_BARS;
    for (let i = 0; i < PREVIEW_BARS; i += 1) {
      const idx = Math.min(source.length - 1, Math.floor(i * per));
      out[i] = Math.min(1, Math.max(0.07, source[idx] ?? 0));
    }
    return out;
  }, [peaks]);

  const playedIndex = Math.floor(progress * bars.length);
  const trackW = useRef(0);

  const onToggle = useCallback(() => {
    voice?.toggle({ id: mediaId, uri });
  }, [mediaId, uri, voice]);

  const onSeek = useCallback(
    (x: number) => {
      if (!voice || !active || totalSec <= 0) {
        return;
      }
      const ratio = Math.min(1, Math.max(0, x / trackW.current));
      voice.seekTo(ratio * totalSec);
    },
    [active, totalSec, voice],
  );

  return (
    <View
      style={[
        styles.previewCard,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Duraklat' : 'Sesi dinle'}
        onPress={onToggle}
        style={({ pressed }) => [
          styles.previewPlayButton,
          { opacity: pressed ? 0.8 : 1 },
        ]}
      >
        <LinearGradient
          colors={theme.gradients.primary}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.previewPlayGradient}
        >
          {loading ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons
              name={playing ? 'pause' : 'play'}
              size={26}
              color="#FFFFFF"
              style={playing ? undefined : { marginLeft: 3 }}
            />
          )}
        </LinearGradient>
      </Pressable>

      <View style={styles.previewMiddle}>
        <Pressable
          accessibilityRole="adjustable"
          accessibilityLabel="Ses içinde sar"
          onLayout={(event) => {
            trackW.current = event.nativeEvent.layout.width;
          }}
          onPress={(event) => onSeek(event.nativeEvent.locationX)}
          style={styles.previewWaveArea}
        >
          <View style={styles.previewBars}>
            {bars.map((peak, index) => {
              const played = index < playedIndex;
              return (
                <View
                  key={index}
                  style={[
                    styles.previewBar,
                    {
                      height: `${Math.round(14 + peak * 86)}%`,
                      backgroundColor: played ? accent : theme.colors.borderStrong,
                      opacity: played ? 1 : 0.5,
                    },
                  ]}
                />
              );
            })}
          </View>
        </Pressable>
        <View style={styles.previewTimeRow}>
          <AppText variant="caption" color="textTertiary" style={styles.tabular}>
            {formatAudioDuration(active ? positionSec : 0)}
          </AppText>
          <AppText variant="caption" color="textTertiary" style={styles.tabular}>
            {formatAudioDuration(totalSec || fileSec)}
          </AppText>
        </View>
      </View>
    </View>
  );
}

/**
 * Sesli gönderi paneli — kayıt, önizleme ve paylaşım tek sayfada.
 * Route'ta tam ekran, composer'da sheet (pageSheet Modal) olarak kullanılır;
 * kendi güvenli alanını yönettiği için ikisinde de aynı görünür.
 */
export function VoicePostSheet({ onClose }: { onClose: () => void }) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { isVisible: keyboardVisible } = useKeyboard();
  const keyboardPad = useKeyboardBottomInset();
  const session = useSession();
  const recorder = useVoicePostRecorder();
  const createPost = useCreatePost();

  const [caption, setCaption] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [uploadRatio, setUploadRatio] = useState(0);
  const [uploadLabel, setUploadLabel] = useState<string | null>(null);

  const take = recorder.take;
  const recording = recorder.phase === 'recording';
  const paused = recorder.phase === 'paused';
  const active = recording || paused;

  // Panel kapanırsa açık kayıt güvenli kapatılır; tamamlanmış taslak
  // dosyası da temizlenir (yayınlandıysa take zaten null'lanmıştır).
  const recorderRef = useRef(recorder);
  useEffect(() => {
    recorderRef.current = recorder;
  });
  useEffect(
    () => () => {
      const current = recorderRef.current;
      if (current.phase !== 'idle') {
        void current.discard();
      } else if (current.take) {
        void current.clearTake();
      }
    },
    [],
  );

  const requestBack = useCallback(() => {
    if (active) {
      Alert.alert('Kaydı iptal et', 'Devam eden ses kaydı silinecek.', [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () => {
            void recorder.discard().then(onClose);
          },
        },
      ]);
      return;
    }
    if (take) {
      Alert.alert('Taslağı sil', 'Kaydedilen ses silinecek ve gönderi paylaşılmayacak.', [
        { text: 'Vazgeç', style: 'cancel' },
        {
          text: 'Sil',
          style: 'destructive',
          onPress: () => {
            void recorder.discard().then(onClose);
          },
        },
      ]);
      return;
    }
    onClose();
  }, [active, recorder, onClose, take]);

  const startRecording = useCallback(async () => {
    haptics.tap();
    const ok = await recorder.start();
    if (!ok) {
      Alert.alert(
        'Mikrofon izni gerekli',
        'Sesli gönderi oluşturmak için mikrofon iznini ayarlardan açmalısın.',
      );
    }
  }, [recorder]);

  const finishRecording = useCallback(async () => {
    haptics.tap();
    await recorder.finish();
  }, [recorder]);

  const publish = useCallback(async () => {
    if (!take || publishing) {
      return;
    }
    const userId = session?.user?.id;
    if (!userId) {
      Alert.alert('Oturum gerekli', 'Paylaşmak için tekrar giriş yapmalısın.');
      return;
    }
    setPublishing(true);
    setUploadRatio(0);
    setUploadLabel('Ses hazırlanıyor');
    try {
      const ext = take.mime.includes('webm') ? 'webm' : take.mime.includes('wav') ? 'wav' : 'm4a';
      const uploaded = await uploadMedia({
        bucket: 'posts',
        folder: userId,
        uri: take.uri,
        mime: take.mime,
        fileName: `voice-${Date.now()}.${ext}`,
        durationMs: take.durationMs,
        fileSize: take.size,
        onProgress: (_stage, ratio) => {
          setUploadRatio(ratio);
          setUploadLabel(ratio >= 1 ? 'Paylaşılıyor' : 'Ses yükleniyor');
        },
      });
      if (!uploaded.ok) {
        setPublishing(false);
        setUploadLabel(null);
        Alert.alert('Ses yüklenemedi', uploaded.error.message);
        return;
      }

      createPost.mutate(
        {
          body: caption.trim() || null,
          media: [
            {
              storage_path: uploaded.data.path,
              media_type: 'audio',
              duration_ms: take.durationMs,
              waveform: take.peaks.length > 0 ? take.peaks : null,
            },
          ],
          visibility: 'public',
          city: null,
        },
        {
          onSuccess: () => {
            haptics.success();
            setPublishing(false);
            // Yerel taslak dosyası artık sunucuda; önbellekteki kopyayı sil.
            void recorder.clearTake();
            onClose();
          },
          onError: (error) => {
            setPublishing(false);
            setUploadLabel(null);
            Alert.alert('Paylaşım başarısız', `${toMessage(error)}\n\nKayıtın hâlâ burada; tekrar deneyebilirsin.`);
          },
        },
      );
    } catch (error) {
      setPublishing(false);
      setUploadLabel(null);
      Alert.alert('Paylaşım başarısız', toMessage(error));
    }
  }, [caption, createPost, publishing, recorder, onClose, session, take]);

  const accent = theme.colors.primary;

  // Alt dock: duruma göre kayıt kontrolleri / yayınla / büyük mikrofon.
  const footerContent = active ? (
    <View style={styles.controls}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Kaydı sil"
        onPress={() => void recorder.discard()}
        style={({ pressed }) => [
          styles.controlButton,
          styles.controlDanger,
          { backgroundColor: theme.colors.dangerSoft, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Ionicons name="trash-outline" size={20} color={theme.colors.danger} />
        <AppText variant="label" color={theme.colors.danger}>
          Sil
        </AppText>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={paused ? 'Kayda devam et' : 'Kaydı duraklat'}
        onPress={recorder.togglePause}
        style={({ pressed }) => [
          styles.controlButton,
          styles.controlNeutral,
          {
            backgroundColor: theme.colors.surfaceMuted,
            opacity: pressed ? 0.7 : 1,
          },
        ]}
      >
        <Ionicons name={paused ? 'play' : 'pause'} size={20} color={theme.colors.text} />
        <AppText variant="label" color="text">
          {paused ? 'Devam' : 'Duraklat'}
        </AppText>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Kaydı tamamla"
        onPress={() => void finishRecording()}
        style={({ pressed }) => [
          styles.controlButton,
          styles.controlPrimary,
          { opacity: pressed ? 0.85 : 1 },
        ]}
      >
        <LinearGradient
          colors={theme.gradients.primary}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.controlGradient}
        >
          <Ionicons name="checkmark" size={20} color="#FFFFFF" />
          <AppText variant="label" color="#FFFFFF">
            Tamamla
          </AppText>
        </LinearGradient>
      </Pressable>
    </View>
  ) : take ? (
    <View style={styles.footerCol}>
      {publishing ? (
        <View style={styles.progressWrap}>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(uploadRatio * 100)}%`, backgroundColor: accent },
              ]}
            />
          </View>
          <AppText variant="caption" color="textSecondary" align="center">
            {uploadLabel ?? 'Yükleniyor'} %{Math.round(uploadRatio * 100)}
          </AppText>
        </View>
      ) : (
        <Button label="Sesli Gönderiyi Paylaş" onPress={() => void publish()} />
      )}
      {publishing ? (
        <ActivityIndicator size="small" color={accent} style={styles.publishSpinner} />
      ) : null}
    </View>
  ) : (
    <View style={styles.micDock}>
      <View style={styles.micWrap}>
        <MicPulse color={accent} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kaydı başlat"
          onPress={() => void startRecording()}
          disabled={publishing}
          style={({ pressed }) => [{ opacity: pressed ? 0.85 : 1 }]}
        >
          <LinearGradient
            colors={theme.gradients.primary}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.micButton}
          >
            <Ionicons name="mic" size={52} color="#FFFFFF" />
          </LinearGradient>
        </Pressable>
      </View>
      <AppText variant="caption" color="textTertiary" align="center">
        Başlamak için mikrofona dokun.
      </AppText>
    </View>
  );

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={requestBack}
    >
      <ReAnimated.View
        style={[
          styles.root,
          { backgroundColor: theme.colors.background, paddingTop: insets.top + 4 },
          keyboardPad,
        ]}
      >
        <View style={styles.grabber} />
        <ScreenHeader
          title={take ? 'Sesli Gönderini Hazırla' : 'Sesli Gönderi'}
          subtitle={active ? 'Ses kaydediliyor' : undefined}
          onBack={requestBack}
          right={
            active ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kaydı durdur ve sil"
                onPress={() => void recorder.discard()}
                style={({ pressed }) => [styles.headerAction, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="trash-outline" size={18} color={theme.colors.danger} />
              </Pressable>
            ) : undefined
          }
        />

        {active ? (
          <View style={styles.stage}>
            {/* Üst durum: REC + büyük süre */}
            <View style={styles.statusRow}>
              <View style={[styles.recDot, { backgroundColor: theme.colors.danger }]} />
              <AppText variant="overline" color={theme.colors.danger}>
                {paused ? 'DURAKLATILDI' : 'KAYIT'}
              </AppText>
              <AppText variant="h1" color="text" style={styles.timer}>
                {formatClock(recorder.durationMs)}
              </AppText>
            </View>

            {/* Canlı dalga biçimi */}
            <View
              style={[
                styles.waveCard,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: `${accent}26`,
                },
              ]}
            >
              <LiveWaveform
                peaks={recorder.livePeaks}
                color={accent}
                dim={paused}
              />
            </View>

            <AppText variant="caption" color="textTertiary" align="center">
              {formatAudioDuration(recorder.durationMs / 1000)} · en fazla{' '}
              {formatAudioDuration(VOICE_POST_MAX_SECONDS)} kayıt
            </AppText>
          </View>
        ) : take ? (
          <View style={styles.stage}>
            <View style={styles.previewPlayer}>
              <PreviewVoicePlayer
                mediaId={`draft-${recorder.takeId}`}
                uri={take.uri}
                peaks={take.peaks}
                durationMs={take.durationMs}
              />
              <AppText variant="caption" color="textTertiary" align="center" style={styles.previewMeta}>
                {formatAudioDuration(take.durationMs / 1000)}
                {take.size ? ` · ${(take.size / (1024 * 1024)).toFixed(1)} MB` : ''}
              </AppText>
            </View>

            <View style={styles.captionWrap}>
              <TextInput
                value={caption}
                onChangeText={(text) => setCaption(text.slice(0, MAX_BODY))}
                placeholder="Düşüncelerini anlat… (isteğe bağlı)"
                placeholderTextColor={theme.colors.textTertiary}
                multiline
                maxLength={MAX_BODY}
                style={[
                  styles.captionInput,
                  {
                    color: theme.colors.text,
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.border,
                  },
                ]}
              />
              <AppText variant="caption" color="textTertiary" align="right">
                {caption.length}/{MAX_BODY}
              </AppText>
            </View>

            <View style={styles.previewActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kaydı yeniden oluştur"
                disabled={publishing}
                onPress={() => {
                  haptics.tap();
                  void recorder.discard();
                }}
                style={({ pressed }) => [
                  styles.reRecordButton,
                  {
                    borderColor: theme.colors.border,
                    opacity: pressed || publishing ? 0.6 : 1,
                  },
                ]}
              >
                <Ionicons name="refresh" size={17} color={theme.colors.textSecondary} />
                <AppText variant="label" color="textSecondary">
                  Yeniden Kaydet
                </AppText>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.stageIdle}>
            {/* Canlı hero: gradient + nabız hissi veren cam mikrofon rozeti */}
            <LinearGradient
              colors={['#12275E', theme.colors.primaryDeep, theme.colors.primary, '#5B4BE8']}
              locations={[0, 0.45, 0.8, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.voiceHero}
            >
              <View style={[styles.voiceHeroOrb, styles.voiceHeroOrbA]} pointerEvents="none" />
              <View style={[styles.voiceHeroOrb, styles.voiceHeroOrbB]} pointerEvents="none" />

              <View style={styles.voiceHeroIcon}>
                <Ionicons name="mic" size={24} color="#FFFFFF" />
              </View>
              <AppText variant="h2" color="#FFFFFF" align="center">
                Sesini paylaş
              </AppText>
              <AppText
                variant="body"
                color="rgba(255,255,255,0.82)"
                align="center"
                style={styles.voiceHeroSub}
              >
                {'Düşüncelerini sesinle anlat,\nTrabzone\u2019da paylaş.'}
              </AppText>
              <View style={styles.voiceHeroChip}>
                <Ionicons name="time-outline" size={13} color="rgba(255,255,255,0.9)" />
                <AppText variant="caption" color="rgba(255,255,255,0.9)">
                  En fazla {formatAudioDuration(VOICE_POST_MAX_SECONDS)} kayıt
                </AppText>
              </View>
            </LinearGradient>
          </View>
        )}

        <View
          style={[
            styles.footerPad,
            {
              backgroundColor: theme.colors.background,
              borderTopColor: theme.colors.divider,
              paddingBottom: keyboardVisible ? 10 : insets.bottom + 10,
            },
          ]}
        >
          {footerContent}
        </View>
      </ReAnimated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  grabber: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(128,128,128,0.35)',
    marginBottom: 4,
  },
  headerAction: { padding: 6 },
  stage: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    justifyContent: 'space-between',
    gap: 16,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'center',
  },
  recDot: { width: 8, height: 8, borderRadius: 4 },
  timer: { fontVariant: ['tabular-nums'], marginLeft: 8 },
  waveCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 140,
    width: '100%',
  },
  waveBar: { flex: 1, borderRadius: 2, minWidth: 2 },
  controls: {
    flexDirection: 'row',
    gap: 10,
  },
  controlButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 52,
    borderRadius: 16,
    overflow: 'hidden',
  },
  controlGradient: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  controlDanger: {},
  controlNeutral: {},
  controlPrimary: {},
  stageIdle: { flex: 1, paddingHorizontal: 20, paddingTop: 12, gap: 16 },
  voiceHero: {
    borderRadius: 26,
    paddingVertical: 30,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  voiceHeroOrb: {
    position: 'absolute',
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  voiceHeroOrbA: { width: 180, height: 180, top: -70, right: -50 },
  voiceHeroOrbB: {
    width: 120,
    height: 120,
    bottom: -60,
    left: -40,
    backgroundColor: 'rgba(124,77,255,0.18)',
  },
  voiceHeroIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  voiceHeroSub: { lineHeight: 21, maxWidth: 300 },
  voiceHeroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  footerPad: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  footerCol: { gap: 8 },
  micDock: { alignItems: 'center', gap: 8 },
  micWrap: { alignItems: 'center', justifyContent: 'center' },
  pulseWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 128,
    height: 128,
    borderRadius: 64,
    borderWidth: 1.5,
  },
  micButton: {
    width: 128,
    height: 128,
    borderRadius: 64,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#4169F5',
    shadowOpacity: 0.35,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  previewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    width: '100%',
    padding: 16,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewPlayButton: { borderRadius: 28 },
  previewPlayGradient: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#4169F5',
    shadowOpacity: 0.3,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  previewMiddle: { flex: 1, gap: 8 },
  previewWaveArea: { height: 52, justifyContent: 'center' },
  previewBars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: '100%',
  },
  previewBar: { flex: 1, borderRadius: 2.5, minWidth: 2 },
  previewTimeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  tabular: { fontVariant: ['tabular-nums'] },
  captionWrap: { gap: 4 },
  captionInput: {
    minHeight: 76,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: 'top',
  },
  previewPlayer: { alignItems: 'center', gap: 4 },
  previewMeta: { marginTop: 2 },
  previewActions: { alignItems: 'center' },
  reRecordButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
  },
  progressWrap: { gap: 8 },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(148,163,184,0.25)',
    overflow: 'hidden',
  },
  progressFill: { height: 6, borderRadius: 3 },
  publishSpinner: { marginTop: 8 },
});
