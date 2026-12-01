/** Canlı yayın domain tipleri. */

export type LiveStreamStatus = 'live' | 'ended';

export type LiveStream = {
  id: string;
  host_id: string;
  title: string;
  status: LiveStreamStatus;
  room_name: string;
  started_at: string;
  ended_at: string | null;
  viewer_count: number;
  peak_viewer_count: number;
};

/** `live_stream_active` RPC'sinin yayıncı özetiyle döndürdüğü satır. */
export type LiveStreamCard = LiveStream & {
  host_username: string;
  host_first_name: string;
  host_last_name: string;
  host_avatar_path: string | null;
  host_is_verified: boolean;
};

export type LiveStreamAccess = {
  token: string;
  url: string;
  room: string;
  identity: string;
  role: 'host' | 'guest' | 'viewer';
  expiresIn: number;
};
