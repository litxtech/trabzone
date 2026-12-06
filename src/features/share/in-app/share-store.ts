import { create } from 'zustand';

import type { CapsPost } from '@/features/caps/types';
import type { FeedPost } from '@/features/feed/services/feed-service';
import type { Reel } from '@/features/reels/services/reels-service';

/** Uygulama içi paylaşım paneline taşınabilen içerik. */
export type ShareableContent =
  | { kind: 'post'; post: FeedPost }
  | { kind: 'reel'; reel: Reel }
  | { kind: 'caps'; caps: CapsPost };

type InAppShareState = {
  content: ShareableContent | null;
  open: (content: ShareableContent) => void;
  close: () => void;
};

/**
 * "Trabzone içinde paylaş" panelinin açık içeriği. Dış paylaşım
 * (`share-action.ts`) ile tamamen ayrı çalışır; panel `(app)/_layout`'a
 * mount edilen `InAppShareHost` tarafından çizilir.
 */
export const useInAppShareStore = create<InAppShareState>((set) => ({
  content: null,
  open: (content) => set({ content }),
  close: () => set({ content: null }),
}));

export function openInAppShare(content: ShareableContent) {
  useInAppShareStore.getState().open(content);
}
