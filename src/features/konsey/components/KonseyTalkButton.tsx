import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type DimensionValue } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '@/components/ui';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';

import { useKonseySession } from '../konsey-store';
import { konseyTalkDown, konseyTalkUp } from '../session/konsey-session';
import type { KonseyFloorStatus } from '../types';
import { KonseyEqualizer } from './KonseyEqualizer';
import { LucideMic, StudioMic } from './LucideMic';

/** Mikrofon gerçekten yayın yaparken pill çevresinde akan ses dalgası.
    İki halka yarım faz kaymalı: dalga kesintisiz görünür. Animasyonlar
    UI thread'de (reanimated) — düşük performanslı cihazda da akıcı. */
function WavePill({
  width,
  height,
  color,
  delay = 0,
}: {
  width: DimensionValue;
  height: number;
  color: string;
  delay?: number;
}) {
  const active = useScreenActive();
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (!active) {
      pulse.value = 0;
      return;
    }
    const anim = withRepeat(withTiming(1, { duration: 1400, easing: Easing.ease }), -1, false);
    pulse.value = delay > 0 ? withDelay(delay, anim) : anim;
    return () => {
      pulse.value = 0;
    };
  }, [pulse, delay, active]);
  const style = useAnimatedStyle(() => ({
    // pulse=0 karesi görünmez: gecikmeli halka başlarken ve her turda
    // yeniden belirirken sönük bir çerçeve yanıp sönmez.
    opacity: pulse.value <= 0 ? 0 : 0.5 - pulse.value * 0.45,
    transform: [{ scaleX: 1 + pulse.value * 0.08 }, { scaleY: 1 + pulse.value * 0.3 }],
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.halo,
        { width, height, borderRadius: height / 2, borderColor: color },
        style,
      ]}
    />
  );
}

function labelOf(floor: KonseyFloorStatus, micLive: boolean, canPublish: boolean): string {
  if (!canPublish) {
    return 'Konuşman engelli — dinliyorsun';
  }
  if (floor === 'queued') {
    return 'Sıra dolu — basılı tut';
  }
  return micLive ? 'Konuşuyorsun' : 'Basılı tut, konuş';
}

/**
 * KONSEY basılı tut & konuş düğmesi: yatay pill (Lucide mic + etiket).
 *
 *  - Gerçek Push-to-Talk: parmak iner inmez söz istenir (gerekirse önce
 *    topluluğa katılınır), parmak kalkar kalkmaz mikrofon kapanır.
 *  - Basılı tutma + söz isteği yolda: dolu mavi zemin. Mikrofon CANLI:
 *    mavi çerçeve, çevrede akan çift ses dalgası ve gerçek yayın
 *    durumuna bağlı mini ekolayzır; sıra doluysa amber uyarı rengi.
 *  - Pasifken sade: yumuşak mavi zemin + açık mavi mikrofon simgesi.
 *  - `canPublish=false` (speak banı): mic-off simgesiyle tamamen kilitli.
 *  - Basış/kalkış haptik geri bildirim verir; durum bildirimleri
 *    (söz sende, izin yok) oturum katmanından gelir.
 *
 * `width` varsayılanı 220 px (avatar şeridi altı); `'100%'` geçilirse
 * kapsayıcısını doldurur (tam ekran dock'u).
 *
 * `iconOnly` feed şeridindeki kompakt mod: etiket ve ekolayzır gizlenir,
 * dairesel mikrofon düğmesi kalır (sağ kenara yaslanır).
 */
