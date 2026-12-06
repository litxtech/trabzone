import { forwardRef, useMemo, type RefObject } from 'react';
import Svg, {
  ClipPath,
  Defs,
  G,
  Image as SvgImage,
  Rect,
  Text as SvgText,
} from 'react-native-svg';

import { fontFamilies } from '@/theme/typography';

import { CAPS_DEFAULT_ZONES } from '../constants';
import type { CapsTemplate, CapsZone } from '../types';

export type CapsTextStyle = {
  fill: string;
  stroke: string;
  bold: boolean;
  align: 'left' | 'center' | 'right';
  /** Şablon temel boyutunun çarpanı. */
  scale: number;
  uppercase: boolean;
};

export const CAPS_DEFAULT_TEXT_STYLE: CapsTextStyle = {
  fill: '#FFFFFF',
  stroke: '#000000',
  bold: true,
  align: 'center',
  scale: 1,
  uppercase: true,
};

type Props = {
  template: CapsTemplate;
  /** publicMediaUrl('caps', template.image_path) — çözülmüş adres. */
  imageUrl: string;
  topText: string;
  bottomText: string;
  style?: Partial<CapsTextStyle>;
  /** Önizleme genişliği (px); dışa aktarma ayrıca CAPS_EXPORT_SIZE ile yapılır. */
  displayWidth: number;
  /**
   * Kaynak görselin en/boy oranı (w/h). Şablon caps'leri kare (1); kullanıcı
   * yüklemelerinde görselin kendi oranı korunur.
   */
  ratio?: number;
  svgRef?: RefObject<Svg | null>;
  /**
   * Yalnızca metin katmanı (şeffaf zemin): video caps'te yazının ffmpeg
   * `overlay` filtresiyle videoya yakılacağı PNG'yi üretir.
   */
  overlayOnly?: boolean;
};

/** Metni alan genişliğine göre satırlara böler (Türkçe karakter uyumlu). */
function wrapCapsText(text: string, fontSize: number, maxWidth: number, maxLines = 4): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return [];
  }
  const charW = (ch: string) => {
    if (ch === ' ') return fontSize * 0.32;
    const upper = /[A-ZÇĞİÖŞÜ0-9]/.test(ch);
    return fontSize * (upper ? 0.68 : 0.55);
  };
  const lines: string[] = [];
  let current = '';
  let currentW = 0;
  for (const word of cleaned.split(' ')) {
    const wordW = [...word].reduce((acc, ch) => acc + charW(ch), 0);
    const spaceW = current ? fontSize * 0.32 : 0;
    if (currentW + spaceW + wordW > maxWidth && current) {
      lines.push(current);
      current = word;
      currentW = wordW;
      if (lines.length >= maxLines) {
        break;
      }
    } else {
      current = current ? `${current} ${word}` : word;
      currentW += spaceW + wordW;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/** Uzun metin taşmasın diye sığana kadar font boyutunu küçültür. */
function fitLines(
  text: string,
  zoneW: number,
  zoneH: number,
  baseSize: number,
): { lines: string[]; fontSize: number } {
  let fontSize = baseSize;
  for (let i = 0; i < 7; i += 1) {
    const lines = wrapCapsText(text, fontSize, zoneW);
    const blockH = lines.length * fontSize * 1.16;
    if (lines.length <= 4 && blockH <= zoneH) {
      return { lines, fontSize };
    }
    fontSize *= 0.88;
  }
  return { lines: wrapCapsText(text, fontSize, zoneW).slice(0, 4), fontSize };
}

function zoneOf(zones: CapsZone[] | undefined, key: 'top' | 'bottom'): CapsZone {
  return (
    zones?.find((zone) => zone.key === key) ??
    CAPS_DEFAULT_ZONES.find((zone) => zone.key === key)!
  );
}

function ZoneText({
  zone,
  text,
  width,
  height,
  style,
}: {
  zone: CapsZone;
  text: string;
  width: number;
  height: number;
  style: CapsTextStyle;
}) {
  const zoneW = zone.w * width;
  const zoneH = zone.h * height;
  const prepared = style.uppercase ? text.toLocaleUpperCase('tr-TR') : text;
  const base = Math.min(width * 0.115, zoneH * 0.42) * style.scale;
  const { lines, fontSize } = useMemo(
    () => fitLines(prepared, zoneW - width * 0.02, zoneH, base),
    [prepared, zoneW, zoneH, base, width],
  );
  if (lines.length === 0) {
    return null;
  }
  const lineH = fontSize * 1.16;
  const blockH = lines.length * lineH;
  const startY = zone.y * height + (zoneH - blockH) / 2 + fontSize * 0.88;
  const anchor = style.align === 'left' ? 'start' : style.align === 'right' ? 'end' : 'middle';
  const x =
    style.align === 'left'
      ? zone.x * width
      : style.align === 'right'
        ? (zone.x + zone.w) * width
        : (zone.x + zone.w / 2) * width;

  return (
    <G>
      {lines.map((line, index) => (
        <SvgText
          key={`${index}-${line.slice(0, 8)}`}
          x={x}
          y={startY + index * lineH}
          fill={style.fill}
          stroke={style.stroke}
          strokeWidth={Math.max(1.5, fontSize * 0.075)}
          strokeLinejoin="round"
          fontSize={fontSize}
          fontFamily={style.bold ? fontFamilies.displayBold : fontFamilies.semibold}
          fontWeight={style.bold ? '800' : '600'}
          textAnchor={anchor}
        >
          {line}
        </SvgText>
      ))}
    </G>
  );
}

/**
 * CAPS önizleme + PNG üretim yüzeyi. Şablon görseli tam kare kaplanır;
-- üst/alt metin alanları şablonun zones tanımına göre yerleşir.
 */
export const CapsSvg = forwardRef<Svg, Props>(function CapsSvg(
  { template, imageUrl, topText, bottomText, style, displayWidth, ratio = 1, svgRef, overlayOnly = false },
  ref,
) {
  const size = displayWidth;
  const height = Math.round(size / Math.max(0.25, ratio));
  const resolved: CapsTextStyle = {
    ...CAPS_DEFAULT_TEXT_STYLE,
    ...style,
    ...(template.style?.fill ? { fill: template.style.fill } : {}),
    ...(template.style?.stroke ? { stroke: template.style.stroke } : {}),
    ...(template.style?.uppercase !== undefined
      ? { uppercase: template.style.uppercase }
      : {}),
    ...(template.style?.fontScale ? { scale: template.style.fontScale * (style?.scale ?? 1) } : {}),
  };

  return (
    <Svg
      ref={svgRef ?? ref}
      width={size}
      height={height}
      viewBox={`0 0 ${size} ${height}`}
    >
      <Defs>
        <ClipPath id="caps-clip">
          <Rect x={0} y={0} width={size} height={height} />
        </ClipPath>
      </Defs>
      <G clipPath="url(#caps-clip)">
        {overlayOnly ? null : (
          <Rect x={0} y={0} width={size} height={height} fill="#0B1020" />
        )}
        {overlayOnly ? null : (
          <SvgImage
            href={{ uri: imageUrl }}
            x={0}
            y={0}
            width={size}
            height={height}
            preserveAspectRatio="xMidYMid slice"
          />
        )}
        <ZoneText
          zone={zoneOf(template.zones, 'top')}
          text={topText}
          width={size}
          height={height}
          style={resolved}
        />
        <ZoneText
          zone={zoneOf(template.zones, 'bottom')}
          text={bottomText}
          width={size}
          height={height}
          style={resolved}
        />
      </G>
    </Svg>
  );
});
