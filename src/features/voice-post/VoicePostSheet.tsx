import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

import { AppText, Button, IconButton, ScreenHeader } from '@/components/ui';
import { useCreatePost } from '@/features/feed/hooks/use-feed';
import { uploadMedia } from '@/features/media/media-service';
import { releaseTempFile } from '@/features/media/local-file';
import { formatAudioDuration } from '@/features/messaging/voice/voice-utils';
import { useScreenActive } from '@/hooks/use-screen-active';
import type { PostVisibility } from '@/features/feed/services/feed-service';
import { useSession } from '@/stores/auth-store';
import { useReduceMotion } from '@/perf/use-reduce-motion';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { toMessage } from '@/utils/error-message';

import { useVoicePostPlayer } from './player';
import { useVoicePostRecorder, VOICE_POST_MAX_SECONDS, type VoicePostTake } from './recorder';
import { trimVoiceTake } from './trim';
import { VoiceTrimRange, type VoiceRange } from './VoiceTrimRange';

const MAX_BODY = 4000;

const MIC_IDEAS = [
  ['Sahne senin', 'Patlat bir şarkı, platform kendine gelsin!'],
  ['Gündem sende', 'Engin siyasi bilgini konuştur. Bugünün manşetini sen atsaydın ne derdin?'],
  ['Bir el lazım', 'Yardıma mı ihtiyacın var? Ses ver, neye ihtiyacın olduğunu anlat.'],
  ['Merak köşesi', 'Aklına takılanı sor. Belki cevabı bilen biri tam şu an seni dinliyordur.'],
  ['Maç sonrası', 'Son düdük çaldı, mikrofon sende. Maçın kırılma anı neydi?'],
  ['Gülme sırası', 'Bugün başına gelen en komik şeyi anlat. Taklitler serbest.'],
] as const;

function MicIdea() {
  const { theme } = useTheme();
  const [index, setIndex] = useState(0);
  const [label, prompt] = MIC_IDEAS[index] ?? MIC_IDEAS[0];
  return (
    <View style={[styles.ideaCard, { backgroundColor: theme.colors.primarySoft }]}>
      <View style={styles.ideaHeading}>
        <Ionicons name="sparkles-outline" size={16} color={theme.colors.primary} />
        <AppText variant="overline" color="primary">
          {label}
        </AppText>
      </View>
      <AppText variant="bodyStrong" accessibilityLiveRegion="polite">
        {prompt}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Başka bir kayıt fikri göster"
        onPress={() => setIndex((current) => (current + 1) % MIC_IDEAS.length)}
        style={({ pressed }) => [styles.nextIdea, { opacity: pressed ? 0.65 : 1 }]}
      >
        <Ionicons name="shuffle-outline" size={15} color={theme.colors.primary} />
        <AppText variant="label" color="primary">
          Başka fikir
        </AppText>
      </Pressable>
    </View>
  );
}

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
            style={[styles.pulseRing, { borderColor: color, transform: [{ scale }], opacity }]}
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

