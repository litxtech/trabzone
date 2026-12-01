/** Ses odaları (audio rooms) domain tipleri. */

export type AudioRoomType = 'public' | 'followers' | 'private';
export type AudioRoomStatus = 'live' | 'ended';
export type AudioRoomSeat = 'owner' | 'cohost' | 'speaker' | 'listener';
/** 'open': dinleyici koltuğa dokununca anında oturur; 'approval': mod onayı gerekir. */
export type AudioRoomSeatMode = 'open' | 'approval';
export type AudioRoomMemberStatus = 'active' | 'invited' | 'left';

export type AudioRoom = {
  id: string;
  owner_id: string;
  prior_owner_id: string | null;
  title: string;
  description: string | null;
  room_type: AudioRoomType;
  status: AudioRoomStatus;
  room_name: string;
  started_at: string;
  ended_at: string | null;
  listener_count: number;
  peak_listener_count: number;
  created_at: string;
  updated_at: string;
};

/** `audio_room_active` RPC'sinin sahip özetiyle döndürdüğü satır. */
export type AudioRoomCard = AudioRoom & {
  speaker_count: number;
  owner_username: string;
  owner_first_name: string | null;
  owner_last_name: string | null;
  owner_avatar_path: string | null;
  owner_is_verified: boolean;
  /** Sahnedeki ilk 4 kişinin avatar_path listesi (kart önizlemesi). */
  speaker_avatars?: (string | null)[];
};

/** `audio_room_detail` önizleme sonucu. */
export type AudioRoomDetail = {
  id: string;
  owner_id: string;
  title: string;
  description: string | null;
  room_type: AudioRoomType;
  status: AudioRoomStatus;
  started_at: string;
  listener_count: number;
  speaker_count: number;
  can_join: boolean;
  my_status: AudioRoomMemberStatus | null;
  my_seat: AudioRoomSeat | null;
};

export type AudioRoomAccess = {
  token: string;
  url: string;
  room: string;
  identity: string;
  seat: AudioRoomSeat;
  canPublish: boolean;
  micMuted: boolean;
  expiresIn: number;
};

export type AudioRoomPerson = {
  /** Üyelik satırı id'si (moderasyon RPC'leri için) — listelerde user_id ile karışmasın. */
  id?: string;
  user_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  is_verified?: boolean;
  mic_muted?: boolean;
  hand_raised?: boolean;
};

export type AudioRoomPollOption = {
  id: string;
  label: string;
  sort: number;
  votes: number;
};

export type AudioRoomPoll = {
  id: string;
  question: string;
  status: 'active' | 'closed';
  ends_at: string | null;
  created_at: string;
  total_votes: number;
  options: AudioRoomPollOption[];
};

export type AudioRoomMe = {
  member_id: string;
  seat: AudioRoomSeat;
  status: AudioRoomMemberStatus;
  hand_raised: boolean;
  mic_muted: boolean;
  invite_seat: 'speaker' | 'listener' | null;
  joined_at: string | null;
  can_moderate: boolean;
  is_owner: boolean;
  is_prior_owner: boolean;
};

export type AudioRoomState = {
  room: {
    id: string;
    owner_id: string;
    prior_owner_id: string | null;
    title: string;
    description: string | null;
    room_type: AudioRoomType;
    /** Koltuk modu; eski sunucuda yoksa 'open' varsayılır. */
    seat_mode?: AudioRoomSeatMode;
    status: AudioRoomStatus;
    started_at: string;
    listener_count: number;
  };
  owner: AudioRoomPerson | null;
  cohosts: AudioRoomPerson[];
  speakers: AudioRoomPerson[];
  pending_requests: AudioRoomPerson[];
  pending_invites: AudioRoomPerson[];
  speaker_seats_left: number;
  listener_total: number;
  active_poll: AudioRoomPoll | null;
  me: AudioRoomMe;
  chat_muted_until: string | null;
  pending_leadership_claim: boolean;
};

export type AudioRoomListenersPage = {
  total: number;
  items: AudioRoomPerson[];
};

export type AudioRoomChatMessage = {
  id: string;
  room_id: string;
  author_id: string;
  body: string;
  reply_to_id: string | null;
  pinned: boolean;
  created_at: string;
  deleted_at?: string | null;
  author_username: string;
  author_first_name: string | null;
  author_last_name: string | null;
  author_avatar_path: string | null;
};

export type AudioRoomMyMembership = {
  room_id: string;
  seat: AudioRoomSeat;
  status: AudioRoomMemberStatus;
};
