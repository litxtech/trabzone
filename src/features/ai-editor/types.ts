export type AiEditorAccess = {
  allowed: boolean;
  can_manage: boolean;
  is_publisher: boolean;
  via_grant: boolean;
  via_permission: boolean;
  feature_enabled: boolean;
  composer_icon: boolean;
};

export type AiEditorSettings = {
  enabled: boolean;
  composer_icon_enabled: boolean;
  default_instruction: string | null;
  writing_style: string | null;
  default_body_format: 'auto' | 'short' | 'standard' | 'extended';
  default_language: string;
  source_display_mode: 'card' | 'inline' | 'both';
  min_sources_per_article: number;
  max_sources_per_article: number;
  max_articles_per_job: number;
  max_searches_per_job: number;
  research_categories: string[];
  quick_instructions: unknown[];
  max_active_jobs_per_user: number;
  daily_jobs_per_user: number;
  updated_at?: string | null;
};

export type AiEditorPublicSettings = {
  enabled: boolean;
  composer_icon: boolean;
  default_instruction: string | null;
  writing_style: string | null;
  default_body_format: string;
  default_language: string;
  source_display_mode: string;
  min_sources_per_article: number;
  max_sources_per_article: number;
  max_articles_per_job: number;
  research_categories: string[];
  quick_instructions: unknown[];
  categories: { slug: string; name: string; priority: number }[];
};

export type AiEditorSource = {
  id: string;
  name: string;
  domain: string;
  kind: string;
  editor_category: string | null;
  reliability: number;
  last_checked_at: string | null;
  last_error: string | null;
  feed_kind?: string | null;
  feed_url?: string | null;
  active?: boolean;
  editor_enabled?: boolean;
  scope_kind?: string | null;
  notes_tr?: string | null;
};

export type AiEditorJobStats = {
  searches?: number;
  results?: number;
  filtered_out?: number;
  clusters?: number;
  duplicates?: number;
  skipped?: number;
  articles_created?: number;
  articles_updated?: number;
  sources_used?: number;
  errors?: number;
  cost_usd?: number;
  reason?: string;
  [key: string]: unknown;
};

export type AiEditorJob = {
  id: string;
  kind: 'category' | 'custom' | 'article_refresh';
  category_slug: string | null;
  query: string | null;
  instruction: string | null;
  article_id: string | null;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  stats: AiEditorJobStats;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  owner?: { id: string; username: string; display_name: string | null };
  articles?: { id: string; title: string; status: string }[];
};

export type AiEditMode = 'rewrite' | 'expand' | 'custom';

export type AiEditorVerification = {
  checks?: {
    names_ok?: boolean;
    facts_ok?: boolean;
    freshness_ok?: boolean;
    clickbait_ok?: boolean;
  };
  unsupported_claims?: string[];
  conflicts?: string[];
  notes?: string;
  model?: string;
  checked_at?: string;
};

export type AiEditorArticleSource = {
  id?: number;
  url: string;
  domain: string;
  title: string | null;
  role: 'primary' | 'supporting' | 'official';
  kind: string;
  excerpt: string | null;
  published_at: string | null;
  fetched_ok: boolean;
  fetch_error: string | null;
  position: number;
};

export type AiEditorArticle = {
  id: string;
  job_id: string | null;
  owner_id: string;
  title: string;
  subtitle: string | null;
  spot: string;
  lead: string | null;
  body: string;
  social_copy: string | null;
  seo_title: string | null;
  seo_description: string | null;
  category_slug: string | null;
  category_name: string | null;
  district: string | null;
  event_date: string | null;
  body_format: string | null;
  language: string;
  status:
    | 'draft'
    | 'edited'
    | 'liked'
    | 'publish_ready'
    | 'rejected'
    | 'published'
    | 'archived';
  quality_score: number;
  risk_level: 'A' | 'B' | 'C';
  verification: AiEditorVerification;
  independent_sources: number;
  source_count: number;
  word_count: number;
  current_version: number;
  revision_count: number;
  post_id: string | null;
  shared_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  can_edit?: boolean;
  sources?: AiEditorArticleSource[];
  owner?: { id: string; username: string; display_name: string | null };
};

export type AiEditorArticleListItem = Omit<
  AiEditorArticle,
  'body' | 'lead' | 'social_copy' | 'seo_title' | 'seo_description' | 'spot' | 'body_format' | 'language'
> & {
  spot?: string;
  body_format?: string | null;
  language?: string;
};

export type AiEditorSection =
  | 'drafts'
  | 'liked'
  | 'edited'
  | 'ready'
  | 'rejected'
  | 'published'
  | 'archived'
  | 'all';

export type AiEditorRevision = {
  id: string;
  version: number;
  snapshot: {
    title?: string;
    subtitle?: string | null;
    spot?: string;
    lead?: string | null;
    body?: string;
    social_copy?: string | null;
    seo_title?: string | null;
    seo_description?: string | null;
    category_slug?: string | null;
    district?: string | null;
  };
  instruction: string | null;
  source: 'ai' | 'manual' | 'restore' | 'system';
  created_by: string | null;
  created_at: string;
};

export type AiEditorGrant = {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_path: string | null;
  can_use: boolean;
  note: string | null;
  granted_by: string | null;
  created_at: string;
  revoked_at: string | null;
};

export type AiEditorRoleEditor = {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_path: string | null;
  via: 'role' | 'publisher';
  role_key: string | null;
};

export type AiEditorGrantsResponse = {
  grants: AiEditorGrant[];
  role_editors: AiEditorRoleEditor[];
};

export type AiEditorStats = {
  jobs_total: number;
  jobs_running: number;
  jobs_today: number;
  articles_total: number;
  articles_by_status: Record<string, number>;
  revisions_total: number;
  grants_active: number;
  sources_editor_enabled: number;
  cost_usd_30d: number;
  cost_usd_total: number;
};

export type AiEditorSourcesResponse = {
  items: AiEditorSource[];
  categories: string[];
};

export type AiEditorStatus = {
  ok: boolean;
  allowed: boolean;
  can_manage: boolean;
  feature_enabled: boolean;
  composer_icon: boolean;
  deepseek_configured: boolean;
  /** DeepSeek hesap bakiyesi/erişilebilirlik; null = ölçülemedi. */
  deepseek_available?: boolean | null;
  settings?: { max_articles_per_job: number; source_display_mode: string } | null;
};
