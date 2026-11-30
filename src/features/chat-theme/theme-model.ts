/**
 * Sohbet kişiselleştirme teması.
 *
 * `null` değerler "uygulama varsayılanı" demektir; kullanıcı yalnızca
 * değiştirdiği alanları doldurur, gerisi açık/koyu tema renklerinden
 * türetilir. Bu sayede açık ve koyu mod desteği bozulmaz.
 */

export type ChatThemeImage = {
  /** R2/Supabase storage yolu (publicMediaUrl ile çözülür). */
  path: string;
  /** Hazır public URL — çevrimdışı önizleme için saklanır. */
  url: string;
  /** Kapak çerçevesine göre piksel kayması (±160 ile sınırlı). */
  offsetX: number;
  offsetY: number;
  /** 1 = kapak, >1 yakınlaştırma. */
  scale: number;
  /** Üstteki karartma katmanı 0..1 (fotoğraf okunabilirliği). */
  dim: number;
};

export type ChatThemeBackground =
  | { kind: 'color'; color: string }
  | { kind: 'gradient'; from: string; to: string }
  | { kind: 'image'; image: ChatThemeImage };

export type ChatThemeHeader = {
  /** Arka plan rengi (8 haneli hex ile alfa da taşınabilir). */
  bg: string | null;
  text: string | null;
  icon: string | null;
  subtitle: string | null;
};

export type ChatThemeBubble = {
  bg: string | null;
  text: string | null;
  /** Saat + "düzenlendi" gibi ikincil metin. */
  meta: string | null;
};

export type ChatThemeOutgoing = ChatThemeBubble & {
  /** İletildi/okundu tik işareti. */
  tick: string | null;
};

export type ChatThemeComposer = {
  bg: string | null;
  /** Giriş kutusu zemini. */
  input: string | null;
  inputText: string | null;
  placeholder: string | null;
  /** Gönder butonu zemini + üstündeki ikon. */
  send: string | null;
  sendText: string | null;
  /** Ataç/emoji/mikrofon ikonları. */
  icon: string | null;
  /** Giriş kutusu köşe yarıçapı (px). */
  radius: number | null;
  /** Giriş kutusu kenarlık rengi. */
  border: string | null;
};

export type ChatTheme = {
  version: 1;
  name?: string;
  background: ChatThemeBackground;
  /** Zemin üstündeki okunabilirlik katmanı. */
  scrim: string | null;
  scrimOpacity: number;
  header: ChatThemeHeader;
  outgoing: ChatThemeOutgoing;
  incoming: ChatThemeBubble;
  composer: ChatThemeComposer;
};

/** Kullanıcı tercihleri: tüm sohbetler için varsayılan + sohbet bazlı istisnalar. */
export type ChatThemePrefs = {
  default: ChatTheme | null;
  /** conversation_id -> tema (null kayıt = bu sohbette varsayılana dön). */
  overrides: Record<string, ChatTheme>;
};

export const EMPTY_CHAT_THEME_PREFS: ChatThemePrefs = { default: null, overrides: {} };

export function isChatTheme(value: unknown): value is ChatTheme {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const v = value as Partial<ChatTheme>;
  return v.version === 1 && Boolean(v.background) && typeof v.background === 'object';
}

export function parseChatThemePrefs(raw: unknown): ChatThemePrefs {
  if (!raw || typeof raw !== 'object') {
    return EMPTY_CHAT_THEME_PREFS;
  }
  const rec = raw as { default?: unknown; overrides?: unknown };
  const overrides: Record<string, ChatTheme> = {};
  if (rec.overrides && typeof rec.overrides === 'object') {
    for (const [key, value] of Object.entries(rec.overrides as Record<string, unknown>)) {
      if (isChatTheme(value)) {
        overrides[key] = value;
      }
    }
  }
  return {
    default: isChatTheme(rec.default) ? rec.default : null,
    overrides,
  };
}

// ---------------------------------------------------------------------------
// Hazır tema galerisi — her biri tam renk seti içerir; kullanıcı üzerine
// yazabilir (null alanlar varsayılana düşer).
// ---------------------------------------------------------------------------

type PresetSeed = {
  name: string;
  background: ChatThemeBackground;
  scrim?: string;
  scrimOpacity?: number;
  header?: Partial<ChatThemeHeader>;
  outgoing?: Partial<ChatThemeOutgoing>;
  incoming?: Partial<ChatThemeBubble>;
  composer?: Partial<ChatThemeComposer>;
};

