import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { appError } from '@/services/errors';
import { rpcError } from '@/services/rpc';
import { supabase } from '@/services/supabase/client';
import { postgresChannel } from '@/services/supabase/realtime';
import { fail, ok, type Result } from '@/utils/result';

/** Odadaki "yansıtma" durumu — tek satır, lider tarafından yazılır. */
export type RoomPlayback = {
  room_id: string;
  video_id: string;
  title: string;
  channel_title: string | null;
  thumbnail_url: string | null;
  position_ms: number;
  is_playing: boolean;
  updated_by: string | null;
  updated_at: string;
};

export type YoutubeSearchItem = {
  videoId: string;
  title: string;
  channelTitle: string;
  thumbnailUrl: string | null;
};

export type YoutubeSearchPage = {
  items: YoutubeSearchItem[];
  nextPageToken: string | null;
};

type YoutubeApiResponse = {
  ok?: boolean;
  items?: YoutubeSearchItem[];
  nextPageToken?: string | null;
  suggestions?: string[];
  error?: string;
};

export async function fetchRoomPlayback(roomId: string): Promise<Result<RoomPlayback | null>> {
  const { data, error } = await supabase
    .from('audio_room_playback')
    .select('*')
    .eq('room_id', roomId)
    .maybeSingle();
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data as RoomPlayback | null) ?? null);
}

/** Lider oynatma durumunu yazar; `videoId: null` yansıtmayı kapatır. */
export async function setRoomPlayback(input: {
  roomId: string;
  videoId: string | null;
  title?: string;
  channelTitle?: string | null;
  thumbnailUrl?: string | null;
  positionMs?: number;
  isPlaying?: boolean;
}): Promise<Result<null>> {
  const { error } = await supabase.rpc('audio_room_set_playback', {
    p_room_id: input.roomId,
    p_video_id: input.videoId,
    p_title: input.title ?? '',
    p_channel_title: input.channelTitle ?? null,
    p_thumbnail_url: input.thumbnailUrl ?? null,
    p_position_ms: Math.round(input.positionMs ?? 0),
    p_is_playing: input.isPlaying ?? true,
  });
  return error ? fail(rpcError(error)) : ok(null);
}

export type YoutubeFeedMode = 'trending' | 'music';

// İki ayrı Google Cloud anahtarı secret olarak tutulur; istemci yalnızca
// platformunu bildirir, anahtarlar edge function'da kalır.
function youtubePlatform(): 'ios' | 'android' {
  return Platform.OS === 'ios' ? 'ios' : 'android';
}

async function invokeYoutubeApi(body: {
  q?: string;
  mode?: YoutubeFeedMode | 'suggest';
  pageToken?: string;
}): Promise<Result<YoutubeApiResponse>> {
  const { data, error } = await supabase.functions.invoke<YoutubeApiResponse>(
    'youtube-search',
    { body: { ...body, platform: youtubePlatform() } },
  );
  if (error) {
    return fail(appError('network', error.message || 'YouTube isteği başarısız'));
  }
  if (!data?.ok) {
    return fail(
      appError(
        'unknown',
        data?.error === 'not_configured' ? 'YouTube yapılandırılmadı' : 'Sonuç alınamadı',
      ),
    );
  }
  return ok(data);
}

/** `youtube-search` edge function'ı üzerinden video araması.
 *  `pageToken` verilirse sonraki sayfa döner; `nextPageToken` null ise
 *  son sayfadayız. */
export async function searchYoutubeVideos(
  query: string,
  pageToken?: string | null,
): Promise<Result<YoutubeSearchPage>> {
  const result = await invokeYoutubeApi({
    q: query,
    ...(pageToken ? { pageToken } : {}),
  });
  if (!result.ok) {
    return result;
  }
  return ok({
    items: result.data.items ?? [],
    nextPageToken: result.data.nextPageToken ?? null,
  });
}

/** Trend / müzik akışları — aynı uç nokta, `mode` parametresiyle. */
export async function fetchYoutubeFeed(
  mode: YoutubeFeedMode,
): Promise<Result<YoutubeSearchPage>> {
  const result = await invokeYoutubeApi({ mode });
  if (!result.ok) {
    return result;
  }
  return ok({
    items: result.data.items ?? [],
    nextPageToken: result.data.nextPageToken ?? null,
  });
}

/** YouTube'un kendi öneri servisi — Data API kotası harcamaz. */
export async function fetchYoutubeSuggestions(query: string): Promise<Result<string[]>> {
  const result = await invokeYoutubeApi({ q: query, mode: 'suggest' });
  if (!result.ok) {
    return result;
  }
  return ok(result.data.suggestions ?? []);
}

/* ---------------- Lider/moderator seçim geçmişi ---------------- */

export type RoomCastEntry = {
  id: number;
  video_id: string;
  title: string;
  channel_title: string | null;
  thumbnail_url: string | null;
  cast_by_name: string | null;
  created_at: string;
};

/** Odadaki son lider/moderatör seçimleri (yeniden eskiye). */
export async function fetchRoomCastLog(roomId: string): Promise<Result<RoomCastEntry[]>> {
  const { data, error } = await supabase
    .from('audio_room_cast_log')
    .select('id, video_id, title, channel_title, thumbnail_url, cast_by_name, created_at')
    .eq('room_id', roomId)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) {
    return fail(rpcError(error));
  }
  return ok((data ?? []) as RoomCastEntry[]);
}

/* ---------------- Kişisel "son izlenenler" (cihaz içi) ---------------- */

const RECENT_KEY_PREFIX = 'roomcast:recent:';
const RECENT_LIMIT = 20;

export async function loadRecentCasts(uid: string): Promise<YoutubeSearchItem[]> {
  try {
    const raw = await AsyncStorage.getItem(RECENT_KEY_PREFIX + uid);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as YoutubeSearchItem[];
    return Array.isArray(parsed) ? parsed.slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export async function pushRecentCast(uid: string, item: YoutubeSearchItem): Promise<void> {
  try {
    const list = await loadRecentCasts(uid);
    const next = [item, ...list.filter((entry) => entry.videoId !== item.videoId)].slice(
      0,
      RECENT_LIMIT,
    );
    await AsyncStorage.setItem(RECENT_KEY_PREFIX + uid, JSON.stringify(next));
  } catch {
    // Son izlenenler kritik değil.
  }
}

/** Oynatma satırındaki tüm değişimleri dinler (INSERT/UPDATE/DELETE). */
export function subscribeRoomPlayback(
  roomId: string,
  onChange: (playback: RoomPlayback | null) => void,
): () => void {
  const channel = postgresChannel('audio-room-playback');
  channel
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'audio_room_playback',
        filter: `room_id=eq.${roomId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') {
          onChange(null);
          return;
        }
        const row = (payload.new ?? payload.old) as RoomPlayback | null;
        onChange(row ?? null);
      },
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