/** Kaydedilen sesin büyük önizleme oynatıcısı; akış kartıyla aynı çaları paylaşır. */
function PreviewVoicePlayer({
  mediaId,
  uri,
  peaks,
  durationMs,
  range,
  onRangeChange,
  disabled,
}: {
  range: VoiceRange | null;
  onRangeChange: (next: VoiceRange) => void;
  disabled: boolean;
  mediaId: string;
  uri: string;
  peaks: number[];
  durationMs: number;
}) {
  const { theme } = useTheme();
  const voice = useVoicePostPlayer();
  const stop = voice?.stopIfActive;
  useEffect(() => () => stop?.(mediaId), [mediaId, stop]);

  const active = voice?.activeId === mediaId;
  const playing = active && Boolean(voice?.playing);
  const loading = active && Boolean(voice?.loading);
  const positionSec = active ? (voice?.positionSec ?? 0) : 0;
  const fileSec = durationMs / 1000;
  const totalSec = active && (voice?.durationSec ?? 0) > 0 ? voice.durationSec : fileSec;
  const setBounds = voice?.setPreviewBounds;
  useEffect(() => {
    setBounds?.(range ? { id: mediaId, start: range.start / 1000, end: range.end / 1000 } : null);
    return () => setBounds?.(null);
  }, [mediaId, range, setBounds]);
  const cursorMs = Math.max(
    range?.start ?? 0,
    Math.min(range?.end ?? durationMs, positionSec * 1000),
  );

  const onToggle = useCallback(() => {
    voice?.toggle({ id: mediaId, uri });
  }, [mediaId, uri, voice]);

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
        style={({ pressed }) => [styles.previewPlayButton, { opacity: pressed ? 0.8 : 1 }]}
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
        <View style={styles.previewTimeRow}>
          <AppText variant="overline" color="primary">
            ÖNİZLEME
          </AppText>
          <AppText variant="caption" color="textSecondary">
            {playing ? 'Çalıyor' : 'Dinle'}
          </AppText>
        </View>
        <VoiceTrimRange
          duration={durationMs}
          peaks={peaks}
          position={cursorMs}
          value={range}
          onChange={onRangeChange}
          disabled={disabled}
          onSeek={(ms) => {
            if (active) voice?.seekTo(ms / 1000);
          }}
        />
        <View style={styles.previewTimeRow}>
          <AppText variant="caption" color="textTertiary" style={styles.tabular}>
            {formatClock(cursorMs)}
          </AppText>
          <AppText variant="caption" color="textTertiary" style={styles.tabular}>
            −{formatClock(Math.max(0, (range?.end ?? totalSec * 1000) - cursorMs))}
          </AppText>
        </View>
      </View>
    </View>
  );
}

