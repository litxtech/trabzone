export type PollState =
  | 'draft'
  | 'scheduled'
  | 'active'
  | 'paused'
  | 'closed'
  | 'cancelled';

export type PollOption = {
  id: string;
  label: string;
  position: number;
  /** results_visible değilse null gelir. */
  votes: number | null;
  pct: number | null;
  mine: boolean;
};

export type Poll = {
  id: string;
  question: string;
  status: string;
  state: PollState;
  opens_at: string | null;
  closes_at: string | null;
  allow_change: boolean;
  results_visibility: 'always' | 'after_vote' | 'after_close';
  total_votes: number;
  created_by: string;
  created_by_name: string | null;
  created_by_username: string | null;
  created_at: string;
  closed_at: string | null;
  end_reason: string | null;
  my_vote: string | null;
  is_mine: boolean;
  results_visible: boolean;
  options: PollOption[];
};

/** Anket sahibinin istatistik ekranında gördüğü oy veren satırı. */
export type PollVoter = {
  user_id: string;
  username: string;
  display_name: string;
  avatar_path: string | null;
  is_verified: boolean;
  option_id: string;
  option_label: string;
  voted_at: string;
};

export type PollVoters = {
  poll_id: string;
  total_votes: number;
  voters: PollVoter[];
};
