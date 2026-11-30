import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import {
  fetchChatThemePrefs,
  saveConversationTheme,
  saveDefaultChatTheme,
} from './chat-theme-service';
import type { ChatTheme, ChatThemePrefs } from './theme-model';

export const chatThemeKeys = {
  prefs: ['chat-theme', 'prefs'] as const,
};

export function useChatThemePrefs() {
  return useQuery<ChatThemePrefs>({
    queryKey: chatThemeKeys.prefs,
    queryFn: async () => {
      const result = await fetchChatThemePrefs();
      if (!result.ok) {
        throw result.error;
      }
      return result.data;
    },
    staleTime: 60_000,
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
  return useMutation({
    mutationFn: (theme: ChatTheme | null) => save(theme),
    onSuccess: (prefs) => {
      if (prefs.ok) {
        queryClient.setQueryData(chatThemeKeys.prefs, prefs.data);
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