export function KonseyTalkButton({
  width = 220,
  height = 56,
  iconOnly = false,
}: {
  width?: DimensionValue;
  height?: number;
  iconOnly?: boolean;
}) {
  const { theme } = useTheme();
  const floor = useKonseySession((state) => state.floor);
  const micLive = useKonseySession((state) => state.micLive);
  const canPublish = useKonseySession((state) => state.canPublish);
  const status = useKonseySession((state) => state.status);
  const resuming = useKonseySession((state) => state.resuming);

  const [holding, setHolding] = useState(false);
  const holdingRef = useRef(false);

  // Bileşen basılı tutarken unmount olursa (sekme değişimi vb.) bırakış
  // olayı kaybolur; söz/mic yetim kalmasın diye güvenli iade.
  useEffect(
    () => () => {
      if (holdingRef.current) {
        holdingRef.current = false;
        void konseyTalkUp();
      }
    },
    [],
  );

  const active = micLive;
  const queued = !active && floor === 'queued';
  // Parmak basılı ama söz henüz verilmedi (istek yolda) — mavi bekleyiş.
  const pending = !active && !queued && (holding || floor === 'granted');
  // 'joining' sırasında da basış kabul edilir: wantFloor kancası katılım
  // tamamlanınca sözü otomatik ister — dokunuş kaybolmaz.
  const disabled = status === 'leaving' || !canPublish;

  const waveColor = queued ? theme.colors.warning : theme.colors.info;
  const fill = !canPublish
    ? theme.colors.inputBackground
    : active || pending
      ? theme.colors.primary
      : queued
        ? theme.colors.warning
        : theme.colors.primarySoft;
  const border = !canPublish
    ? theme.colors.border
    : active || pending
      ? theme.colors.info
      : queued
        ? theme.colors.warning
        : theme.colors.primary;
  const contentColor = !canPublish
    ? theme.colors.textTertiary
    : active || queued || pending
      ? theme.colors.onPrimary
      : theme.colors.primaryDeep;
  const iconColor = !iconOnly || !canPublish ? contentColor
    : queued ? theme.colors.warning
    : active || pending ? theme.colors.primary : theme.colors.primaryDeep;

  const label =
    status === 'joining'
      ? resuming
        ? 'Bağlanıyor…'
        : 'Katılınıyor…'
      : labelOf(floor, micLive, canPublish);

  // Söz isteği yolda: mikrofon simgesi yumuşak nabızla beklediğini gösterir.
  const iconPulse = useSharedValue(0);
  useEffect(() => {
    iconPulse.value = pending
      ? withRepeat(withTiming(1, { duration: 700, easing: Easing.inOut(Easing.ease) }), -1, true)
      : 0;
    return () => {
      iconPulse.value = 0;
    };
  }, [iconPulse, pending]);
  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + iconPulse.value * 0.18 }],
  }));

  return (
    <View style={{ width: iconOnly ? height : width, alignItems: 'center' }}>
      <View style={styles.pillWrap}>
        {active && !iconOnly ? (
          <>
            <WavePill width="100%" height={height} color={waveColor} />
            <WavePill
              width="100%"
              height={height}
              color={waveColor}
              delay={700}
            />
          </>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={labelOf(floor, micLive, canPublish)}
          accessibilityState={{ disabled, busy: queued }}
          disabled={disabled}
          android_ripple={iconOnly ? { color: theme.colors.primarySoft, borderless: true } : undefined}
          hitSlop={16}
          pressRetentionOffset={{ top: 120, bottom: 80, left: 160, right: 160 }}
          onPressIn={() => {
            holdingRef.current = true;
            setHolding(true);
            haptics.press();
            void konseyTalkDown();
          }}
          onPressOut={() => {
            holdingRef.current = false;
            setHolding(false);
            haptics.tap();
            void konseyTalkUp();
          }}
          style={({ pressed }) => [
            styles.button,
            iconOnly && styles.compactButton,
            {
              height,
              borderRadius: iconOnly ? 18 : height / 2,
              backgroundColor: iconOnly ? 'transparent' : fill,
              borderColor: iconOnly ? 'transparent' : border,
              transform: [{ scale: !iconOnly && pressed && !active ? 0.97 : 1 }],
              opacity: disabled ? 0.55 : 1,
            },
            // Hafif, modern derinlik: pasifte ince gölge, canlıda mavi parlama.
            !iconOnly && {
              shadowColor: active ? theme.colors.primary : theme.colors.shadow,
              shadowOpacity: active ? 0.45 : 0.14,
              shadowRadius: active ? 12 : 8,
              shadowOffset: { width: 0, height: active ? 0 : 3 },
              elevation: active ? 8 : 3,
            },
          ]}
        >
          <Animated.View style={iconOnly && holding ? styles.micDepressed : iconStyle}>
            {iconOnly && canPublish && active ? (
              <KonseyEqualizer color={iconColor} height={25} barWidth={4} />
            ) : iconOnly && canPublish ? (
              <StudioMic color={iconColor} />
            ) : (
              <LucideMic size={iconOnly ? 25 : 21} color={iconColor} off={!canPublish} />
            )}
          </Animated.View>
          {iconOnly ? null : (
            <>
              <AppText
                variant="label"
                color={contentColor}
                numberOfLines={1}
                style={styles.label}
              >
                {label}
              </AppText>
              {active ? <KonseyEqualizer color={theme.colors.onPrimary} /> : null}
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  compactButton: { paddingHorizontal: 0, borderWidth: 0, overflow: 'hidden' },
  micDepressed: { transform: [{ scale: 0.88 }, { translateY: 1 }] },
  pillWrap: { alignSelf: 'stretch' },
  button: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    paddingHorizontal: 18,
    borderWidth: 1.5,
  },
  label: { flexShrink: 1 },
  halo: {
    position: 'absolute',
    top: 0,
    left: 0,
    borderWidth: 2,
  },
});
