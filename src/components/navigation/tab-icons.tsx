import Svg, { Circle, Path, Rect } from 'react-native-svg';

/**
 * Trabzone alt menü ikon ailesi.
 *
 * Tek 24'lük ızgara, 1.9 çizgi kalınlığı ve yuvarlak uçlarla aynı görsel
 * dilde çizilir; aktif/pasif varyantlar aynı geometriyi paylaşır (yalnızca
 * dolgu değişir). `holeColor` dolgulu ikonun iç boşluğudur — kapsül
 * zeminiyle aynı renk verilir.
 */
export type TabIconKind = 'home' | 'pin' | 'reels' | 'user';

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
          <Circle
            cx={12}
            cy={8.4}
            r={3.5}
            fill={fill}
            stroke={color}
            strokeWidth={STROKE}
          />
          <Path
            d={
              filled
                ? 'M5.4 19.8a6.6 6.6 0 0 1 13.2 0z'
                : 'M5.4 19.6a6.6 6.6 0 0 1 13.2 0'
            }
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
 * Header mesaj simgesi: iki dengeli konuşma balonu. Arka balon sağ üstte
 * katman olarak durur, ön balon `bg` rengiyle örtülerek derinlik verir;
 * içinde üç mesaj noktası bulunur.
 */
export function TrabzoneMessageIcon({
  size = 23,
  color,
  bg,
}: {
  size?: number;
  color: string;
  /** Ön balonun maskeleme dolgusu (header zemin rengi). */
  bg: string;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* Arka balon: üst sağda ikinci katman */}
      <Rect
        x={8}
        y={3.6}
        width={12.6}
        height={8.6}
        rx={4.3}
        stroke={color}
        strokeWidth={1.6}
      />
      {/* Ön balon: kuyruklu, zemini örterek derinlik verir */}
      <Rect
        x={3}
        y={7.6}
        width={15.6}
        height={9.8}
        rx={4.9}
        fill={bg}
        stroke={color}
        strokeWidth={1.7}
      />
      <Path
        d="M7 17.4v2.6l3.4-2.6"
        fill={bg}
        stroke={color}
        strokeWidth={1.7}
        strokeLinejoin="round"
      />
      <Circle cx={8.2} cy={12.5} r={1.05} fill={color} />
      <Circle cx={11.7} cy={12.5} r={1.05} fill={color} />
      <Circle cx={15.2} cy={12.5} r={1.05} fill={color} />
    </Svg>
  );
}
