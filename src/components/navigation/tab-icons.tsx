import Svg, { Circle, Path, Rect } from 'react-native-svg';

/**
 * Trabzone alt menü ikon ailesi.
 *
 * Tek 24'lük ızgara, 1.9 çizgi kalınlığı ve yuvarlak uçlarla aynı görsel
 * dilde çizilir; aktif/pasif varyantlar aynı geometriyi paylaşır (yalnızca
 * dolgu değişir). `holeColor` dolgulu ikonun iç boşluğudur — kapsül
 * zeminiyle aynı renk verilir.
 */
export type TabIconKind = 'home' | 'pin' | 'reels' | 'user' | 'compass';

type TabIconProps = {
  kind: TabIconKind;
  filled: boolean;
  color: string;
  /** Dolgulu varyantta iç detayların (kapı, pin deliği) rengi. */
  holeColor: string;
  size?: number;
};

const STROKE = 1.9;

export function TabIcon({ kind, filled, color, holeColor, size = 24 }: TabIconProps) {
  const fill = filled ? color : 'none';
  const hole = filled ? holeColor : 'none';

  switch (kind) {
    case 'home':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M4.8 10.6 12 4.4l7.2 6.2v8a1.6 1.6 0 0 1-1.6 1.6H6.4a1.6 1.6 0 0 1-1.6-1.6z"
            fill={fill}
            stroke={color}
            strokeWidth={STROKE}
            strokeLinejoin="round"
          />
          <Path
            d="M9.6 20.2v-5.5h4.8v5.5"
            fill={hole}
            stroke={filled ? holeColor : color}
            strokeWidth={filled ? 0 : 1.6}
            strokeLinejoin="round"
          />
        </Svg>
      );
    case 'pin':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Path
            d="M12 21.2c3.3-3.3 6.7-6.9 6.7-10.6a6.7 6.7 0 1 0-13.4 0c0 3.7 3.4 7.3 6.7 10.6z"
            fill={fill}
            stroke={color}
            strokeWidth={STROKE}
            strokeLinejoin="round"
          />
          <Circle
            cx={12}
            cy={10.5}
            r={2.5}
            fill={hole}
            stroke={filled ? holeColor : color}
            strokeWidth={filled ? 0 : STROKE}
          />
        </Svg>
      );
    case 'compass':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={12} r={7.7} fill={fill} stroke={color} strokeWidth={STROKE} />
          <Path
            d="M15.4 8.6 13.3 13.3 8.6 15.4l2.1-4.7z"
            fill={filled ? holeColor : 'none'}
            stroke={filled ? holeColor : color}
            strokeWidth={filled ? 0 : 1.6}
            strokeLinejoin="round"
          />
        </Svg>
      );
    case 'reels':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Rect
            x={4.2}
            y={4.2}
            width={15.6}
            height={15.6}
            rx={4.7}
            fill={fill}
            stroke={color}
            strokeWidth={STROKE}
          />
          <Path
            d="M10.4 9.2v5.6l5-2.8z"
            fill={filled ? holeColor : 'none'}
            stroke={filled ? holeColor : color}
            strokeWidth={filled ? 0 : 1.6}
            strokeLinejoin="round"
          />
        </Svg>
      );
    case 'user':
      return (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <Circle cx={12} cy={8.4} r={3.5} fill={fill} stroke={color} strokeWidth={STROKE} />
          <Path
            d={filled ? 'M5.4 19.8a6.6 6.6 0 0 1 13.2 0z' : 'M5.4 19.6a6.6 6.6 0 0 1 13.2 0'}
            fill={fill}
            stroke={color}
            strokeWidth={STROKE}
            strokeLinecap="round"
          />
        </Svg>
      );
  }
}

/**
 * Header mesaj simgesi FeedHeader'da gradyan chip içinde Ionicons
 * paper-plane ile çiziliyor; eski çift balon ikonu kaldırıldı.
 */
