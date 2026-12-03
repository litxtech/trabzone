import { useId, useMemo, type RefObject } from 'react';
import { Platform } from 'react-native';
import Svg, {
  Circle,
  ClipPath,
  Defs,
  G,
  Image as SvgImage,
  Line,
  LinearGradient,
  Path,
  Polygon,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';

import { palette } from '@/theme/colors';
import { fontFamilies } from '@/theme/typography';
import { formatDateTimeTr, formatRelativeTr, formatShortDateTr } from '@/utils/date';

import { qrCodePath } from '../qr';
import type { ShareCardTemplate } from '../templates';
import { wrapCardText } from '../text';
import type {
  ShareCardData,
  ShareCardFormat,
  ShareCardImagePosition,
  ShareCardQuote,
  ShareCardSettings,
  ShareCardTone,
} from '../types';

const LOGO_SOURCE =
  Platform.OS === 'web'
    ? require('../../../../assets/brand/splash/logo-web.webp')
    : require('../../../../assets/brand/splash/splash-logo.png');

type CardPalette = {
  bg: readonly [string, string];
  surface: string;
  surfaceAlt: string;
  text: string;
  muted: string;
  accent: string;
  accent2: string;
  line: string;
  onAccent: string;
  imageBg: string;
};

type CardContext = {
  w: number;
  h: number;
  data: ShareCardData;
  settings: ShareCardSettings;
  tone: ShareCardTone;
  p: CardPalette;
  uid: string;
  pad: number;
  compact: boolean;
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase('tr-TR') ?? '')
    .join('');
}

function shorten(text: string, max: number): string {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…` : value;
}

function relativeDate(value: string | null): string {
  if (!value) return '';
  return formatRelativeTr(value) || formatShortDateTr(value);
}

function longDate(value: string | null): string {
  if (!value) return '';
  return formatDateTimeTr(value) || formatShortDateTr(value);
}

function coverAlign(position: ShareCardImagePosition): string {
  if (position === 'top') return 'xMidYMin slice';
  if (position === 'bottom') return 'xMidYMax slice';
  return 'xMidYMid slice';
}

function upperTr(value: string): string {
  return value.toLocaleUpperCase('tr-TR');
}

function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  let width = 0;
  for (const ch of text) {
    if (ch === ' ') {
      width += fontSize * 0.32;
      continue;
    }
    const upper = /[A-ZÇĞİÖŞÜ]/.test(ch);
    width += fontSize * (upper ? 0.68 : 0.56) * (bold ? 1.05 : 1);
  }
  return width;
}

function paletteFor(templateId: ShareCardTemplate['id'], tone: ShareCardTone): CardPalette {
  switch (templateId) {
    case 'x-minimal':
      return tone === 'light'
        ? {
            bg: ['#FFFFFF', '#F2F5FA'],
            surface: '#FFFFFF',
            surfaceAlt: '#F7F9FD',
            text: '#0B1020',
            muted: '#667085',
            accent: '#4169F5',
            accent2: '#8057F4',
            line: 'rgba(11,16,32,0.10)',
            onAccent: '#FFFFFF',
            imageBg: '#E8EEF8',
          }
        : {
            bg: ['#0B1020', '#111A2E'],
            surface: '#111A2E',
            surfaceAlt: '#16233D',
            text: '#F5F7FF',
            muted: '#9AA4BC',
            accent: '#7FD1FF',
            accent2: '#A78BFA',
            line: 'rgba(255,255,255,0.12)',
            onAccent: '#0B1020',
            imageBg: '#16233D',
          };
    case 'premium-glass':
      return {
        bg: ['#0B1020', '#16264B'],
        surface: 'rgba(255,255,255,0.08)',
        surfaceAlt: 'rgba(255,255,255,0.14)',
        text: '#FFFFFF',
        muted: '#D7DEEF',
        accent: '#7FD1FF',
        accent2: '#A78BFA',
        line: 'rgba(255,255,255,0.16)',
        onAccent: '#0B1020',
        imageBg: '#0B1020',
      };
    case 'editorial':
      return tone === 'light'
        ? {
            bg: ['#F7F9FD', '#E9EEF8'],
            surface: '#FFFFFF',
            surfaceAlt: '#EEF2FA',
            text: '#152039',
            muted: '#5D6880',
            accent: '#2F55D4',
            accent2: '#8057F4',
            line: '#D8E0EE',
            onAccent: '#FFFFFF',
            imageBg: '#E8EEF8',
          }
        : {
            bg: ['#0B1020', '#131B2E'],
            surface: '#131B2E',
            surfaceAlt: '#1A2440',
            text: '#F5F7FF',
            muted: '#9AA4BC',
            accent: '#7FD1FF',
            accent2: '#A78BFA',
            line: 'rgba(255,255,255,0.12)',
            onAccent: '#0B1020',
            imageBg: '#1A2440',
          };
    case 'photo-focus':
      return tone === 'light'
        ? {
            bg: ['#F7F9FD', '#E8EEF8'],
            surface: '#FFFFFF',
            surfaceAlt: '#EEF2FA',
            text: '#152039',
            muted: '#5D6880',
            accent: '#2F55D4',
            accent2: '#8057F4',
            line: 'rgba(21,32,57,0.12)',
            onAccent: '#FFFFFF',
            imageBg: '#E8EEF8',
          }
        : {
            bg: ['#0B1020', '#0F172A'],
            surface: 'rgba(8,12,24,0.78)',
            surfaceAlt: 'rgba(255,255,255,0.08)',
            text: '#FFFFFF',
            muted: '#AAB4CC',
            accent: '#7FD1FF',
            accent2: '#4169F5',
            line: 'rgba(255,255,255,0.14)',
            onAccent: '#0B1020',
            imageBg: '#111827',
          };
    case 'quote':
      return tone === 'light'
        ? {
            bg: ['#FFFFFF', '#F1EBFF'],
            surface: '#FFFFFF',
            surfaceAlt: '#F6F1FF',
            text: '#152039',
            muted: '#6B6478',
            accent: '#8057F4',
            accent2: '#4169F5',
            line: 'rgba(21,32,57,0.12)',
            onAccent: '#FFFFFF',
            imageBg: '#F1EBFF',
          }
        : {
            bg: ['#0B1020', '#1B1437'],
            surface: 'rgba(255,255,255,0.08)',
            surfaceAlt: 'rgba(167,139,250,0.14)',
            text: '#FFFFFF',
            muted: '#C9C2E8',
            accent: '#A78BFA',
            accent2: '#7FD1FF',
            line: 'rgba(255,255,255,0.14)',
            onAccent: '#0B1020',
            imageBg: '#1B1437',
          };
    case 'breaking-news':
      return {
        bg: ['#3B0D16', '#0B1020'],
        surface: 'rgba(255,255,255,0.08)',
        surfaceAlt: 'rgba(255,107,112,0.14)',
        text: '#FFFFFF',
        muted: '#F3C6CB',
        accent: '#FF6B70',
        accent2: '#FBBF24',
        line: 'rgba(255,255,255,0.16)',
        onAccent: '#0B1020',
        imageBg: '#1A0B0E',
      };
    case 'karadeniz':
      return {
        bg: ['#06283D', '#0B3B57'],
        surface: 'rgba(255,255,255,0.08)',
        surfaceAlt: 'rgba(127,209,255,0.14)',
        text: '#FFFFFF',
        muted: '#CFE8F2',
        accent: '#7FD1FF',
        accent2: '#3DD68C',
        line: 'rgba(255,255,255,0.14)',
        onAccent: '#0B1020',
        imageBg: '#0B2A3D',
      };
    case 'clean-white':
      return {
        bg: ['#FFFFFF', '#F3F6FC'],
        surface: '#FFFFFF',
        surfaceAlt: '#F2F5FA',
        text: '#0B1020',
        muted: '#667085',
        accent: '#2F55D4',
        accent2: '#8057F4',
        line: 'rgba(11,16,32,0.10)',
        onAccent: '#FFFFFF',
        imageBg: '#E8EEF8',
      };
    case 'aurora':
      return tone === 'light'
        ? {
            bg: ['#F6F9FF', '#E9EFFC'],
            surface: 'rgba(255,255,255,0.78)',
            surfaceAlt: 'rgba(255,255,255,0.92)',
            text: '#0B1020',
            muted: '#5D6880',
            accent: '#4169F5',
            accent2: '#8057F4',
            line: 'rgba(11,16,32,0.10)',
            onAccent: '#FFFFFF',
            imageBg: '#E4EBF8',
          }
        : {
            bg: ['#0B1020', '#1B2450'],
            surface: 'rgba(255,255,255,0.08)',
            surfaceAlt: 'rgba(255,255,255,0.14)',
            text: '#FFFFFF',
            muted: '#C6CFE4',
            accent: '#7FD1FF',
            accent2: '#A78BFA',
            line: 'rgba(255,255,255,0.14)',
            onAccent: '#0B1020',
            imageBg: '#16204A',
          };
    case 'spotlight':
      return tone === 'light'
        ? {
            bg: ['#FFFFFF', '#EEF1F6'],
            surface: '#FFFFFF',
            surfaceAlt: '#F1F4F9',
            text: '#0B1020',
            muted: '#667085',
            accent: '#0B1020',
            accent2: '#4169F5',
            line: 'rgba(11,16,32,0.12)',
            onAccent: '#FFFFFF',
            imageBg: '#E8EEF8',
          }
        : {
            bg: ['#0B1020', '#0E1424'],
            surface: '#101830',
            surfaceAlt: '#16203C',
            text: '#FFFFFF',
            muted: '#9AA4BC',
            accent: '#7FD1FF',
            accent2: '#A78BFA',
            line: 'rgba(255,255,255,0.12)',
            onAccent: '#0B1020',
            imageBg: '#16203C',
          };
    default:
      return paletteFor('x-minimal', tone);
  }
}

function selectedMedia(ctx: CardContext) {
  const { data, settings } = ctx;
  if (settings.templateId === 'quote') return null;
  return settings.mediaId ? data.media.find((item) => item.id === settings.mediaId) : data.media[0];
}

function cardText(ctx: CardContext): string {
  return ctx.settings.text.trim() || ctx.data.body;
}

function categoryText(data: ShareCardData): string {
  if (data.kind === 'live') return upperTr(data.categoryLabel ?? 'ANLIK GELİŞME');
  if (data.kind === 'news') return upperTr(data.categoryLabel ?? 'HABER');
  return upperTr(data.categoryLabel ?? 'GÖNDERİ');
}

function VerifiedBadge({ x, y, r, color }: { x: number; y: number; r: number; color: string }) {
  return (
    <G>
      <Circle cx={x} cy={y} r={r} fill={color} />
      <SvgText
        x={x}
        y={y + r * 0.42}
        fill={palette.white}
        fontSize={r * 1.2}
        fontWeight="800"
        textAnchor="middle"
      >
        ✓
      </SvgText>
    </G>
  );
}

function FounderBadgeMark({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <G>
      <Circle
        cx={x}
        cy={y}
        r={r}
        fill="#1B2A4A"
        stroke="#E9B949"
        strokeWidth={Math.max(1.5, r * 0.2)}
      />
      <SvgText
        x={x}
        y={y + r * 0.42}
        fill="#E9B949"
        fontSize={r * 1.15}
        fontWeight="800"
        textAnchor="middle"
      >
        ✓
      </SvgText>
    </G>
  );
}

function SupporterHeart({ x, y, r, color }: { x: number; y: number; r: number; color: string }) {
  const s = r * 0.95;
  return (
    <Path
      d={`M ${x} ${y + s * 0.55} C ${x - s * 1.35} ${y - s * 0.15} ${x - s * 0.85} ${y - s * 1.15} ${x} ${y - s * 0.3} C ${x + s * 0.85} ${y - s * 1.15} ${x + s * 1.35} ${y - s * 0.15} ${x} ${y + s * 0.55} Z`}
      fill={color}
    />
  );
}

function BrandMark({
  x,
  y,
  size,
  p,
  clipId,
}: {
  x: number;
  y: number;
  size: number;
  p: CardPalette;
  clipId: string;
}) {
  return (
    <G>
      <Defs>
        <LinearGradient id={`${clipId}-mark`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={p.accent} />
          <Stop offset="1" stopColor={p.accent2} />
        </LinearGradient>
        <ClipPath id={`${clipId}-markclip`}>
          <Rect x={x} y={y} width={size} height={size} rx={size * 0.24} />
        </ClipPath>
      </Defs>
      <Rect x={x} y={y} width={size} height={size} rx={size * 0.24} fill={`url(#${clipId}-mark)`} />
      <G clipPath={`url(#${clipId}-markclip)`}>
        <SvgImage
          href={LOGO_SOURCE}
          x={x}
          y={y}
          width={size}
          height={size}
          preserveAspectRatio="xMidYMid slice"
        />
      </G>
    </G>
  );
}

