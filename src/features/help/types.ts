/**
 * Dost Zorda — topluluk yardımlaşma türleri.
 *
 * Sunucu tarafı `supabase/migrations/0435_dost_zorda.sql` içindedir;
 * buradaki türler RPC dönüşlerinin istemci yansımasıdır.
 */

export type HelpCategory =
  | 'vehicle'
  | 'shelter'
  | 'transport'
  | 'essentials'
  | 'health'
  | 'safety'
  | 'other';

export type HelpUrgency = 'low' | 'normal' | 'high' | 'critical';

export type HelpRequestStatus =
  | 'draft'
  | 'open'
  | 'in_progress'
  | 'resolved'
  | 'closed'
  | 'cancelled'
  | 'expired'
  | 'review'
  | 'admin_closed';

/** Herkese açık konum paylaşım tercihi. */
export type HelpShareMode = 'district' | 'approx' | 'accepted' | 'meetup';

export type HelpAudience = 'nearby' | 'district' | 'city' | 'community';

export type HelpContactPref = 'chat' | 'any';

export type HelpOfferStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'withdrawn'
  | 'completed';

export type HelpRequester = {
  id?: string;
  username: string | null;
  first_name: string | null;
  last_name?: string | null;
  avatar_path: string | null;
  is_verified?: boolean | null;
  member_since?: string | null;
  followers_count?: number | null;
};

export type HelpRequest = {
  id: string;
  user_id: string;
  category: HelpCategory;
  sub_kind: string | null;
  title: string;
  description: string | null;
  details: Record<string, unknown>;
  urgency: HelpUrgency;
  status: HelpRequestStatus;
  city: string | null;
  district: string | null;
  share_mode: HelpShareMode;
  approx_lat: number | null;
  approx_lng: number | null;
  /** Yalnızca sahip / kabul edilen yardımcı / yönetici görür. */
  lat: number | null;
  lng: number | null;
  meetup_point: string | null;
  audience: HelpAudience;
  contact_pref: HelpContactPref;
  photo_paths: string[];
  video_paths: string[];
  offer_count: number;
  accepted_offer_id: string | null;
  requester_confirmed_at: string | null;
  helper_confirmed_at: string | null;
  resolved_at: string | null;
  expires_at: string;
  created_at: string;
  requester?: HelpRequester | null;
  is_mine?: boolean;
  pending_offers?: number;
};

export type HelpOffer = {
  id: string;
  request_id?: string;
  helper_id?: string;
  kind: string;
  message: string | null;
  eta_minutes: number | null;
  status: HelpOfferStatus;
  created_at: string;
  helper?: HelpRequester | null;
  request?: HelpRequest | null;
};

export type HelpRequestDetail = HelpRequest & {
  is_mine: boolean;
  is_accepted_helper: boolean;
  offers: HelpOffer[];
  my_offer: HelpOffer | null;
  accepted_offer: { id: string; helper_id: string; helper: HelpRequester } | null;
  my_review_done: boolean;
  can_report: boolean;
};

export type HelpEvent = {
  id: number;
  event: string;
  meta: Record<string, unknown>;
  at: string;
  mine: boolean;
};

export type HelpDiscoverPage = {
  items: HelpRequest[];
  next_cursor: string | null;
  next_cursor_id: string | null;
};

export type HelpStats = {
  total: number;
  active: number;
  resolved: number;
  helpers: number;
  completed_processes: number;
  thanks_sent: number;
  top_districts: { district: string; resolved: number }[];
};

export type HelpNotice = {
  id: string;
  category: HelpCategory;
  district: string | null;
  city: string | null;
  resolved_at: string | null;
  sent_at: string | null;
};

export type HelpCreateInput = {
  client_key: string;
  category: HelpCategory;
  sub_kind?: string | null;
  title: string;
  description?: string | null;
  details?: Record<string, unknown>;
  urgency: HelpUrgency;
  share_mode: HelpShareMode;
  audience: HelpAudience;
  contact_pref: HelpContactPref;
  city?: string | null;
  district?: string | null;
  lat?: number | null;
  lng?: number | null;
  meetup_point?: string | null;
  photo_paths?: string[];
  video_paths?: string[];
  ttl_hours?: number;
};

export type HelpDiscoverFilters = {
  category?: HelpCategory | null;
  district?: string | null;
  city?: string | null;
};

// ---------------------------------------------------------------------------
// Yönetim türleri
// ---------------------------------------------------------------------------

export type HelpAdminOverview = {
  requests: {
    total: number;
    active: number;
    open: number;
    in_progress: number;
    resolved: number;
    review: number;
    today: number;
    expired: number;
  };
  offers: { total: number; pending: number; accepted: number };
  resolution: { rate: number | null; mutual_confirms: number; conflicts: number };
  notices: { sent: number; pending: number; failed: number; suppressed: number };
  reports: { help_requests: number };
  categories: { category: string; count: number }[];
  districts: { district: string; count: number }[];
};

export type HelpAdminRequest = HelpRequest & {
  close_reason: string | null;
  admin_note: string | null;
  requester: HelpRequester & { account_status?: string };
  notice: {
    id: string;
    status: string;
    recipients: number;
    sent_at: string | null;
  } | null;
  report_count: number;
};

export type HelpAdminNotice = {
  id: string;
  request_id: string;
  status: 'pending' | 'sent' | 'failed' | 'suppressed';
  audience: HelpAudience;
  recipients: number;
  error: string | null;
  sent_at: string | null;
  created_at: string;
  suppress_reason: string | null;
  title: string;
  category: HelpCategory;
  district: string | null;
  request_status: HelpRequestStatus;
};
