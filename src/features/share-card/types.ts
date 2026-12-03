export type ShareCardFormatId = 'square' | 'portrait' | 'story';

export type ShareCardTemplateId =
  | 'x-minimal'
  | 'clean-white'
  | 'premium-glass'
  | 'aurora'
  | 'editorial'
  | 'spotlight'
  | 'photo-focus'
  | 'quote'
  | 'breaking-news'
  | 'karadeniz';

export type ShareCardTone = 'light' | 'dark';
export type ShareCardImagePosition = 'center' | 'top' | 'bottom';
export type ShareCardKind = 'post' | 'news' | 'live';

export type ShareCardQuote = {
  id: string;
  authorName: string;
  username: string;
  avatarUrl: string | null;
  text: string;
  createdAt: string | null;
};

export type ShareCardFormat = {
  id: ShareCardFormatId;
  label: string;
  width: number;
  height: number;
};

export type ShareCardMediaOption = {
  id: string;
  uri: string;
  width: number | null;
  height: number | null;
  isVideo: boolean;
  label: string;
};

export type ShareCardData = {
  postId: string;
  kind: ShareCardKind;
  headline: string | null;
  body: string;
  authorName: string;
  username: string;
  avatarUrl: string | null;
  verified: boolean;
  isFounder: boolean;
  isSupporter: boolean;
  categoryLabel: string | null;
  location: string | null;
  publishedAt: string | null;
  metrics: string | null;
  verificationLabel: string | null;
  sourceName: string | null;
  media: ShareCardMediaOption[];
  link: string;
  deepLink: string | null;
};

export type ShareCardSettings = {
  templateId: ShareCardTemplateId;
  formatId: ShareCardFormatId;
  tone: ShareCardTone;
  text: string;
  mediaId: string | null;
  imagePosition: ShareCardImagePosition;
  showLogo: boolean;
  showQr: boolean;
  quote: ShareCardQuote | null;
};
