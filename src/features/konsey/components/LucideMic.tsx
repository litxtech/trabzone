import Svg, { Line, Path } from 'react-native-svg';

/**
 * Lucide `mic` / `mic-off` simgeleri — 24'lük ızgara, 2 çizgi kalınlığı,
 * yuvarlak uçlar. `lucide-react-native` bağımlılığı eklemeden aynı
 * geometriyi çizer (react-native-svg zaten kurulu).
 */
export function LucideMic({
  size = 24,
  color,
  off = false,
  strokeWidth = 2,
}: {
  size?: number;
  color: string;
  /** mic-off varyantı: üstünden çapraz çizgi geçer. */
  off?: boolean;
  strokeWidth?: number;
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {off ? (
        <>
          <Line x1="2" x2="22" y1="2" y2="22" />
          <Path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2" />
          <Path d="M5 10v2a7 7 0 0 0 12 5" />
          <Path d="M15 9.34V5a3 3 0 0 0-5.68-1.33" />
          <Path d="M9 9v3a3 3 0 0 0 5.12 2.12" />
          <Line x1="12" x2="12" y1="19" y2="22" />
        </>
      ) : (
        <>
          <Path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
          <Path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <Line x1="12" x2="12" y1="19" y2="22" />
        </>
      )}
    </Svg>
  );
}
