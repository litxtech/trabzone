import type { Theme } from '@/theme/themes';
import { hexWithAlpha, readableTextOn } from './color-utils';
import type {
  ChatTheme,
  ChatThemeBackground,
  ChatThemeBubble,
  ChatThemeComposer,
  ChatThemeHeader,
  ChatThemeOutgoing,
} from './theme-model';

/**
 * Sohbet ekranında kullanılan somut renkler. `null` kalan alanlar uygulamanın
 * açık/koyu tema renklerinden türetilir — tema sadece override eder.
 */
export type ResolvedChatTheme = {
  /** Mesaj alanının arka planı (liste + balonlar arası boşluk). */
  areaBg: ChatThemeBackground | 'default';
  scrim: string | null;
  scrimOpacity: number;
  header: {
    bg: string;
    text: string;
    icon: string;
    subtitle: string;
  };
  outgoing: {
    bg: string;
    text: string;
    meta: string;
    tick: string;
  };
  incoming: {
    bg: string;
    text: string;
    meta: string;
    tick: string;
  };
  composer: {
    bg: string;
    input: string;
    inputText: string;
    placeholder: string;
    send: string;
    sendText: string;
    icon: string;
    radius: number;
    border: string | null;
  };
};

function firstNonNull(...values: (string | null | undefined)[]): string | null {
  for (const v of values) {
    if (typeof v === 'string' && v.trim().length > 0) {
      return v;
    }
  }
  return null;
}

/** Tek bir balon grubunun (gelen/giden) rengi — null ise uygulama varsayılanı. */
export function resolveBubble(
  theme: Theme,
  bubble: ChatThemeBubble | ChatThemeOutgoing,
  isOutgoing: boolean,
): { bg: string; text: string; meta: string; tick: string } {
  const fallbackBg = isOutgoing ? theme.colors.primary : theme.colors.surface;
  const fallbackText = isOutgoing ? '#FFFFFF' : theme.colors.text;
  const fallbackMeta = isOutgoing ? 'rgba(255,255,255,0.72)' : theme.colors.textTertiary;
  const bg = firstNonNull(bubble.bg) ?? fallbackBg;
  const text = firstNonNull(bubble.text) ?? fallbackText;
  const meta = firstNonNull(bubble.meta) ?? fallbackMeta;
  const tick =
    'tick' in bubble ? firstNonNull(bubble.tick) ?? firstNonNull(bubble.meta) ?? meta : meta;
  return { bg, text, meta, tick };
}

export function resolveHeader(
  theme: Theme,
  header: ChatThemeHeader,
  background: ChatThemeBackground | 'default',
): ResolvedChatTheme['header'] {
  const explicitBg = firstNonNull(header.bg);
  const areaBase =
    background === 'default'
      ? theme.colors.background
      : background.kind === 'image'
        ? '#000000'
        : areaBackgroundColor(background);
  const bg =
    explicitBg ??
    (background === 'default'
      ? theme.colors.background
      : background.kind === 'image'
        ? theme.colors.overlay
        : hexWithAlpha(areaBase, 0.94));
  const text = firstNonNull(header.text) ?? readableTextOn(explicitBg ?? areaBase);
  return {
    bg,
    text,
    icon: firstNonNull(header.icon) ?? text,
    subtitle: firstNonNull(header.subtitle) ?? hexWithAlpha(text, 0.62),
  };
}

export function resolveComposer(
  theme: Theme,
  composer: ChatThemeComposer,
): ResolvedChatTheme['composer'] {
  return {
    bg: firstNonNull(composer.bg) ?? theme.colors.surface,
    input: firstNonNull(composer.input) ?? theme.colors.surface,
    inputText: firstNonNull(composer.inputText) ?? theme.colors.text,
    placeholder: firstNonNull(composer.placeholder) ?? theme.colors.textTertiary,
    send: firstNonNull(composer.send) ?? theme.colors.primary,
    sendText: firstNonNull(composer.sendText) ?? '#FFFFFF',
    icon: firstNonNull(composer.icon) ?? theme.colors.textSecondary,
    radius: composer.radius ?? theme.radius.lg,
    border: composer.border ?? null,
  };
}

/**
 * Kullanıcı temasını uygulama temasına çözer. `null` tema → varsayılan
 * (null döner, çağıran mevcut stilleri kullanır).
 */
export function resolveChatTheme(
  theme: Theme,
  chatTheme: ChatTheme | null,
): ResolvedChatTheme | null {
  if (!chatTheme) {
    return null;
  }
  return {
    areaBg: chatTheme.background,
    scrim: chatTheme.scrim,
    scrimOpacity: chatTheme.scrimOpacity,
    header: resolveHeader(theme, chatTheme.header, chatTheme.background),
    outgoing: resolveBubble(theme, chatTheme.outgoing, true),
    incoming: resolveBubble(theme, chatTheme.incoming, false),
    composer: resolveComposer(theme, chatTheme.composer),
  };
}

/** Arka plan rengini (gradient'in ortası veya düz renk) hesaplar — önizleme için. */
export function areaBackgroundColor(bg: ChatThemeBackground | 'default'): string {
  if (bg === 'default') {
    return 'transparent';
  }
  if (bg.kind === 'color') {
    return bg.color;
  }
  if (bg.kind === 'gradient') {
    return bg.from;
  }
  return 'transparent';
}

/**
 * SafeAreaView gibi ekran genelinde tek renk gereken yerler için arka
 * planın temsilî opak rengi (status bar şeridi uyumu).
 */
export function areaBaseColor(bg: ChatThemeBackground | 'default'): string {
  if (bg === 'default') {
    return '#000000';
  }
  if (bg.kind === 'color') {
    return bg.color;
  }
  if (bg.kind === 'gradient') {
    return bg.from;
  }
  return '#000000';
}

export { hexWithAlpha };
