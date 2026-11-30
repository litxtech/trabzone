import { supabase } from '@/services/supabase/client';
import { appError } from '@/services/errors';
import { fail, ok, type Result } from '@/utils/result';

import {
  parseChatThemePrefs,
  type ChatTheme,
  type ChatThemePrefs,
} from './theme-model';

async function currentUserId(): Promise<string | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/** Kullanıcının sohbet tema tercihlerini (varsayılan + sohbet bazlı) getirir. */
export async function fetchChatThemePrefs(): Promise<Result<ChatThemePrefs>> {
  const userId = await currentUserId();
  if (!userId) {
    return ok({ default: null, overrides: {} });
  }

  const { data, error } = await supabase
    .from('user_preferences')
    .select('chat_theme')
    .eq('user_id', userId)
    .maybeSingle<{ chat_theme: unknown }>();

  if (error) {
    return fail(appError('network'));
  }
  return ok(parseChatThemePrefs(data?.chat_theme));
}

/**
 * Tercihleri günceller. `patch` fonksiyonu mevcut tercihler üzerinde çalışır;
 * yarış koşullarını önlemek için okuma+yazma tek RPC yerine select→update
 * yapılır (kullanıcı eşzamanlı iki editör açmaz).
 */
export async function updateChatThemePrefs(
  patch: (current: ChatThemePrefs) => ChatThemePrefs,
): Promise<Result<ChatThemePrefs>> {
  const userId = await currentUserId();
  if (!userId) {
    return fail(appError('session_missing'));
  }

  const { data: row, error: readError } = await supabase
    .from('user_preferences')
    .select('chat_theme')
    .eq('user_id', userId)
    .maybeSingle<{ chat_theme: unknown }>();

  if (readError) {
    return fail(appError('network'));
  }

  const next = patch(parseChatThemePrefs(row?.chat_theme));

  // Atomik okuma+yazma RPC üzerinden: user_preferences'ta INSERT
  // policy'si olmadığı için upsert client'ta çalışmaz.
  const { data: saved, error: writeError } = await supabase.rpc(
    'chat_theme_prefs_save',
    { p_theme: next },
  );

  if (writeError) {
    return fail(appError('network'));
  }
  return ok(parseChatThemePrefs(saved ?? next));
}

/** Belirli bir sohbet için temayı kaydeder veya temizler (null = varsayılana dön). */
export async function saveConversationTheme(
  conversationId: string,
  theme: ChatTheme | null,
): Promise<Result<ChatThemePrefs>> {
  return updateChatThemePrefs((current) => {
    const overrides = { ...current.overrides };
    if (theme) {
      overrides[conversationId] = theme;
    } else {
      delete overrides[conversationId];
    }
    return { ...current, overrides };
  });
}

/** Tüm sohbetler için varsayılan temayı kaydeder veya temizler. */
export async function saveDefaultChatTheme(
  theme: ChatTheme | null,
): Promise<Result<ChatThemePrefs>> {
  return updateChatThemePrefs((current) => ({ ...current, default: theme }));
}
