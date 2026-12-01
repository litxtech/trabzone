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
  created_by_name: string | null;
  created_at: string;
  closed_at: string | null;
  end_reason: string | null;
  my_vote: string | null;
  results_visible: boolean;
  options: PollOption[];
};