function preset(seed: PresetSeed): ChatTheme {
  return {
    version: 1,
    name: seed.name,
    background: seed.background,
    scrim: seed.scrim ?? null,
    scrimOpacity: seed.scrimOpacity ?? 0,
    header: { bg: null, text: null, icon: null, subtitle: null, ...seed.header },
    outgoing: { bg: null, text: null, meta: null, tick: null, ...seed.outgoing },
    incoming: { bg: null, text: null, meta: null, ...seed.incoming },
    composer: {
      bg: null,
      input: null,
      inputText: null,
      placeholder: null,
      send: null,
      sendText: null,
      icon: null,
      radius: null,
      border: null,
      ...seed.composer,
    },
  };
}

export const CHAT_THEME_PRESETS: ChatTheme[] = [
  preset({
    name: 'Ocean Blue',
    background: { kind: 'gradient', from: '#0B3D91', to: '#1E6FD9' },
    scrim: '#04122B',
    scrimOpacity: 0.18,
    header: { bg: 'rgba(4,18,43,0.72)', text: '#EAF2FF', icon: '#EAF2FF', subtitle: 'rgba(234,242,255,0.65)' },
    outgoing: { bg: '#FFFFFF', text: '#0B3D91', meta: 'rgba(11,61,145,0.55)', tick: '#1D4ED8' },
    incoming: { bg: 'rgba(255,255,255,0.92)', text: '#0F172A', meta: 'rgba(15,23,42,0.5)' },
    composer: { bg: 'rgba(4,18,43,0.6)', input: 'rgba(255,255,255,0.14)', inputText: '#F1F5FF', placeholder: 'rgba(241,245,255,0.5)', send: '#FFFFFF', sendText: '#1D4ED8', icon: '#EAF2FF' },
  }),
  preset({
    name: 'Midnight Dark',
    background: { kind: 'color', color: '#0B1020' },
    scrim: '#000000',
    scrimOpacity: 0.12,
    header: { bg: '#070B14', text: '#E6EBF7', icon: '#E6EBF7', subtitle: 'rgba(230,235,247,0.55)' },
    outgoing: { bg: '#4169F5', text: '#FFFFFF', meta: 'rgba(255,255,255,0.65)', tick: '#BFDBFE' },
    incoming: { bg: '#1B2640', text: '#F1F5FF', meta: 'rgba(241,245,255,0.5)' },
    composer: { bg: '#070B14', input: '#1B2640', inputText: '#F1F5FF', placeholder: 'rgba(241,245,255,0.4)', send: '#4169F5', sendText: '#FFFFFF', icon: '#A2AEC7' },
  }),
  preset({
    name: 'Sunset',
    background: { kind: 'gradient', from: '#FF7A59', to: '#C94B8C' },
    scrim: '#3B0F2E',
    scrimOpacity: 0.22,
    header: { bg: 'rgba(40,8,30,0.66)', text: '#FFF1F2', icon: '#FFF1F2', subtitle: 'rgba(255,241,242,0.6)' },
    outgoing: { bg: '#FFF7ED', text: '#7C2D12', meta: 'rgba(124,45,18,0.5)', tick: '#C2410C' },
    incoming: { bg: 'rgba(255,255,255,0.9)', text: '#431407', meta: 'rgba(67,20,7,0.5)' },
    composer: { bg: 'rgba(40,8,30,0.55)', input: 'rgba(255,255,255,0.16)', inputText: '#FFF7ED', placeholder: 'rgba(255,247,237,0.55)', send: '#FFF7ED', sendText: '#BE123C', icon: '#FFF1F2' },
  }),
  preset({
    name: 'Lavender',
    background: { kind: 'gradient', from: '#8B7CF6', to: '#C4B5FD' },
    scrim: '#2E1065',
    scrimOpacity: 0.16,
    header: { bg: 'rgba(46,16,101,0.6)', text: '#F5F3FF', icon: '#F5F3FF', subtitle: 'rgba(245,243,255,0.6)' },
    outgoing: { bg: '#FFFFFF', text: '#4C1D95', meta: 'rgba(76,29,149,0.5)', tick: '#6D28D9' },
    incoming: { bg: 'rgba(255,255,255,0.9)', text: '#1E1B4B', meta: 'rgba(30,27,75,0.5)' },
    composer: { bg: 'rgba(46,16,101,0.55)', input: 'rgba(255,255,255,0.16)', inputText: '#F5F3FF', placeholder: 'rgba(245,243,255,0.55)', send: '#FFFFFF', sendText: '#6D28D9', icon: '#F5F3FF' },
  }),
  preset({
    name: 'Rose',
    background: { kind: 'color', color: '#FDF2F8' },
    header: { bg: '#FFFFFF', text: '#831843', icon: '#831843', subtitle: 'rgba(131,24,67,0.55)' },
    outgoing: { bg: '#E11D63', text: '#FFFFFF', meta: 'rgba(255,255,255,0.7)', tick: '#FBCFE8' },
    incoming: { bg: '#FFFFFF', text: '#500724', meta: 'rgba(80,7,36,0.45)' },
    composer: { bg: '#FFFFFF', input: '#FCE7F3', inputText: '#500724', placeholder: 'rgba(80,7,36,0.4)', send: '#E11D63', sendText: '#FFFFFF', icon: '#9F1239' },
  }),
  preset({
    name: 'Emerald',
    background: { kind: 'color', color: '#ECFDF5' },
    header: { bg: '#FFFFFF', text: '#064E3B', icon: '#064E3B', subtitle: 'rgba(6,78,59,0.55)' },
    outgoing: { bg: '#059669', text: '#FFFFFF', meta: 'rgba(255,255,255,0.75)', tick: '#A7F3D0' },
    incoming: { bg: '#FFFFFF', text: '#022C22', meta: 'rgba(2,44,34,0.45)' },
    composer: { bg: '#FFFFFF', input: '#D1FAE5', inputText: '#022C22', placeholder: 'rgba(2,44,34,0.4)', send: '#059669', sendText: '#FFFFFF', icon: '#065F46' },
  }),
  preset({
    name: 'Graphite',
    background: { kind: 'color', color: '#18181B' },
    scrim: '#000000',
    scrimOpacity: 0.1,
    header: { bg: '#09090B', text: '#F4F4F5', icon: '#F4F4F5', subtitle: 'rgba(244,244,245,0.5)' },
    outgoing: { bg: '#3F3F46', text: '#FAFAFA', meta: 'rgba(250,250,250,0.55)', tick: '#A1A1AA' },
    incoming: { bg: '#27272A', text: '#FAFAFA', meta: 'rgba(250,250,250,0.5)' },
    composer: { bg: '#09090B', input: '#27272A', inputText: '#FAFAFA', placeholder: 'rgba(250,250,250,0.4)', send: '#FAFAFA', sendText: '#18181B', icon: '#D4D4D8' },
  }),
  preset({
    name: 'Minimal White',
    background: { kind: 'color', color: '#FFFFFF' },
    header: { bg: '#FFFFFF', text: '#18181B', icon: '#18181B', subtitle: 'rgba(24,24,27,0.5)' },
    outgoing: { bg: '#18181B', text: '#FFFFFF', meta: 'rgba(255,255,255,0.6)', tick: '#D4D4D8' },
    incoming: { bg: '#F4F4F5', text: '#18181B', meta: 'rgba(24,24,27,0.45)' },
    composer: { bg: '#FFFFFF', input: '#F4F4F5', inputText: '#18181B', placeholder: 'rgba(24,24,27,0.4)', send: '#18181B', sendText: '#FFFFFF', icon: '#52525B' },
  }),
  preset({
    name: 'Aurora',
    background: { kind: 'gradient', from: '#0EA5E9', to: '#8B5CF6' },
    scrim: '#0B1030',
    scrimOpacity: 0.2,
    header: { bg: 'rgba(11,16,48,0.66)', text: '#F0F9FF', icon: '#F0F9FF', subtitle: 'rgba(240,249,255,0.6)' },
    outgoing: { bg: '#FFFFFF', text: '#1E1B4B', meta: 'rgba(30,27,75,0.5)', tick: '#6366F1' },
    incoming: { bg: 'rgba(255,255,255,0.92)', text: '#0F172A', meta: 'rgba(15,23,42,0.5)' },
    composer: { bg: 'rgba(11,16,48,0.55)', input: 'rgba(255,255,255,0.16)', inputText: '#F0F9FF', placeholder: 'rgba(240,249,255,0.55)', send: '#FFFFFF', sendText: '#4338CA', icon: '#F0F9FF' },
  }),
  preset({
    name: 'Karadeniz',
    background: { kind: 'gradient', from: '#14532D', to: '#166534' },
    scrim: '#04170C',
    scrimOpacity: 0.22,
    header: { bg: 'rgba(4,23,12,0.7)', text: '#F0FDF4', icon: '#F0FDF4', subtitle: 'rgba(240,253,244,0.6)' },
    outgoing: { bg: '#F0FDF4', text: '#14532D', meta: 'rgba(20,83,45,0.55)', tick: '#16A34A' },
    incoming: { bg: 'rgba(255,255,255,0.9)', text: '#052E16', meta: 'rgba(5,46,22,0.5)' },
    composer: { bg: 'rgba(4,23,12,0.6)', input: 'rgba(255,255,255,0.14)', inputText: '#F0FDF4', placeholder: 'rgba(240,253,244,0.5)', send: '#F0FDF4', sendText: '#15803D', icon: '#F0FDF4' },
  }),
];
