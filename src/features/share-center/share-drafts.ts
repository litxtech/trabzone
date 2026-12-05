import AsyncStorage from '@react-native-async-storage/async-storage';

import type {
  ShareAssetRef,
  SharePostPayload,
  ShareReelPayload,
  ShareVideoPayload,
} from './share-types';

/**
 * Düzenleme aktarımı: durdurulan işin içeriği paylaşım ekranının taslak
 * alanına yazılır. Gönderi ekranının kendi taslak anahtarı kullanılır —
 * kullanıcı düzenlemeden vazgeçse bile içerik kaybolmaz. Reels ekranının
 * kalıcı taslağı olmadığı için ayrı bir aktarım anahtarı kullanılır.
 */

export const POST_DRAFT_PREFIX = 'trabzone.compose.post.draft.v1';
/** Topluluk Masası düzenleme aktarımı `CommunityComposer` tarafından okunur. */
export const COMMUNITY_DRAFT_PREFIX = 'trabzone.community.draft.v1';
const REEL_EDIT_DRAFT_KEY = 'trabzone.share-center.reel-edit.v1';
const VIDEO_EDIT_DRAFT_KEY = 'trabzone.share-center.video-edit.v1';

/** `compose/post.tsx` taslağını paylaşım merkezi işinden doldurur. */
export async function stagePostDraft(payload: SharePostPayload, userId: string): Promise<void> {
  const draft = {
    version: 1,
    body: payload.body,
    visibility: payload.visibility,
    city: payload.city,
    placeTag: payload.placeTag,
    assets: payload.assets.map((asset, index) => ({
      key: asset.key || `edit-${index}`,
      uri: asset.uri,
      mediaType: asset.mediaType,
      mimeType: asset.mimeType,
      fileName: asset.fileName,
      durationMs: asset.durationMs,
      width: asset.width,
      height: asset.height,
      fileSize: asset.fileSize,
    })),
    savedAt: Date.now(),
  };
  await AsyncStorage.setItem(`${POST_DRAFT_PREFIX}:${userId}`, JSON.stringify(draft));
}

export type CommunityDraft = { body: string; assets: ShareAssetRef[] };

/** Topluluk paylaşımı düzenleme aktarımını yazar (masa taslağı hesaba bağlıdır). */
export async function stageCommunityDraft(
  payload: SharePostPayload,
  userId: string,
): Promise<void> {
  const draft: CommunityDraft & { version: number; savedAt: number } = {
    version: 1,
    body: payload.body,
    assets: payload.assets,
    savedAt: Date.now(),
  };
  await AsyncStorage.setItem(`${COMMUNITY_DRAFT_PREFIX}:${userId}`, JSON.stringify(draft));
}

/**
 * Masa açılırken bekleyen düzenleme aktarımını okur (tek kullanımlık).
 * `CommunityComposer` mount'ta çağırır.
 */
export async function consumeCommunityDraft(userId: string): Promise<CommunityDraft | null> {
  const key = `${COMMUNITY_DRAFT_PREFIX}:${userId}`;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) {
      return null;
    }
    await AsyncStorage.removeItem(key).catch(() => undefined);
    const parsed = JSON.parse(raw) as (CommunityDraft & { version?: number }) | null;
    if (!parsed || parsed.version !== 1) {
      return null;
    }
    return { body: parsed.body ?? '', assets: parsed.assets ?? [] };
  } catch {
    return null;
  }
}

/** Reels düzenleme aktarımını yazar; ekran bir kez okuyup siler. */
export async function stageReelDraft(payload: ShareReelPayload): Promise<void> {
  await AsyncStorage.setItem(REEL_EDIT_DRAFT_KEY, JSON.stringify(payload));
}

/**
 * Reels ekranı açılırken bekleyen düzenleme aktarımını okur (tek kullanımlık).
 * Eski tarihli aktarımlar da döner; payload tazeliği ekranda görünür.
 */
export async function consumeReelDraft(): Promise<ShareReelPayload | null> {
  try {
    const raw = await AsyncStorage.getItem(REEL_EDIT_DRAFT_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as ShareReelPayload | null;
    if (!parsed || parsed.kind !== 'reel' || !parsed.video?.uri) {
      await AsyncStorage.removeItem(REEL_EDIT_DRAFT_KEY).catch(() => undefined);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function clearReelDraft(): Promise<void> {
  await AsyncStorage.removeItem(REEL_EDIT_DRAFT_KEY).catch(() => undefined);
}

/** Uzun video düzenleme aktarımını yazar; ekran bir kez okuyup siler. */
export async function stageVideoDraft(payload: ShareVideoPayload): Promise<void> {
  await AsyncStorage.setItem(VIDEO_EDIT_DRAFT_KEY, JSON.stringify(payload));
}

export async function consumeVideoDraft(): Promise<ShareVideoPayload | null> {
  try {
    const raw = await AsyncStorage.getItem(VIDEO_EDIT_DRAFT_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as ShareVideoPayload | null;
    if (!parsed || parsed.kind !== 'video' || !parsed.video?.uri) {
      await AsyncStorage.removeItem(VIDEO_EDIT_DRAFT_KEY).catch(() => undefined);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function clearVideoDraft(): Promise<void> {
  await AsyncStorage.removeItem(VIDEO_EDIT_DRAFT_KEY).catch(() => undefined);
}
