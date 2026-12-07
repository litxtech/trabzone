import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { AppText } from '@/components/ui';
import { useScreenActive } from '@/hooks/use-screen-active';
import { useTheme } from '@/theme/ThemeProvider';
import { haptics } from '@/utils/haptics';
import { useKonseySession } from '../konsey-store';
import { konseyTalkDown, konseyTalkUp } from '../session/konsey-session';
import { LucideMic, StudioMic } from './LucideMic';

type Mode = 'idle' | 'held' | 'locked';
const LOCK_DISTANCE = 68;

export function FeedTalkMic() {
  const { theme } = useTheme();
  const focused = useScreenActive();
  const canPublish = useKonseySession((s) => s.canPublish);
  const status = useKonseySession((s) => s.status);
  const live = useKonseySession((s) => s.micLive);
  const enabled = focused && canPublish && status !== 'leaving';
  const [mode, setMode] = useState<Mode>('idle');
  const modeRef = useRef<Mode>('idle');
  const turn = useRef(0);
  const acquisition = useRef<Promise<void> | null>(null);
  const releasing = useRef<Promise<void> | null>(null);
  const arrow = useSharedValue(0);

  const change = useCallback((next: Mode) => {
    modeRef.current = next;
    setMode(next);
  }, []);
  const stop = useCallback(() => {
    if (modeRef.current === 'idle') return;
    ++turn.current;
    change('idle');
    if (!acquisition.current) return;
    // Mute now; a subsequent press must not race the previous server release.
    releasing.current = Promise.allSettled([acquisition.current, konseyTalkUp()]).then(() => {});
    acquisition.current = null;
  }, [change]);
  const begin = useCallback(() => {
    if (!enabled) return;
    if (modeRef.current === 'locked') {
      stop();
      return;
    }
    if (modeRef.current !== 'idle') return;
    const id = ++turn.current;
    change('held');
    haptics.press();
    const start = () => {
      if (id !== turn.current) return;
      releasing.current = null;
      acquisition.current = konseyTalkDown();
      void acquisition.current.then(() => {
        const s = useKonseySession.getState();
        if (id === turn.current && s.status === 'joined' && !s.micLive && s.floor !== 'queued') stop();
      }, () => { if (id === turn.current) stop(); });
    };
    if (releasing.current) void releasing.current.then(start);
    else start();
  }, [change, enabled, stop]);

  useEffect(() => {
    if (!enabled) stop();
    return stop;
  }, [enabled, stop]);
  useEffect(() => useKonseySession.subscribe((next, prev) => {
    if ((prev.status === 'joined' && next.status !== 'joined') ||
        (prev.floor === 'granted' && next.floor === 'idle') ||
        (prev.micLive && !next.micLive)) stop();
  }), [stop]);

  const gesture = useMemo(() => Gesture.Pan().enabled(enabled).minDistance(0)
    .shouldCancelWhenOutside(false).runOnJS(true)
    .onBegin(begin)
    .onUpdate(({ translationX, translationY }) => {
      if (modeRef.current === 'held' && translationX <= -LOCK_DISTANCE &&
          -translationX > Math.abs(translationY) * 1.5) {
        change('locked');
        haptics.success();
      }
    })
    .onFinalize((_, success) => {
      if (!success || modeRef.current !== 'locked') stop();
    }), [begin, change, enabled, stop]);

  useEffect(() => {
    arrow.value = mode === 'held' ? withRepeat(withTiming(-8, { duration: 480 }), -1, true) : 0;
    return () => { arrow.value = 0; };
  }, [arrow, mode]);
  const arrowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: arrow.value }] }));
  const ink = !enabled ? theme.colors.textTertiary : live ? theme.colors.success : theme.colors.primaryDeep;
  return (
    <View style={styles.dock}>
      {mode !== 'idle' ? (
        <View pointerEvents="none" style={[styles.hint, { backgroundColor: theme.colors.surface }]}>
          <Animated.View style={arrowStyle}>
            <Ionicons name={mode === 'held' ? 'arrow-back' : 'lock-closed'} size={16} color={ink} />
          </Animated.View>
          <AppText variant="caption">
            {mode === 'held' ? 'Kilitlemek için sola çek' : 'Kilitli · Bitirmek için dokun'}
          </AppText>
        </View>
      ) : null}
      <GestureDetector gesture={gesture} touchAction="none">
        <View accessible accessibilityRole="button" accessibilityState={{ disabled: !enabled }}
          accessibilityLabel={mode === 'locked' ? 'Konuşmayı bitir' : 'Basılı tut, konuş'}
          accessibilityHint="Bırakınca durur. Eller serbest konuşmak için sola çek."
          accessibilityActions={[{ name: 'activate', label: mode === 'locked' ? 'Bitir' : 'Eller serbest konuş' }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (!enabled || nativeEvent.actionName !== 'activate') return;
            if (modeRef.current !== 'idle') stop();
            else { begin(); change('locked'); }
          }}
          style={styles.target}>
          {mode === 'locked' ? <Ionicons name="stop-circle-outline" size={30} color={ink} />
            : canPublish ? <StudioMic color={ink} /> : <LucideMic off color={ink} />}
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { justifyContent: 'center' },
  target: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  hint: {
    position: 'absolute', right: 56, width: 190, paddingVertical: 8, paddingHorizontal: 12,
    borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
});
