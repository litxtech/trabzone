import Svg, { Line, Path } from 'react-native-svg';

export function StudioMic({ color }: { color: string }) {
  return (
    <Svg width={28} height={28} viewBox="0 0 28 28" fill="none">
      <Path
        fill={color}
        fillRule="evenodd"
        d="M9 7a5 5 0 0 1 10 0v6a5 5 0 0 1-10 0Zm2.5.5v1.4h5V7.5Zm0 3v1.4h5v-1.4Z"
      />
      <Path
        d="M5.8 12.5v.8a8.2 8.2 0 0 0 16.4 0v-.8M14 21.5V25m-3 0h6"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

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