function BrandLockup({
  right,
  y,
  p,
  showLogo,
  compact,
  clipId,
  showDomain = true,
}: {
  right: number;
  y: number;
  p: CardPalette;
  showLogo: boolean;
  compact?: boolean;
  clipId: string;
  showDomain?: boolean;
}) {
  const logo = compact ? 40 : 52;
  const gap = compact ? 10 : 14;
  const fontSize = compact ? 26 : 34;
  const domainFont = compact ? 17 : 20;
  // Sağ kenara sabit hizalama: metin genişliği tahmini aşılırsa taşma sola
  // doğru olur, QR/logo bölgesine asla binmez.
  const wordWidth = estimateTextWidth('TRABZONE', fontSize, true) * 1.04;
  const textRight = right;
  const logoX = textRight - wordWidth - gap - (showLogo ? logo : 0);
  const wordBaseline = y + fontSize * 0.92;
  const domainBaseline = wordBaseline + domainFont * 1.5;

  return (
    <G>
      {showLogo ? <BrandMark x={logoX} y={y} size={logo} p={p} clipId={clipId} /> : null}
      <SvgText
        x={textRight}
        y={wordBaseline}
        fill={p.text}
        fontSize={fontSize}
        fontFamily={fontFamilies.displayBold}
        textAnchor="end"
      >
        TRABZONE
      </SvgText>
      {showDomain ? (
        <SvgText
          x={textRight}
          y={domainBaseline}
          fill={p.muted}
          fontSize={domainFont}
          fontFamily={fontFamilies.semibold}
          textAnchor="end"
        >
          trabzoneapp.com
        </SvgText>
      ) : null}
    </G>
  );
}

function QrBlock({ x, y, size, value }: { x: number; y: number; size: number; value: string }) {
  const quiet = size * 0.14;
  const inner = size - quiet * 2;
  const qr = useMemo(() => qrCodePath(value, inner, 'M'), [value, inner]);
  return (
    <G>
      <Rect x={x} y={y} width={size} height={size} rx={size * 0.18} fill={palette.white} />
      <G transform={`translate(${x + quiet} ${y + quiet})`}>
        <Path
          d={qr.path}
          stroke={palette.ink}
          strokeWidth={qr.cellSize}
          fill="none"
          strokeLinecap="butt"
        />
      </G>
    </G>
  );
}