/** Embedded in the existing composer; only the legacy route supplies a screen. */
export function VoicePostSheet({
  onClose,
  visibility = 'public',
}: {
  onClose: () => void;
  visibility?: PostVisibility;
}) {
  const { theme } = useTheme();
  const screenActive = useScreenActive();
  const session = useSession();
  const recorder = useVoicePostRecorder();
  const createPost = useCreatePost();

  const [caption, setCaption] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [uploadRatio, setUploadRatio] = useState(0);
  const [uploadLabel, setUploadLabel] = useState<string | null>(null);

  const [cut, setCut] = useState<VoicePostTake | null>(null);
  const [range, setRange] = useState<VoiceRange | null>(null);
  const [trimming, setTrimming] = useState(false);
  const held = useRef(false);
  const starting = useRef(false);
  const lock = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (cut) void releaseTempFile(cut.uri);
    },
    [cut],
  );
  const take = cut ?? recorder.take;
  const applyTrim = async () => {
    if (!range || !recorder.take || lock.current) return;
    if (range.start === 0 && range.end === recorder.take.durationMs) {
      setCut(null);
      setRange(null);
      return;
    }
    lock.current = true;
    setTrimming(true);
    try {
      const next = await trimVoiceTake(recorder.take, range.start, range.end);
      if (!alive.current) {
        void releaseTempFile(next.uri);
        return;
      }
      setCut(next);
      setRange(null);
    } catch (error) {
      if (alive.current) Alert.alert('Ses kırpılamadı', toMessage(error));
    } finally {
      lock.current = false;
      if (alive.current) setTrimming(false);
    }
  };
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
    if (lock.current) return;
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

  useEffect(() => {
    if (Platform.OS !== 'android' || !screenActive) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      requestBack();
      return true;
    });
    return () => sub.remove();
  }, [requestBack, screenActive]);

  const release = useCallback(() => {
    held.current = false;
    if (!starting.current)
      void recorderRef.current.finish().catch(() => {
        if (alive.current) Alert.alert('Kayıt tamamlanamadı', 'Tekrar basılı tutarak kaydet.');
      });
  }, []);
  useEffect(() => {
    if (!screenActive && held.current) release();
  }, [screenActive, release]);

  const startRecording = useCallback(async () => {
    if (starting.current || held.current || !screenActive || lock.current) return;
    held.current = true;
    starting.current = true;
    haptics.tap();
    try {
      const ok = await recorderRef.current.start(() => held.current && alive.current);
      if (!ok && held.current && alive.current) {
        held.current = false;
        Alert.alert('Kayıt başlatılamadı', 'Mikrofon erişimini kontrol edip tekrar dene.');
      }
      if (ok && !held.current && alive.current) await recorderRef.current.finish();
    } finally {
      starting.current = false;
    }
  }, [screenActive]);

  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHold = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  }, []);
  useEffect(() => clearHold, [clearHold, screenActive]);
  const micGesture = useMemo(
    () =>
      Gesture.LongPress()
        // Claim the touch before the surrounding list can turn a slight drift into a scroll.
        .minDuration(0)
        .maxDistance(Number.MAX_SAFE_INTEGER)
        .shouldCancelWhenOutside(false)
        .enabled(screenActive)
        .runOnJS(true)
        // eslint-disable-next-line react-hooks/refs -- RNGH registers this touch callback; it does not execute during render.
        .onStart(() => {
          clearHold();
          holdTimer.current = setTimeout(() => {
            holdTimer.current = null;
            if (alive.current) void startRecording();
          }, 180);
        })
        // eslint-disable-next-line react-hooks/refs -- runs on touch release or native interruption.
        .onFinalize(() => {
          clearHold();
          if (held.current) release();
        }),
    [clearHold, release, screenActive, startRecording],
  );

  const publish = useCallback(async () => {
    if (!take || range || lock.current) {
      return;
    }
    const userId = session?.user?.id;
    if (!userId) {
      Alert.alert('Oturum gerekli', 'Paylaşmak için tekrar giriş yapmalısın.');
      return;
    }
    lock.current = true;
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
        lock.current = false;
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
          visibility,
          city: null,
        },
        {
          onSuccess: () => {
            lock.current = false;
            haptics.success();
            setPublishing(false);
            // Yerel taslak dosyası artık sunucuda; önbellekteki kopyayı sil.
            void recorder.clearTake();
            onClose();
          },
          onError: (error) => {
            lock.current = false;
            setPublishing(false);
            setUploadLabel(null);
            Alert.alert(
              'Paylaşım başarısız',
              `${toMessage(error)}\n\nKayıtın hâlâ burada; tekrar deneyebilirsin.`,
            );
          },
        },
      );
    } catch (error) {
      lock.current = false;
      setPublishing(false);
      setUploadLabel(null);
      Alert.alert('Paylaşım başarısız', toMessage(error));
    }
  }, [caption, createPost, range, recorder, onClose, session, take, visibility]);

  const accent = theme.colors.primary;

  const footerContent = take ? (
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
      ) : range ? (
        <Button
          label={trimming ? 'Kırpılıyor…' : 'Kırpmayı uygula'}
          disabled={trimming}
          onPress={() => void applyTrim()}
        />
      ) : (
        <Button label="Onayla ve paylaş" onPress={() => void publish()} />
      )}
      {publishing ? (
        <ActivityIndicator size="small" color={accent} style={styles.publishSpinner} />
      ) : null}
    </View>
  ) : null;

  return (
    <View
      style={[
        styles.stage,
        { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
      ]}
    >
      <ScreenHeader title="Sesli gönderi" onBack={requestBack} />
      {!take ? (
        <View style={[styles.micDock, { backgroundColor: theme.colors.surfaceMuted }]}>
          <View style={styles.meterHead}>
            <View style={styles.meterLabel}>
              <View
                style={[
                  styles.recDot,
                  { backgroundColor: active ? theme.colors.danger : theme.colors.textTertiary },
                ]}
              />
              <AppText variant="overline" color={active ? 'danger' : 'textSecondary'}>
                {active ? 'KAYITTA' : 'KAYDA HAZIR'}
              </AppText>
            </View>
            <AppText variant="caption" color="textSecondary">
              Sınır {formatAudioDuration(VOICE_POST_MAX_SECONDS)}
            </AppText>
          </View>
          <AppText variant="h1" align="center" style={styles.elapsed}>
            {formatClock(active ? recorder.durationMs : 0).padStart(5, '0')}
          </AppText>
          <View style={[styles.waveCard, { backgroundColor: theme.colors.surface }]}>
            <LiveWaveform
              peaks={active ? recorder.livePeaks : []}
              color={accent}
              dim={!recording}
            />
          </View>
          <View style={styles.micWrap}>
            {!active ? <MicPulse color={accent} /> : null}
            <GestureDetector gesture={micGesture} touchAction="none">
              <View
                accessible
                accessibilityRole="button"
                accessibilityLabel="Basılı tutarak ses kaydet"
                accessibilityHint="Bıraktığında kayıt durur ve önizleme açılır."
                style={[
                  styles.micButton,
                  { backgroundColor: active ? theme.colors.danger : accent },
                ]}
              >
                <Ionicons name="mic" size={30} color="#FFFFFF" />
              </View>
            </GestureDetector>
          </View>
          <AppText variant="label">
            {active ? 'Dinlemek için bırak' : 'Kaydetmek için basılı tut'}
          </AppText>
        </View>
      ) : null}
      {take ? (
        <>
          <PreviewVoicePlayer
            mediaId={`draft-${recorder.takeId}-${take.uri}`}
            uri={take.uri}
            peaks={take.peaks}
            durationMs={take.durationMs}
            range={range}
            onRangeChange={setRange}
            disabled={trimming || publishing}
          />
          {range && recorder.take ? (
            <>
              <AppText variant="caption" color="textSecondary">
                Renkli bölüm kalır. Dinlerken uçları sürükle; çubukta bir noktaya dokunarak oraya
                sar.
              </AppText>
              <Button
                variant="ghost"
                label="Kırpmadan vazgeç"
                disabled={trimming}
                onPress={() => setRange(null)}
              />
            </>
          ) : (
            <View style={styles.editActions}>
              {Platform.OS !== 'web' && recorder.take && recorder.take.durationMs > 250 ? (
                cut ? (
                  <Button
                    variant="outline"
                    size="sm"
                    fullWidth={false}
                    label="Orijinale dön"
                    disabled={publishing}
                    onPress={() => setCut(null)}
                  />
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    fullWidth={false}
                    label="Sesi kırp"
                    disabled={publishing}
                    onPress={() => setRange({ start: 0, end: take.durationMs })}
                  />
                )
              ) : null}
              <IconButton
                name="refresh-outline"
                variant="soft"
                accessibilityLabel="Yeniden kaydet"
                disabled={publishing || trimming}
                onPress={() => {
                  haptics.tap();
                  // Otomatik başlamaz — taslak silinir, mikrofon ekranına
                  // dönülür; kullanıcı yeni kaydı basılı tutarak başlatır.
                  setCut(null);
                  setRange(null);
                  void recorder.clearTake();
                }}
              />
            </View>
          )}
        </>
      ) : null}
      {!active && !take ? <MicIdea /> : null}
      <View style={styles.captionWrap}>
        <AppText variant="label">Açıklama (isteğe bağlı)</AppText>
        <TextInput
          value={caption}
          onChangeText={setCaption}
          editable={!publishing && !trimming}
          accessibilityLabel="Gönderi açıklaması"
          placeholder="Sesine birkaç kelime ekle…"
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
      </View>
      {footerContent}
    </View>
  );
}

const styles = StyleSheet.create({
  ideaCard: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4, borderRadius: 16, gap: 5 },
  ideaHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  nextIdea: {
    minHeight: 44,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stage: { padding: 12, gap: 12, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  editActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  waveCard: {
    alignSelf: 'stretch',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    overflow: 'hidden',
  },
  meterHead: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  meterLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  recDot: { width: 8, height: 8, borderRadius: 4 },
  elapsed: { fontSize: 38, lineHeight: 46, fontVariant: ['tabular-nums'] },
  waveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 30,
    width: '100%',
  },
  waveBar: { flex: 1, borderRadius: 3 },
  footerCol: { gap: 8 },
  micDock: { alignItems: 'center', gap: 10, padding: 14, borderRadius: 18 },
  micWrap: { alignItems: 'center', justifyContent: 'center' },
  pulseWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 64,
    borderWidth: 1.5,
  },
  micButton: {
    width: 64,
    height: 64,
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
