export type Decision = "APPROVE" | "BLOCK" | "NEEDS_REVIEW" | "RUNNING";

export type NavSection =
  | "overview"
  | "history"
  | "diffs"
  | "latency"
  | "rules"
  | "report"
  | "settings";

export interface HealthInfo {
  status: string;
  database_connected: boolean;
  gemini_configured: boolean;
  gemini_model: string;
  prod_url: string;
  proxy_url: string;
  shadow_url: string;
}

export interface ProxyStats {
  total_requests: number;
  mirrored_requests: number;
  dropped_requests: number;
  publish_errors: number;
  buffer_size: number;
}

export interface ReleaseSummary {
  id: number;
  version: string;
  git_sha: string;
  status: string;
  decision: Decision;
  github_check_conclusion: string;
  confidence: number;
  samples: number;
  match_rate: number;
  started_at: string;
}

export interface EvidenceItem {
  type: string;
  route?: string;
  detail?: string;
  affected?: number;
  source?: string;
  actor?: string;
  reason?: string;
}

export interface RouteLatency {
  route: string;
  samples: number;
  prod_p50: number;
  prod_p95: number;
  prod_p99: number;
  shadow_p50: number;
  shadow_p95: number;
  shadow_p99: number;
  p95_delta_pct: number;
  prod_errors: number;
  shadow_errors: number;
}

export interface VerdictDetail {
  release_id: number;
  version: string;
  git_sha: string;
  decision: Decision;
  github_check_conclusion: string;
  confidence: number;
  samples: number;
  match_rate: number;
  evidence: EvidenceItem[];
  latency_by_route: RouteLatency[];
}

export interface DiffCluster {
  signature: string;
  route: string;
  json_path: string;
  normalized_path: string;
  kind: string;
  diff_class: string;
  severity: string;
  affected_count: number;
  sample_prod: unknown;
  sample_shadow: unknown;
  ml_label: string;
  ml_probability: number;
}

export interface ComparisonRow {
  id: number;
  request_id: string;
  route: string;
  method: string;
  prod_status: number;
  shadow_status: number | null;
  prod_latency_ms: number;
  shadow_latency_ms: number | null;
  identical: boolean;
  diff_class: string | null;
  severity: string | null;
}

export interface TriageFinding {
  signature: string;
  explanation: string;
  likely_cause: string;
  suggested_severity: string;
  estimated_cost_usd: number;
}

export interface TriageResponse {
  release_id: number;
  version: string;
  backend: string;
  spent_usd: number;
  findings: TriageFinding[];
  suggested_rules: RuleItem[];
  report_markdown: string;
  errors: string[];
}

export interface RuleItem {
  id: number;
  route_pattern: string;
  json_path: string;
  rule_type: string;
  reason: string;
  created_by?: string;
  approved: boolean;
  created_at?: string;
}

export interface MlSummary {
  model: string;
  split_strategy: string;
  train_samples: number;
  test_samples: number;
  ml_accuracy: number;
  rules_baseline_note: string;
  honest_limit: string;
  feature_importances: { feature: string; importance: number }[];
}