function CommentQuote({
  x,
  y,
  w,
  quote,
  p,
  compact,
  clipId,
}: {
  x: number;
  y: number;
  w: number;
  quote: ShareCardQuote;
  p: CardPalette;
  compact?: boolean;
  clipId: string;
}) {
  const avatarSize = compact ? 56 : 72;
  const avatarX = x;
  const avatarY = y;
  const textX = avatarX + avatarSize + 22;
  const bodyW = w - (textX - x);
  const nameSize = compact ? 22 : 26;
  const metaSize = compact ? 16 : 18;
  const bodySize = compact ? 30 : 38;
  const bodyLine = bodySize * 1.26;
  const nameY = y + nameSize * 0.92;
  const metaY = nameY + metaSize + 5;
  const bodyTop = y + avatarSize + 16;
  const connX = x - (compact ? 24 : 30);
  const connTop = y - (compact ? 36 : 44);
  const connEndY = y + avatarSize * 0.5;
  const connElbowY = connEndY - (compact ? 30 : 38);
  const name = shorten(quote.authorName, 26);
  const meta = [`@${quote.username}`, relativeDate(quote.createdAt)].filter(Boolean).join('  ·  ');
  const { lines } = wrapCardText(quote.text, bodySize, bodyW, 2);

  return (
    <G>
      <Defs>
        <ClipPath id={`${clipId}-quoteavatar`}>
          <Circle cx={avatarX + avatarSize / 2} cy={avatarY + avatarSize / 2} r={avatarSize / 2} />
        </ClipPath>
      </Defs>
      <Path
        d={`M ${connX} ${connTop} L ${connX} ${connElbowY} Q ${connX} ${connEndY} ${x - 4} ${connEndY}`}
        stroke={p.accent}
        strokeWidth={compact ? 5 : 6}
        fill="none"
        opacity={0.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Polygon
        points={`${x + 8},${connEndY} ${x - 8},${connEndY - 10} ${x - 8},${connEndY + 10}`}
        fill={p.accent}
      />
      {quote.avatarUrl ? (
        <G clipPath={`url(#${clipId}-quoteavatar)`}>
          <Circle
            cx={avatarX + avatarSize / 2}
            cy={avatarY + avatarSize / 2}
            r={avatarSize / 2}
            fill={p.accent}
          />
          <SvgImage
            href={quote.avatarUrl}
            x={avatarX}
            y={avatarY}
            width={avatarSize}
            height={avatarSize}
            preserveAspectRatio="xMidYMid slice"
          />
        </G>
      ) : (
        <G>
          <Circle
            cx={avatarX + avatarSize / 2}
            cy={avatarY + avatarSize / 2}
            r={avatarSize / 2}
            fill={p.accent}
          />
          <SvgText
            x={avatarX + avatarSize / 2}
            y={avatarY + avatarSize / 2 + avatarSize * 0.14}
            fill={p.onAccent}
            fontSize={avatarSize * 0.4}
            fontFamily={fontFamilies.displayBold}
            textAnchor="middle"
          >
            {initials(quote.authorName) || '•'}
          </SvgText>
        </G>
      )}
      <SvgText
        x={textX}
        y={nameY}
        fill={p.text}
        fontSize={nameSize}
        fontFamily={fontFamilies.displayBold}
      >
        {name}
      </SvgText>
      <SvgText
        x={textX}
        y={metaY}
        fill={p.muted}
        fontSize={metaSize}
        fontFamily={fontFamilies.semibold}
      >
        {shorten(meta, 48)}
      </SvgText>
      {lines.map((line, index) => (
        <SvgText
          key={`quote-${index}-${line.slice(0, 10)}`}
          x={textX}
          y={bodyTop + index * bodyLine}
          fill={p.text}
          fontSize={bodySize}
          fontFamily={fontFamilies.semibold}
        >
          {line}
        </SvgText>
      ))}
    </G>
  );
}

function CardFooter({
  w,
  y,
  p,
  data,
  settings,
  compact,
  clipId,
}: {
  w: number;
  y: number;
  p: CardPalette;
  data: ShareCardData;
  settings: ShareCardSettings;
  compact?: boolean;
  clipId: string;
}) {
  const pad = compact ? 44 : 64;
  const metaFont = compact ? 20 : 24;
  const meta = [data.metrics, relativeDate(data.publishedAt)].filter(Boolean).join('  ·  ');
  const qrSize = compact ? 76 : 102;
  const right = w - pad;
  const qrX = settings.showQr ? right - qrSize : right;
  const brandGap = compact ? 34 : 30;
  const brandRight = settings.showQr ? qrX - brandGap : right;
  const quoteH = compact ? 154 : 190;
  const quoteY = y - quoteH - 12;

  return (
    <G>
      {settings.quote ? (
        <CommentQuote
          x={pad}
          y={quoteY}
          w={w - pad * 2}
          quote={settings.quote}
          p={p}
          compact={compact}
          clipId={clipId}
        />
      ) : null}
      <Line x1={pad} y1={y} x2={w - pad} y2={y} stroke={p.line} strokeWidth={2} />
      {meta ? (
        <SvgText
          x={pad}
          y={y + (compact ? 36 : 48)}
          fill={p.muted}
          fontSize={metaFont}
          fontFamily={fontFamilies.semibold}
        >
          {shorten(meta, compact ? 30 : 44)}
        </SvgText>
      ) : null}
      <BrandLockup
        right={brandRight}
        y={y + (compact ? 14 : 20)}
        p={p}
        showLogo={settings.showLogo}
        compact={compact}
        clipId={clipId}
        showDomain={!settings.showQr}
      />
      {settings.showQr ? (
        <QrBlock x={qrX} y={y + (compact ? 10 : 16)} size={qrSize} value={data.link} />
      ) : null}
    </G>
  );
}

function AuthorHeader({
  x,
  y,
  avatarUri,
  name,
  username,
  meta,
  verified,
  founder = false,
  supporter = false,
  p,
  avatarSize = 84,
  clipId,
}: {
  x: number;
  y: number;
  avatarUri: string | null;
  name: string;
  username: string;
  meta?: string | null;
  verified: boolean;
  founder?: boolean;
  supporter?: boolean;
  p: CardPalette;
  avatarSize?: number;
  clipId: string;
}) {
  const textX = x + avatarSize + 20;
  const nameSize = avatarSize * 0.44;
  const metaSize = avatarSize * 0.29;
  const shownName = shorten(name, 24);
  const badgeR = nameSize * 0.46;
  const badgeY = y - avatarSize * 0.42;
  const badgeStep = badgeR * 2 + 10;
  const badgeX = textX + estimateTextWidth(shownName, nameSize, true) + 18;
  const badgeXs = {
    verified: badgeX,
    founder: badgeX + (verified ? badgeStep : 0),
    supporter: badgeX + (verified ? badgeStep : 0) + (founder ? badgeStep : 0),
  };
  return (
    <G>
      <Defs>
        <ClipPath id={`${clipId}-avatar`}>
          <Circle cx={x + avatarSize / 2} cy={y - avatarSize / 2} r={avatarSize / 2} />
        </ClipPath>
      </Defs>
      {avatarUri ? (
        <G clipPath={`url(#${clipId}-avatar)`}>
          <Circle
            cx={x + avatarSize / 2}
            cy={y - avatarSize / 2}
            r={avatarSize / 2}
            fill={p.accent}
          />
          <SvgImage
            href={avatarUri}
            x={x}
            y={y - avatarSize}
            width={avatarSize}
            height={avatarSize}
            preserveAspectRatio="xMidYMid slice"
          />
        </G>
      ) : (
        <G>
          <Circle
            cx={x + avatarSize / 2}
            cy={y - avatarSize / 2}
            r={avatarSize / 2}
            fill={p.accent}
          />
          <SvgText
            x={x + avatarSize / 2}
            y={y - avatarSize / 2 + nameSize * 0.38}
            fill={p.onAccent}
            fontSize={nameSize}
            fontFamily={fontFamilies.displayBold}
            textAnchor="middle"
          >
            {initials(name) || '•'}
          </SvgText>
        </G>
      )}
      <SvgText
        x={textX}
        y={y - avatarSize * 0.26}
        fill={p.text}
        fontSize={nameSize}
        fontFamily={fontFamilies.displayBold}
      >
        {shownName}
      </SvgText>
      {verified ? (
        <VerifiedBadge x={badgeXs.verified} y={badgeY} r={badgeR} color={p.accent} />
      ) : null}
      {founder ? <FounderBadgeMark x={badgeXs.founder} y={badgeY} r={badgeR} /> : null}
      {supporter ? (
        <SupporterHeart x={badgeXs.supporter} y={badgeY} r={badgeR} color={p.accent2} />
      ) : null}
      <SvgText
        x={textX}
        y={y + avatarSize * 0.1}
        fill={p.muted}
        fontSize={metaSize}
        fontFamily={fontFamilies.semibold}
      >
        {shorten(`@${username}${meta ? `  ·  ${meta}` : ''}`, 46)}
      </SvgText>
    </G>
  );
}

function Wrapped({
  x,
  top,
  width,
  text,
  fontSize,
  lineHeight,
  maxLines,
  fill,
  fontFamily = fontFamilies.regular,
  weight,
  anchor,
}: {
  x: number;
  top: number;
  width: number;
  text: string;
  fontSize: number;
  lineHeight: number;
  maxLines: number;
  fill: string;
  fontFamily?: string;
  weight?: string;
  anchor?: 'start' | 'middle' | 'end';
}) {
  const { lines } = wrapCardText(text, fontSize, width, maxLines);
  return (
    <G>
      {lines.map((line, index) => (
        <SvgText
          key={`${index}-${line.slice(0, 12)}`}
          x={anchor === 'middle' ? x + width / 2 : x}
          y={top + fontSize * 0.92 + index * lineHeight}
          fill={fill}
          fontSize={fontSize}
          fontFamily={fontFamily}
          fontWeight={weight}
          textAnchor={anchor ?? 'start'}
        >
          {line}
        </SvgText>
      ))}
    </G>
  );
}

function MediaFrame({
  x,
  y,
  w,
  h,
  uri,
  isVideo,
  fit,
  position,
  p,
  radius = 28,
  clipId,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  uri: string | null;
  isVideo: boolean;
  fit: 'cover' | 'contain';
  position: ShareCardImagePosition;
  p: CardPalette;
  radius?: number;
  clipId: string;
}) {
  const preserve = fit === 'contain' ? 'xMidYMid meet' : coverAlign(position);
  return (
    <G>
      <Defs>
        <ClipPath id={`${clipId}-media`}>
          <Rect x={x} y={y} width={w} height={h} rx={radius} />
        </ClipPath>
      </Defs>
      <Rect x={x} y={y} width={w} height={h} rx={radius} fill={p.imageBg} />
      <G clipPath={`url(#${clipId}-media)`}>
        {uri ? (
          <SvgImage href={uri} x={x} y={y} width={w} height={h} preserveAspectRatio={preserve} />
        ) : (
          <G>
            <SvgText
              x={x + w / 2}
              y={y + h / 2}
              fill={p.muted}
              fontSize={Math.min(w, h) * 0.1}
              fontFamily={fontFamilies.displayBold}
              textAnchor="middle"
            >
              TRABZONE
            </SvgText>
          </G>
        )}
      </G>
      <Rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={radius}
        fill="none"
        stroke={p.line}
        strokeWidth={2}
      />
      {isVideo ? (
        <G>
          <Circle cx={x + 44} cy={y + h - 48} r={30} fill="rgba(7,11,20,0.62)" />
          <Polygon
            points={`${x + 34},${y + h - 64} ${x + 34},${y + h - 32} ${x + 58},${y + h - 48}`}
            fill={palette.white}
          />
        </G>
      ) : null}
    </G>
  );
}

function Pill({
  x,
  y,
  text,
  p,
  fill,
  color,
}: {
  x: number;
  y: number;
  text: string;
  p: CardPalette;
  fill?: string;
  color?: string;
}) {
  const fontSize = 22;
  const width = text.length * fontSize * 0.58 + 28;
  const height = 40;
  return (
    <G>
      <Rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx={height / 2}
        fill={fill ?? p.surfaceAlt}
        stroke={p.line}
        strokeWidth={1.5}
      />
      <SvgText
        x={x + width / 2}
        y={y + height * 0.68}
        fill={color ?? p.text}
        fontSize={fontSize}
        fontFamily={fontFamilies.semibold}
        textAnchor="middle"
      >
        {shorten(text, 26)}
      </SvgText>
    </G>
  );
}

function XMinimal(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const bodySize = compact ? 36 : h > 1500 ? 48 : 44;
  const lineHeight = bodySize * 1.34;
  const headerY = pad + 84;
  const bodyTop = headerY + 52;
  const footerY = h - (compact ? 118 : 148);
  const mediaH = hasMedia ? Math.min(h * (compact ? 0.3 : 0.38), compact ? 180 : 340) : 0;
  const bodyBottom = hasMedia ? footerY - mediaH - 30 : footerY - 20;
  const minLines = compact ? 2 : 4;
  const maxLines = Math.max(minLines, Math.floor((bodyBottom - bodyTop) / lineHeight));
  const main = data.kind !== 'post' && data.headline ? data.headline : cardText(ctx);
  const sub = data.kind !== 'post' && data.headline ? cardText(ctx) : null;
  const mainSize = data.kind !== 'post' && data.headline ? bodySize + 6 : bodySize;
  const mainWrap = wrapCardText(
    main,
    mainSize,
    w - pad * 2,
    Math.max(minLines, maxLines - (sub ? 2 : 0)),
  );
  const subTop = bodyTop + mainWrap.lines.length * (mainSize * 1.3) + 18;

  return (
    <G>
      {data.kind !== 'post' ? (
        <Pill x={pad} y={pad} text={categoryText(data)} p={p} fill={p.accent} color={p.onAccent} />
      ) : null}
      <AuthorHeader
        x={pad}
        y={headerY}
        avatarUri={data.avatarUrl}
        name={data.authorName}
        username={data.username}
        meta={[data.location, relativeDate(data.publishedAt)].filter(Boolean).join(' · ')}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 70 : 86}
        clipId={uid}
      />
      <Wrapped
        x={pad}
        top={bodyTop}
        width={w - pad * 2}
        text={main}
        fontSize={mainSize}
        lineHeight={mainSize * 1.3}
        maxLines={mainWrap.lines.length || 1}
        fill={p.text}
        fontFamily={
          data.kind !== 'post' && data.headline ? fontFamilies.displayBold : fontFamilies.regular
        }
        weight={data.kind !== 'post' && data.headline ? '700' : undefined}
      />
      {sub ? (
        <Wrapped
          x={pad}
          top={subTop}
          width={w - pad * 2}
          text={sub}
          fontSize={bodySize - 6}
          lineHeight={lineHeight}
          maxLines={Math.max(2, maxLines - mainWrap.lines.length - 1)}
          fill={p.muted}
        />
      ) : null}
      {media ? (
        <MediaFrame
          x={pad}
          y={footerY - mediaH}
          w={w - pad * 2}
          h={mediaH}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          clipId={uid}
        />
      ) : null}
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function PremiumGlass(ctx: CardContext) {
  const { w, h, data, settings, p, uid, compact } = ctx;
  const cardX = compact ? 40 : 64;
  const cardY = compact ? 44 : 64;
  const cardW = w - cardX * 2;
  const cardH = h - cardY * 2;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const innerX = cardX + (compact ? 34 : 48);
  const innerW = cardW - (compact ? 68 : 96);
  const mediaH = hasMedia ? Math.min(cardH * (compact ? 0.4 : 0.46), compact ? 210 : 400) : 0;
  const bodyTop = cardY + (compact ? 150 : 188);
  const bodySize = compact ? 34 : h > 1500 ? 46 : 42;
  const lineHeight = bodySize * 1.32;
  const footerLocal = cardY + cardH - (compact ? 104 : 132);
  const textBottom = footerLocal - (hasMedia ? mediaH + 24 : 0);
  const minLines = compact ? 2 : 4;
  const maxLines = Math.max(minLines, Math.floor((textBottom - bodyTop) / lineHeight));
  const main = data.kind !== 'post' && data.headline ? data.headline : cardText(ctx);
  const sub = data.kind !== 'post' && data.headline ? cardText(ctx) : null;
  const mainSize = data.kind !== 'post' && data.headline ? bodySize + 6 : bodySize;
  const mainWrap = wrapCardText(
    main,
    mainSize,
    innerW,
    Math.max(minLines, maxLines - (sub ? 2 : 0)),
  );
  const subTop = bodyTop + mainWrap.lines.length * (mainSize * 1.28) + 16;

  return (
    <G>
      <Circle cx={w * 0.88} cy={h * 0.1} r={h * 0.2} fill={p.accent} opacity={0.16} />
      <Circle cx={w * 0.06} cy={h * 0.92} r={h * 0.18} fill={p.accent2} opacity={0.14} />
      <Rect
        x={cardX}
        y={cardY}
        width={cardW}
        height={cardH}
        rx={compact ? 32 : 42}
        fill={p.surface}
        stroke={p.line}
        strokeWidth={2}
      />
      <Rect
        x={cardX + 2}
        y={cardY + 2}
        width={cardW - 4}
        height={cardH * 0.32}
        rx={compact ? 30 : 40}
        fill={p.surfaceAlt}
        opacity={0.55}
      />
      {data.kind !== 'post' ? (
        <Pill
          x={innerX}
          y={cardY + (compact ? 92 : 116)}
          text={categoryText(data)}
          p={p}
          fill={p.accent}
          color={p.onAccent}
        />
      ) : null}
      <AuthorHeader
        x={innerX}
        y={cardY + (compact ? 132 : 168)}
        avatarUri={data.avatarUrl}
        name={data.authorName}
        username={data.username}
        meta={relativeDate(data.publishedAt)}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 66 : 80}
        clipId={uid}
      />
      <Wrapped
        x={innerX}
        top={bodyTop}
        width={innerW}
        text={main}
        fontSize={mainSize}
        lineHeight={mainSize * 1.28}
        maxLines={mainWrap.lines.length || 1}
        fill={p.text}
        fontFamily={
          data.kind !== 'post' && data.headline ? fontFamilies.displayBold : fontFamilies.regular
        }
        weight={data.kind !== 'post' && data.headline ? '700' : undefined}
      />
      {sub ? (
        <Wrapped
          x={innerX}
          top={subTop}
          width={innerW}
          text={sub}
          fontSize={bodySize - 6}
          lineHeight={lineHeight}
          maxLines={Math.max(2, maxLines - mainWrap.lines.length - 1)}
          fill={p.muted}
        />
      ) : null}
      {media ? (
        <MediaFrame
          x={innerX}
          y={footerLocal - mediaH}
          w={innerW}
          h={mediaH}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          radius={compact ? 22 : 28}
          clipId={uid}
        />
      ) : null}
      <CardFooter
        w={w}
        y={footerLocal}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function Editorial(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const sideMedia = hasMedia && !compact;
  const mediaH = hasMedia ? (compact ? Math.min(h * 0.3, 180) : h > 1500 ? 420 : 360) : 0;
  const mediaW = sideMedia ? Math.round((w - pad * 2) * 0.44) : w - pad * 2;
  const textW = sideMedia ? w - pad * 2 - mediaW - 44 : w - pad * 2;
  const top = pad + (compact ? 92 : 122);
  const footerY = h - (compact ? 116 : 146);
  const headline = data.headline ?? shorten(cardText(ctx), 110);
  const headlineSize = compact ? 40 : h > 1500 ? 72 : 60;
  const bodySize = compact ? 30 : h > 1500 ? 42 : 38;
  const headlineWrap = wrapCardText(headline, headlineSize, textW, compact ? 2 : 4);
  const bodyTop = top + headlineWrap.lines.length * headlineSize * 1.1 + 24;
  const mediaTop = compact ? footerY - mediaH - 18 : top;
  const mediaBottomLimit = compact ? footerY - 18 : footerY - 8;
  const mediaDrawH = Math.min(mediaH, mediaBottomLimit - mediaTop);
  const maxLines = Math.max(
    compact ? 2 : 3,
    Math.floor((footerY - (compact && hasMedia ? mediaH + 24 : 0) - bodyTop) / (bodySize * 1.34)),
  );

  return (
    <G>
      <Rect x={0} y={0} width={w} height={compact ? 12 : 18} fill={p.accent} />
      <Pill x={pad} y={pad} text={categoryText(data)} p={p} fill={p.accent} color={p.onAccent} />
      <G>
        {headlineWrap.lines.map((line, index) => (
          <SvgText
            key={`hl-${index}`}
            x={pad}
            y={top + index * headlineSize * 1.1}
            fill={p.text}
            fontSize={headlineSize}
            fontFamily={fontFamilies.displayBold}
          >
            {line}
          </SvgText>
        ))}
      </G>
      <Wrapped
        x={pad}
        top={bodyTop}
        width={textW}
        text={data.headline ? cardText(ctx) : data.body}
        fontSize={bodySize}
        lineHeight={bodySize * 1.34}
        maxLines={maxLines}
        fill={p.muted}
      />
      {media && mediaDrawH > 80 ? (
        <MediaFrame
          x={sideMedia ? w - pad - mediaW : pad}
          y={mediaTop}
          w={mediaW}
          h={Math.max(120, mediaDrawH)}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          radius={compact ? 24 : 32}
          clipId={uid}
        />
      ) : null}
      <AuthorHeader
        x={pad}
        y={footerY - (compact ? 72 : 88)}
        avatarUri={data.avatarUrl}
        name={data.sourceName ?? data.authorName}
        username={data.username}
        meta={longDate(data.publishedAt)}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 60 : 72}
        clipId={uid}
      />
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function PhotoFocus(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const imageH = hasMedia ? (compact ? h * 0.52 : h > 1500 ? h * 0.64 : h * 0.62) : 0;
  const bodyTop = hasMedia ? imageH + pad : pad + 120;
  const footerY = h - (compact ? 112 : 140);
  const panelY = hasMedia ? imageH : 0;
  const bodySize = compact ? 30 : h > 1500 ? 46 : 42;
  const lineHeight = bodySize * 1.34;
  const maxLines = Math.max(2, Math.floor((footerY - (bodyTop + 30) - 54) / lineHeight));
  const name = data.authorName;

  return (
    <G>
      {hasMedia && media ? (
        <G>
          <Defs>
            <ClipPath id={`${uid}-photo`}>
              <Rect x={0} y={0} width={w} height={imageH} />
            </ClipPath>
            <LinearGradient id={`${uid}-scrim`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="rgba(7,11,20,0.18)" />
              <Stop offset="0.62" stopColor="rgba(7,11,20,0.05)" />
              <Stop offset="1" stopColor="rgba(7,11,20,0.72)" />
            </LinearGradient>
          </Defs>
          <G clipPath={`url(#${uid}-photo)`}>
            <SvgImage
              href={media.uri}
              x={0}
              y={0}
              width={w}
              height={imageH}
              preserveAspectRatio="xMidYMid slice"
            />
            <Rect x={0} y={0} width={w} height={imageH} fill={`url(#${uid}-scrim)`} />
          </G>
          {media.isVideo ? (
            <G>
              <Circle cx={w / 2} cy={imageH / 2} r={compact ? 52 : 66} fill="rgba(7,11,20,0.55)" />
              <Polygon
                points={`${w / 2 - 18},${imageH / 2 - 26} ${w / 2 - 18},${imageH / 2 + 26} ${w / 2 + 30},${imageH / 2}`}
                fill={palette.white}
              />
            </G>
          ) : null}
          <AuthorHeader
            x={pad}
            y={imageH - (compact ? 78 : 96)}
            avatarUri={data.avatarUrl}
            name={name}
            username={data.username}
            meta={relativeDate(data.publishedAt)}
            verified={data.verified}
            founder={data.isFounder}
            supporter={data.isSupporter}
            p={{
              ...p,
              text: palette.white,
              muted: 'rgba(255,255,255,0.78)',
              line: 'rgba(255,255,255,0.16)',
            }}
            avatarSize={compact ? 62 : 76}
            clipId={uid}
          />
        </G>
      ) : null}
      <Rect x={0} y={panelY} width={w} height={h - panelY} fill={p.surface} />
      <Wrapped
        x={pad}
        top={bodyTop + 26}
        width={w - pad * 2}
        text={
          data.kind !== 'post' && data.headline
            ? `${data.headline}\n${cardText(ctx)}`
            : cardText(ctx)
        }
        fontSize={bodySize}
        lineHeight={lineHeight}
        maxLines={maxLines}
        fill={p.text}
        fontFamily={
          data.kind !== 'post' && data.headline ? fontFamilies.displayBold : fontFamilies.regular
        }
        weight={data.kind !== 'post' && data.headline ? '700' : undefined}
      />
      {!hasMedia ? (
        <AuthorHeader
          x={pad}
          y={headerlessAuthorY(ctx)}
          avatarUri={data.avatarUrl}
          name={name}
          username={data.username}
          meta={relativeDate(data.publishedAt)}
          verified={data.verified}
          founder={data.isFounder}
          supporter={data.isSupporter}
          p={p}
          avatarSize={compact ? 58 : 70}
          clipId={uid}
        />
      ) : null}
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function headerlessAuthorY(ctx: CardContext): number {
  return ctx.pad + 78;
}

function Quote(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const quoteSize = compact ? 34 : h > 1500 ? 66 : 58;
  const lineHeight = quoteSize * 1.28;
  const textW = w - pad * 2 - (compact ? 80 : 120);
  const maxLines = compact ? 4 : h > 1500 ? 8 : 7;
  const top = compact ? h * 0.15 : h * 0.16;
  const footerY = h - (compact ? 120 : 150);

  return (
    <G>
      <Circle cx={w * 0.12} cy={h * 0.12} r={h * 0.16} fill={p.accent} opacity={0.14} />
      <Circle cx={w * 0.9} cy={h * 0.86} r={h * 0.18} fill={p.accent2} opacity={0.12} />
      <SvgText
        x={pad}
        y={pad + 70}
        fill={p.accent}
        fontSize={compact ? 120 : 150}
        fontFamily={fontFamilies.displayBold}
        opacity={0.9}
      >
        “
      </SvgText>
      <Wrapped
        x={pad + (compact ? 24 : 36)}
        top={top}
        width={textW}
        text={cardText(ctx)}
        fontSize={quoteSize}
        lineHeight={lineHeight}
        maxLines={maxLines}
        fill={p.text}
        fontFamily={fontFamilies.displayBold}
        weight="700"
      />
      <AuthorHeader
        x={pad}
        y={footerY - (compact ? 70 : 86)}
        avatarUri={data.avatarUrl}
        name={data.authorName}
        username={data.username}
        meta={relativeDate(data.publishedAt)}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 58 : 70}
        clipId={uid}
      />
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function BreakingNews(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const mediaH = hasMedia && h >= 760 ? (h > 1500 ? h * 0.4 : h >= 1200 ? h * 0.34 : h * 0.28) : 0;
  const bodyTop = (compact ? 86 : 104) + 44;
  const footerY = h - (compact ? 116 : 146);
  const textW = w - pad * 2;
  const headline = data.headline ?? shorten(data.body, 120);
  const headlineSize = compact ? 54 : h > 1500 ? 78 : 66;
  const bodySize = compact ? 34 : h > 1500 ? 44 : 40;
  const headlineWrap = wrapCardText(headline, headlineSize, textW, compact ? 3 : 4);
  const bodyStart = bodyTop + headlineWrap.lines.length * headlineSize * 1.08 + 22;
  const maxLines = Math.max(
    compact ? 3 : 4,
    Math.floor((footerY - (hasMedia ? mediaH + 24 : 0) - bodyStart) / (bodySize * 1.34)),
  );

  return (
    <G>
      <Rect x={0} y={0} width={w} height={compact ? 86 : 104} fill={p.accent} />
      <SvgText
        x={pad}
        y={(compact ? 86 : 104) - 30}
        fill={palette.ink}
        fontSize={compact ? 40 : 48}
        fontFamily={fontFamilies.displayBold}
      >
        {data.kind === 'live' ? 'ANLIK GELİŞME' : upperTr(data.categoryLabel ?? 'SON DAKİKA')}
      </SvgText>
      {data.verificationLabel ? (
        <Pill
          x={w - pad - 320}
          y={(compact ? 86 : 104) - 52}
          text={data.verificationLabel}
          p={{
            ...p,
            surfaceAlt: 'rgba(7,11,20,0.72)',
            text: palette.ink,
            line: 'rgba(7,11,20,0.2)',
          }}
          fill="rgba(7,11,20,0.72)"
          color={palette.ink}
        />
      ) : null}
      <G>
        {headlineWrap.lines.map((line, index) => (
          <SvgText
            key={`bn-${index}`}
            x={pad}
            y={bodyTop + index * headlineSize * 1.08}
            fill={p.text}
            fontSize={headlineSize}
            fontFamily={fontFamilies.displayBold}
          >
            {line}
          </SvgText>
        ))}
      </G>
      <Wrapped
        x={pad}
        top={bodyStart}
        width={textW}
        text={data.headline ? data.body : data.body}
        fontSize={bodySize}
        lineHeight={bodySize * 1.34}
        maxLines={maxLines}
        fill={p.muted}
      />
      {media && mediaH > 0 ? (
        <MediaFrame
          x={pad}
          y={footerY - mediaH}
          w={w - pad * 2}
          h={mediaH}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          radius={compact ? 24 : 30}
          clipId={uid}
        />
      ) : null}
      <AuthorHeader
        x={pad}
        y={footerY - (compact ? 70 : 86)}
        avatarUri={data.avatarUrl}
        name={data.sourceName ?? data.authorName}
        username={data.username}
        meta={[data.location, relativeDate(data.publishedAt)].filter(Boolean).join(' · ')}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 58 : 70}
        clipId={uid}
      />
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function Karadeniz(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const waveY = compact ? h * 0.72 : h * 0.7;
  const footerY = h - (compact ? 116 : 146);
  const bodyTop = compact ? pad + 150 : pad + 190;
  const bodySize = compact ? 36 : h > 1500 ? 48 : 44;
  const lineHeight = bodySize * 1.34;
  const textW = w - pad * 2 - (hasMedia ? Math.round((w - pad * 2) * 0.36) : 0);
  const maxLines = Math.max(4, Math.floor((footerY - bodyTop - 40) / lineHeight));

  return (
    <G>
      <Path
        d={`M0 ${waveY} C ${w * 0.18} ${waveY - 60}, ${w * 0.34} ${waveY + 40}, ${w * 0.52} ${waveY - 10} S ${w * 0.86} ${waveY + 55}, ${w} ${waveY - 25} L ${w} ${h} L 0 ${h} Z`}
        fill={p.accent2}
        opacity={0.16}
      />
      <Path
        d={`M0 ${waveY + 60} C ${w * 0.22} ${waveY + 10}, ${w * 0.4} ${waveY + 90}, ${w * 0.6} ${waveY + 45} S ${w * 0.88} ${waveY + 110}, ${w} ${waveY + 55} L ${w} ${h} L 0 ${h} Z`}
        fill={p.accent}
        opacity={0.12}
      />
      <Circle cx={w * 0.82} cy={h * 0.16} r={compact ? 90 : 120} fill={p.accent} opacity={0.12} />
      {data.kind !== 'post' ? (
        <Pill x={pad} y={pad} text={categoryText(data)} p={p} fill={p.accent} color={p.onAccent} />
      ) : null}
      <AuthorHeader
        x={pad}
        y={compact ? pad + 92 : pad + 118}
        avatarUri={data.avatarUrl}
        name={data.authorName}
        username={data.username}
        meta={relativeDate(data.publishedAt)}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 64 : 78}
        clipId={uid}
      />
      <Wrapped
        x={pad}
        top={bodyTop}
        width={textW}
        text={
          data.kind !== 'post' && data.headline
            ? `${data.headline}\n${cardText(ctx)}`
            : cardText(ctx)
        }
        fontSize={bodySize}
        lineHeight={lineHeight}
        maxLines={maxLines}
        fill={p.text}
        fontFamily={
          data.kind !== 'post' && data.headline ? fontFamilies.displayBold : fontFamilies.regular
        }
        weight={data.kind !== 'post' && data.headline ? '700' : undefined}
      />
      {media ? (
        <MediaFrame
          x={w - pad - Math.round((w - pad * 2) * 0.36)}
          y={bodyTop - 10}
          w={Math.round((w - pad * 2) * 0.36)}
          h={Math.min(footerY - bodyTop + 10, compact ? 300 : 420)}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          radius={compact ? 24 : 30}
          clipId={uid}
        />
      ) : null}
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function CleanWhite(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const bodySize = compact ? 36 : h > 1500 ? 50 : 44;
  const lineHeight = bodySize * 1.32;
  const headerY = pad + (compact ? 64 : 84);
  const bodyTop = headerY + 56;
  const footerY = h - (compact ? 114 : 142);
  const quoteReserve = settings.quote ? (compact ? 170 : 206) : 0;
  const limitY = footerY - quoteReserve;
  const mediaW = w - pad * 2;
  const imgRatio =
    media?.width && media?.height && media.height > 0 ? media.width / media.height : null;
  const minLines = 2;
  const availH = limitY - bodyTop - (minLines * lineHeight + 8);
  const ratioH = imgRatio ? mediaW / imgRatio : Infinity;
  const maxH = Math.min(h * (compact ? 0.62 : 0.8), availH);
  const mediaH =
    hasMedia && maxH >= 110 ? Math.min(Math.max(ratioH, compact ? 210 : 320), maxH) : 0;
  const showMedia = media !== null && mediaH >= 90;
  const bodyBottom = showMedia ? limitY - mediaH - 22 : limitY - 16;
  const maxLines = Math.max(minLines, Math.floor((bodyBottom - bodyTop) / lineHeight));
  const main = data.kind !== 'post' && data.headline ? data.headline : cardText(ctx);
  const sub = data.kind !== 'post' && data.headline ? cardText(ctx) : null;
  const mainWrap = wrapCardText(main, bodySize, w - pad * 2, Math.max(2, maxLines - (sub ? 2 : 0)));
  const subTop = bodyTop + mainWrap.lines.length * lineHeight + 14;

  return (
    <G>
      <Rect x={0} y={0} width={w} height={compact ? 8 : 12} fill={p.accent} />
      {data.kind !== 'post' ? (
        <Pill x={pad} y={pad} text={categoryText(data)} p={p} fill={p.accent} color={p.onAccent} />
      ) : null}
      <AuthorHeader
        x={pad}
        y={headerY}
        avatarUri={data.avatarUrl}
        name={data.authorName}
        username={data.username}
        meta={[data.location, relativeDate(data.publishedAt)].filter(Boolean).join(' · ')}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 62 : 76}
        clipId={uid}
      />
      <Wrapped
        x={pad}
        top={bodyTop}
        width={w - pad * 2}
        text={main}
        fontSize={bodySize}
        lineHeight={lineHeight}
        maxLines={mainWrap.lines.length || 1}
        fill={p.text}
        fontFamily={fontFamilies.bold}
      />
      {sub ? (
        <Wrapped
          x={pad}
          top={subTop}
          width={w - pad * 2}
          text={sub}
          fontSize={bodySize - 6}
          lineHeight={lineHeight}
          maxLines={Math.max(2, maxLines - mainWrap.lines.length - 1)}
          fill={p.muted}
        />
      ) : null}
      {showMedia && media ? (
        <MediaFrame
          x={pad}
          y={limitY - mediaH}
          w={w - pad * 2}
          h={mediaH}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          radius={compact ? 18 : 24}
          clipId={uid}
        />
      ) : null}
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function Aurora(ctx: CardContext) {
  const { w, h, data, settings, p, uid, compact } = ctx;
  const cardX = compact ? 36 : 56;
  const cardY = compact ? 40 : 56;
  const cardW = w - cardX * 2;
  const cardH = h - cardY * 2;
  const innerX = cardX + (compact ? 28 : 40);
  const innerW = cardW - (compact ? 56 : 80);
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const mediaH = hasMedia ? Math.min(cardH * (compact ? 0.34 : 0.4), compact ? 190 : 340) : 0;
  const footerLocal = cardY + cardH - (compact ? 100 : 126);
  const bodyTop = cardY + (compact ? 118 : 148);
  const bodySize = compact ? 32 : h > 1500 ? 44 : 40;
  const lineHeight = bodySize * 1.3;
  const textBottom = footerLocal - (hasMedia ? mediaH + 20 : 0);
  const maxLines = Math.max(compact ? 2 : 3, Math.floor((textBottom - bodyTop) / lineHeight));
  const main = data.kind !== 'post' && data.headline ? data.headline : cardText(ctx);
  const sub = data.kind !== 'post' && data.headline ? cardText(ctx) : null;
  const mainSize = data.kind !== 'post' && data.headline ? bodySize + 6 : bodySize;
  const mainWrap = wrapCardText(main, mainSize, innerW, Math.max(2, maxLines - (sub ? 2 : 0)));
  const subTop = bodyTop + mainWrap.lines.length * (mainSize * 1.28) + 16;

  return (
    <G>
      <Circle cx={w * 0.86} cy={h * 0.08} r={h * 0.22} fill={p.accent} opacity={0.18} />
      <Circle cx={w * 0.06} cy={h * 0.92} r={h * 0.2} fill={p.accent2} opacity={0.16} />
      <Circle cx={w * 0.5} cy={h * 0.02} r={h * 0.16} fill={p.accent2} opacity={0.1} />
      <Rect
        x={cardX}
        y={cardY}
        width={cardW}
        height={cardH}
        rx={compact ? 30 : 40}
        fill={p.surface}
        stroke={p.line}
        strokeWidth={2}
      />
      <Rect
        x={cardX + 2}
        y={cardY + 2}
        width={cardW - 4}
        height={cardH * 0.3}
        rx={compact ? 28 : 38}
        fill={p.surfaceAlt}
        opacity={0.6}
      />
      {data.kind !== 'post' ? (
        <Pill
          x={innerX}
          y={cardY + (compact ? 84 : 104)}
          text={categoryText(data)}
          p={p}
          fill={p.accent}
          color={p.onAccent}
        />
      ) : null}
      <AuthorHeader
        x={innerX}
        y={cardY + (compact ? 122 : 154)}
        avatarUri={data.avatarUrl}
        name={data.authorName}
        username={data.username}
        meta={relativeDate(data.publishedAt)}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 62 : 76}
        clipId={uid}
      />
      <Wrapped
        x={innerX}
        top={bodyTop}
        width={innerW}
        text={main}
        fontSize={mainSize}
        lineHeight={mainSize * 1.28}
        maxLines={mainWrap.lines.length || 1}
        fill={p.text}
        fontFamily={
          data.kind !== 'post' && data.headline ? fontFamilies.displayBold : fontFamilies.regular
        }
        weight={data.kind !== 'post' && data.headline ? '700' : undefined}
      />
      {sub ? (
        <Wrapped
          x={innerX}
          top={subTop}
          width={innerW}
          text={sub}
          fontSize={bodySize - 6}
          lineHeight={lineHeight}
          maxLines={Math.max(2, maxLines - mainWrap.lines.length - 1)}
          fill={p.muted}
        />
      ) : null}
      {media ? (
        <MediaFrame
          x={innerX}
          y={footerLocal - mediaH}
          w={innerW}
          h={mediaH}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          radius={compact ? 20 : 26}
          clipId={uid}
        />
      ) : null}
      <CardFooter
        w={w}
        y={footerLocal}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function Spotlight(ctx: CardContext) {
  const { w, h, data, settings, p, uid, pad, compact } = ctx;
  const media = selectedMedia(ctx);
  const hasMedia = Boolean(media);
  const footerY = h - (compact ? 112 : 140);
  const mediaH = hasMedia ? Math.min(h * (compact ? 0.3 : 0.36), compact ? 180 : 320) : 0;
  const authorY = pad + (compact ? 66 : 84);
  const textTop = authorY + (compact ? 78 : 96);
  const textW = w - pad * 2;
  const size = compact ? 38 : h > 1500 ? 62 : 52;
  const lineHeight = size * 1.24;
  const maxLines = Math.max(
    compact ? 3 : 5,
    Math.floor((footerY - (hasMedia ? mediaH + 20 : 0) - textTop) / lineHeight),
  );
  const text =
    data.kind !== 'post' && data.headline ? `${data.headline}\n${cardText(ctx)}` : cardText(ctx);

  return (
    <G>
      {data.kind !== 'post' ? (
        <Pill x={pad} y={pad} text={categoryText(data)} p={p} fill={p.accent2} color={p.onAccent} />
      ) : null}
      <AuthorHeader
        x={pad}
        y={authorY}
        avatarUri={data.avatarUrl}
        name={data.authorName}
        username={data.username}
        meta={relativeDate(data.publishedAt)}
        verified={data.verified}
        founder={data.isFounder}
        supporter={data.isSupporter}
        p={p}
        avatarSize={compact ? 46 : 56}
        clipId={uid}
      />
      <Rect
        x={pad}
        y={textTop - (compact ? 20 : 24)}
        width={compact ? 120 : 160}
        height={compact ? 5 : 7}
        rx={compact ? 2.5 : 3.5}
        fill={p.accent2}
      />
      <Wrapped
        x={pad}
        top={textTop}
        width={textW}
        text={text}
        fontSize={size}
        lineHeight={lineHeight}
        maxLines={maxLines}
        fill={p.text}
        fontFamily={fontFamilies.displayBold}
        weight="700"
      />
      {media ? (
        <MediaFrame
          x={pad}
          y={footerY - mediaH}
          w={w - pad * 2}
          h={mediaH}
          uri={media.uri}
          isVideo={media.isVideo}
          fit="cover"
          position={settings.imagePosition}
          p={p}
          radius={compact ? 18 : 24}
          clipId={uid}
        />
      ) : null}
      <CardFooter
        w={w}
        y={footerY}
        p={p}
        data={data}
        settings={settings}
        compact={compact}
        clipId={uid}
      />
    </G>
  );
}

function renderTemplate(ctx: CardContext, template: ShareCardTemplate) {
  switch (template.id) {
    case 'clean-white':
      return <CleanWhite {...ctx} />;
    case 'premium-glass':
      return <PremiumGlass {...ctx} />;
    case 'aurora':
      return <Aurora {...ctx} />;
    case 'spotlight':
      return <Spotlight {...ctx} />;
    case 'editorial':
      return <Editorial {...ctx} />;
    case 'photo-focus':
      return <PhotoFocus {...ctx} />;
    case 'quote':
      return <Quote {...ctx} />;
    case 'breaking-news':
      return <BreakingNews {...ctx} />;
    case 'karadeniz':
      return <Karadeniz {...ctx} />;
    case 'x-minimal':
    default:
      return <XMinimal {...ctx} />;
  }
}

export function ShareCardSvg({
  data,
  settings,
  format,
  template,
  displayWidth = 360,
  svgRef,
}: {
  data: ShareCardData;
  settings: ShareCardSettings;
  format: ShareCardFormat;
  template: ShareCardTemplate;
  displayWidth?: number;
  svgRef?: RefObject<Svg | null>;
}) {
  const uid = useId().replace(/:/g, '');
  const tone: ShareCardTone = template.tones.includes(settings.tone)
    ? settings.tone
    : (template.tones[0] ?? 'dark');
  const p = paletteFor(template.id, tone);
  const compact = format.height < 800;
  const pad = compact ? 48 : format.width < 700 ? 56 : 72;
  const displayHeight = (displayWidth * format.height) / format.width;
  const ctx: CardContext = {
    w: format.width,
    h: format.height,
    data,
    settings,
    tone,
    p,
    uid,
    pad,
    compact,
  };

  return (
    <Svg
      ref={svgRef}
      viewBox={`0 0 ${format.width} ${format.height}`}
      width={displayWidth}
      height={displayHeight}
    >
      <Defs>
        <LinearGradient id={`${uid}-bg`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={p.bg[0]} />
          <Stop offset="1" stopColor={p.bg[1]} />
        </LinearGradient>
      </Defs>
      <Rect x={0} y={0} width={format.width} height={format.height} fill={`url(#${uid}-bg)`} />
      {renderTemplate(ctx, template)}
    </Svg>
  );
}
