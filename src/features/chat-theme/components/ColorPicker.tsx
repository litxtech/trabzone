import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/theme/ThemeProvider';
import {
  hexToHsv,
  hexToRgb,
  hsvToHex,
  normalizeHex,
} from '../color-utils';

const RECENTS_KEY = 'chat-theme-color-recents';
const MAX_RECENTS = 10;

async function loadRecents(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((c): c is string => typeof c === 'string').slice(0, MAX_RECENTS)
      : [];
  } catch {
    return [];
  }
}

async function pushRecent(color: string) {
  try {
    const list = await loadRecents();
    const next = [color, ...list.filter((c) => c !== color)].slice(0, MAX_RECENTS);
    await AsyncStorage.setItem(RECENTS_KEY, JSON.stringify(next));
  } catch {
    /* sessiz */
  }
}

export type ColorPickerProps = {
  value: string;
  onChange: (hex: string) => void;
  /** Değişiklik "kesin" olduğunda (bırakma, hex commit) çağrılır — recents'e ekler. */
  onCommit?: (hex: string) => void;
};

/**
 * Tam renk seçici: SV alanı (doygunluk/parlaklık) + hue slider +
 * HEX girişi + RGB gösterimi + son kullanılan renkler.
 */
export function ColorPicker({ value, onChange, onCommit }: ColorPickerProps) {
  const { theme } = useTheme();
  const hsv = hexToHsv(value);
  const [recents, setRecents] = useState<string[]>([]);
  const [hexDraft, setHexDraft] = useState<string | null>(null);

  // İlk mount'ta son renkleri yükle.
  useEffect(() => {
    void loadRecents().then(setRecents);
  }, []);

  const svSize = useRef({ w: 0, h: 0 });
  const hueSize = useRef({ w: 0 });

  // Jestler tek sefer kurulur; güncel değerler ref üzerinden okunur
  // (jest sırasında prop'lar değişse bile eski callback'ler doğru çalışır).
  const stateRef = useRef({ hsv, value, onChange, onCommit });
  useEffect(() => {
    stateRef.current = { hsv, value, onChange, onCommit };
  });

  const updateFromPoint = useCallback((x: number, y: number) => {
    const { w, h } = svSize.current;
    if (w <= 0 || h <= 0) {
      return;
    }
    const { hsv: cur, onChange: change } = stateRef.current;
    const s = Math.max(0, Math.min(1, x / w));
    const v = 1 - Math.max(0, Math.min(1, y / h));
    change(hsvToHex(cur.h, s, v));
  }, []);

  const commitCurrent = useCallback(() => {
    const { value: current, onCommit: commit } = stateRef.current;
    commit?.(current);
    void pushRecent(current).then(() => loadRecents().then(setRecents));
  }, []);

  const svResponder = useMemo(
    () =>
      // Ref'ler yalnızca jest geri çağrılarında okunur, render'da değil.
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          updateFromPoint(e.nativeEvent.locationX, e.nativeEvent.locationY);
        },
        onPanResponderMove: (e) => {
          updateFromPoint(e.nativeEvent.locationX, e.nativeEvent.locationY);
        },
        onPanResponderRelease: commitCurrent,
      }),
    [updateFromPoint, commitCurrent],
  );

  const hueResponder = useMemo(
    () =>
      // eslint-disable-next-line react-hooks/refs
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (e) => {
          const w = hueSize.current.w;
          if (w > 0) {
            const { hsv: cur, onChange: change } = stateRef.current;
            change(hsvToHex((e.nativeEvent.locationX / w) * 360, cur.s, cur.v));
          }
        },
        onPanResponderMove: (e) => {
          const w = hueSize.current.w;
          if (w > 0) {
            const { hsv: cur, onChange: change } = stateRef.current;
            change(hsvToHex((e.nativeEvent.locationX / w) * 360, cur.s, cur.v));
          }
        },
        onPanResponderRelease: commitCurrent,
      }),
    [commitCurrent],
  );

  const onSvLayout = (e: LayoutChangeEvent) => {
    svSize.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
  };
  const onHueLayout = (e: LayoutChangeEvent) => {
    hueSize.current.w = e.nativeEvent.layout.width;
  };

  const rgb = hexToRgb(value);

  const commitHex = () => {
    if (hexDraft === null) {
      return;
    }
    const normalized = normalizeHex(hexDraft);
    if (normalized) {
      onChange(normalized);
      onCommit?.(normalized);
      void pushRecent(normalized).then(() => loadRecents().then(setRecents));
    }
    setHexDraft(null);
  };

  return (
    <View style={styles.wrap}>
      {/* Doygunluk / Parlaklık alanı */}
      <View
        style={[styles.svArea, { backgroundColor: hsvToHex(hsv.h, 1, 1) }]}
        onLayout={onSvLayout}
        {...svResponder.panHandlers}
        accessibilityRole="adjustable"
        accessibilityLabel="Doygunluk ve parlaklık"
      >
        {/* Yatay doygunluk degrade katmanı: solda beyaz → sağda şeffaf */}
        <LinearGradient
          colors={['rgba(255,255,255,0.95)', 'rgba(255,255,255,0)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
        {/* Dikey parlaklık degrade katmanı */}
        <LinearGradient
          colors={['rgba(255,255,255,0)', 'rgba(0,0,0,0.95)']}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {/* Seçici dairesi */}
        <View
          pointerEvents="none"
          style={[
            styles.svThumb,
            {
              left: `${hsv.s * 100}%`,
              top: `${(1 - hsv.v) * 100}%`,
              borderColor: hsv.v > 0.6 ? '#0B1020' : '#FFFFFF',
              backgroundColor: value,
            },
          ]}
        />
      </View>

      {/* Hue slider */}
      <View
        style={[styles.hueBar, { borderRadius: theme.radius.pill }]}
        onLayout={onHueLayout}
        {...hueResponder.panHandlers}
        accessibilityRole="adjustable"
        accessibilityLabel="Ton (hue)"
      >
        <HueGradient />
        <View
          pointerEvents="none"
          style={[
            styles.hueThumb,
            {
              left: `${(hsv.h / 360) * 100}%`,
              backgroundColor: hsvToHex(hsv.h, hsv.s, hsv.v),
            },
          ]}
        />
      </View>

      {/* HEX + RGB + önizleme */}
      <View style={styles.row}>
        <View style={[styles.preview, { backgroundColor: value }]} />
        {hexDraft === null ? (
          <Pressable
            onPress={() => setHexDraft(value.replace('#', ''))}
            style={[styles.hexBox, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}
            accessibilityLabel="HEX kodunu düzenle"
          >
            <AppText variant="body" color="text" style={{ fontWeight: '600' }}>
              {value.toUpperCase()}
            </AppText>
            <Ionicons name="pencil-outline" size={14} color={theme.colors.textTertiary} />
          </Pressable>
        ) : (
          <TextInput
            value={hexDraft}
            onChangeText={(t) => setHexDraft(t.replace(/[^0-9a-fA-F]/g, '').slice(0, 6))}
            onBlur={commitHex}
            onSubmitEditing={commitHex}
            autoCapitalize="characters"
            autoFocus
            maxLength={6}
            placeholder="RRGGBB"
            placeholderTextColor={theme.colors.textTertiary}
            style={[
              styles.hexInput,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
                color: theme.colors.text,
              },
            ]}
          />
        )}
        <AppText variant="caption" color="textTertiary">
          {rgb ? `RGB ${rgb.r}, ${rgb.g}, ${rgb.b}` : ''}
        </AppText>
      </View>

      {/* Son kullanılanlar */}
      {recents.length > 0 ? (
        <View style={styles.row}>
          <AppText variant="caption" color="textTertiary" style={styles.recentsLabel}>
            Son kullanılanlar
          </AppText>
          {recents.map((c) => (
            <Pressable
              key={c}
              onPress={() => {
                onChange(c);
                onCommit?.(c);
              }}
              style={[styles.recentDot, { backgroundColor: c, borderColor: theme.colors.border }]}
              accessibilityLabel={`Son renk ${c}`}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function HueGradient() {
  return (
    <LinearGradient
      colors={['#FF0000', '#FFFF00', '#00FF00', '#00FFFF', '#0000FF', '#FF00FF', '#FF0000']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={StyleSheet.absoluteFill}
    />
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  svArea: {
    height: 180,
    borderRadius: 12,
    overflow: 'hidden',
  },
  svThumb: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 3,
    marginLeft: -11,
    marginTop: -11,
    backgroundColor: 'transparent',
    // thumb rengi JS'te borderColor ile değil, alttaki nokta ile gösterilir
  },
  hueBar: {
    height: 26,
    overflow: 'hidden',
  },
  hueThumb: {
    position: 'absolute',
    top: -4,
    width: 6,
    height: 34,
    borderRadius: 3,
    marginLeft: -3,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  preview: { width: 28, height: 28, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  hexBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hexInput: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontFamily: 'monospace',
    fontSize: 15,
    letterSpacing: 1,
  },
  recentsLabel: { width: '100%' },
  recentDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
