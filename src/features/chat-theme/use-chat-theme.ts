import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuthStore } from '@/stores/auth-store';

import { cachedChatThemePrefs, writeChatThemeCache } from './chat-theme-cache';
import {
  fetchChatThemePrefs,
  saveConversationTheme,
  saveDefaultChatTheme,
} from './chat-theme-service';
import type { ChatTheme, ChatThemePrefs } from './theme-model';

export const chatThemeKeys = {
  // Kullanıcı kimliği anahtarın parçası: aynı cihazda hesap değişince bir
  // önceki hesabın teması yeni hesapta bir an bile görünmez.
  prefs: (userId: string | null) => ['chat-theme', 'prefs', userId ?? 'anon'] as const,
};

export function useChatThemePrefs() {
  const userId = useAuthStore((state) => state.session?.user?.id ?? null);
  // Cihaz önbelleği ilk karede senkron okunur: ağ yanıtı beklenirken ekran
  // varsayılan arka planla çizilip sonra seçili temaya sıçramaz.
  const cached = userId ? cachedChatThemePrefs(userId) : undefined;
  return useQuery<ChatThemePrefs>({
    queryKey: chatThemeKeys.prefs(userId),
    queryFn: async () => {
      const result = await fetchChatThemePrefs();
      if (!result.ok) {
        throw result.error;
      }
      if (userId) {
        writeChatThemeCache(userId, result.data);
      }
      return result.data;
    },
    staleTime: 60_000,
    initialData: cached?.prefs,
    // Kaydın yaşı korunur: bayatsa sorgu arka planda tazelenir ama ilk kare
    // yine de doğru temayla boyanır.
    initialDataUpdatedAt: cached?.savedAt,
  });
}

/** Sohbette uygulanacak tema: önce sohbet override'ı, yoksa global varsayılan. */
export function resolveChatTheme(
  prefs: ChatThemePrefs | undefined,
  conversationId: string | null,
): ChatTheme | null {
  if (!prefs) {
    return null;
  }
  if (conversationId && prefs.overrides[conversationId]) {
    return prefs.overrides[conversationId];
  }
  return prefs.default;
}

function useThemeSaveMutation(
  save: (theme: ChatTheme | null) => ReturnType<typeof saveConversationTheme>,
) {
  const queryClient = useQueryClient();
  const userId = useAuthStore((state) => state.session?.user?.id ?? null);
  return useMutation({
    mutationFn: (theme: ChatTheme | null) => save(theme),
    onSuccess: (prefs) => {
      if (prefs.ok) {
        queryClient.setQueryData(chatThemeKeys.prefs(userId), prefs.data);
        if (userId) {
          writeChatThemeCache(userId, prefs.data);
        }
      }
    },
  });
}

export function useSaveConversationTheme(conversationId: string) {
  return useThemeSaveMutation((theme) => saveConversationTheme(conversationId, theme));
}

export function useSaveDefaultChatTheme() {
  return useThemeSaveMutation((theme) => saveDefaultChatTheme(theme));
}
