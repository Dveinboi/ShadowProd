"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";

const GATE_API =
  process.env.NEXT_PUBLIC_GATE_API_URL || "https://shadowprod-gate-api.onrender.com";
const PROXY_URL =
  process.env.NEXT_PUBLIC_PROXY_URL || "https://shadowprod-proxy.onrender.com";

type Decision = "APPROVE" | "BLOCK" | "NEEDS_REVIEW" | "RUNNING";
type Tab = "overview" | "diffs" | "latency" | "rules" | "report";

interface HealthInfo {
  status: string;
  database_connected: boolean;
  gemini_configured: boolean;
  gemini_model: string;
  prod_url: string;
  proxy_url: string;
  shadow_url: string;
}

interface ProxyStats {
  total_requests: number;
  mirrored_requests: number;
  dropped_requests: number;
  publish_errors: number;
  buffer_size: number;
}

interface ReleaseSummary {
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

interface EvidenceItem {
  type: string;
  route?: string;
  detail?: string;
  affected?: number;
  source?: string;
  actor?: string;
  reason?: string;
}

interface RouteLatency {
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

interface VerdictDetail {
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

interface DiffCluster {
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

interface TriageFinding {
  signature: string;
  explanation: string;
  likely_cause: string;
  suggested_severity: string;
  estimated_cost_usd: number;
}

interface TriageResponse {
  release_id: number;
  version: string;
  backend: string;
  spent_usd: number;
  findings: TriageFinding[];
  suggested_rules: RuleItem[];
  report_markdown: string;
  errors: string[];
}

interface RuleItem {
  id: number;
  route_pattern: string;
  json_path: string;
  rule_type: string;
  reason: string;
  created_by?: string;
  approved: boolean;
  created_at?: string;
}

const ALL_BUGS = [
  { id: "field_removed", label: "Field Removed", severity: "High" },
  { id: "rounding_bug", label: "Price Rounding Bug", severity: "High" },
  { id: "rare_500", label: "Rare 500 Error", severity: "Critical" },
  { id: "enum_changed", label: "Enum Changed", severity: "Medium" },
  { id: "n_plus_one_latency", label: "N+1 Latency Spike", severity: "High" },
  { id: "timezone_bug", label: "Timezone Shift", severity: "Medium" },
  { id: "case_sensitive_search", label: "Case-Sensitive Search", severity: "Medium" },
  { id: "array_order_change", label: "Array Reorder", severity: "Low" },
  { id: "added_field", label: "Added Optional Field", severity: "Low" },
];

function decisionStyle(d?: string) {
  if (d === "APPROVE") return { color: "var(--green)", bg: "var(--green-bg)" };
  if (d === "BLOCK") return { color: "var(--red)", bg: "var(--red-bg)" };
  return { color: "var(--amber)", bg: "var(--amber-bg)" };
}

function severityStyle(sev: string) {
  if (sev === "Critical") return { color: "#fecaca", bg: "rgba(239,68,68,0.22)" };
  if (sev === "High") return { color: "#fed7aa", bg: "rgba(249,115,22,0.22)" };
  if (sev === "Medium") return { color: "#fde68a", bg: "rgba(245,158,11,0.18)" };
  return { color: "#bae6fd", bg: "rgba(56,189,248,0.16)" };
}

export default function DashboardPage() {
  const [tab, setTab] = useState<Tab>("overview");
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [proxyStats, setProxyStats] = useState<ProxyStats | null>(null);
  const [proxyUp, setProxyUp] = useState<boolean | null>(null);
  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [verdict, setVerdict] = useState<VerdictDetail | null>(null);
  const [clusters, setClusters] = useState<DiffCluster[]>([]);
  const [triage, setTriage] = useState<TriageResponse | null>(null);
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningDemo, setRunningDemo] = useState(false);
  const [runningTriage, setRunningTriage] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters & interactive demo state
  const [sevFilter, setSevFilter] = useState<string>("ALL");
  const [routeFilter, setRouteFilter] = useState<string>("ALL");
  const [expandedSig, setExpandedSig] = useState<string | null>(null);
  const [selectedBugs, setSelectedBugs] = useState<string[]>([
    "field_removed",
    "rounding_bug",
  ]);
  const [demoVersion, setDemoVersion] = useState("v2-candidate");
  const [autoTriage, setAutoTriage] = useState(true);

  // Manual override form
  const [ovActor, setOvActor] = useState("parva");
  const [ovDecision, setOvDecision] = useState<"APPROVE" | "BLOCK" | "NEEDS_REVIEW">("APPROVE");
  const [ovReason, setOvReason] = useState("");

  // New rule form
  const [ruleRoute, setRuleRoute] = useState("GET /api/products");
  const [rulePath, setRulePath] = useState("$.items[*].promo_badge");
  const [ruleType, setRuleType] = useState<"ignore" | "mask" | "tolerance">("ignore");
  const [ruleReason, setRuleReason] = useState("");
  const [copied, setCopied] = useState(false);

  const loadReleaseDetails = useCallback(async (id: number) => {
    const [vRes, dRes] = await Promise.all([
      fetch(`${GATE_API}/releases/${id}/verdict`),
      fetch(`${GATE_API}/releases/${id}/diffs`),
    ]);
    if (vRes.ok) setVerdict((await vRes.json()) as VerdictDetail);
    if (dRes.ok) {
      const data = (await dRes.json()) as { clusters: DiffCluster[] };
      setClusters(data.clusters || []);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [hRes, rRes, ruRes] = await Promise.all([
        fetch(`${GATE_API}/health`),
        fetch(`${GATE_API}/releases`),
        fetch(`${GATE_API}/rules`),
      ]);
      if (hRes.ok) setHealth((await hRes.json()) as HealthInfo);
      if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
      if (rRes.ok) {
        const list = (await rRes.json()) as ReleaseSummary[];
        setReleases(list);
        const targetId =
          selectedId && list.some((x) => x.id === selectedId)
            ? selectedId
            : list[0]?.id ?? null;
        setSelectedId(targetId);
        if (targetId !== null) {
          await loadReleaseDetails(targetId);
        }
      }
    } catch (err) {
      setErrorMsg(
        `Could not reach Gate API (${GATE_API}). Render free services can take ~30s to wake up. (${String(err)})`
      );
    }

    try {
      const pRes = await fetch(`${PROXY_URL}/proxy-stats`);
      setProxyUp(pRes.ok);
      if (pRes.ok) setProxyStats((await pRes.json()) as ProxyStats);
    } catch {
      setProxyUp(false);
    } finally {
      setLoading(false);
    }
  }, [loadReleaseDetails, selectedId]);

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedId !== null) {
      setTriage(null);
      void loadReleaseDetails(selectedId);
    }
  }, [selectedId, loadReleaseDetails]);

  const toggleBug = (id: string) => {
    setSelectedBugs((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const runLiveDemo = async (version: string, bugs: string[]) => {
    setRunningDemo(true);
    setErrorMsg(null);
    setStatusMsg(
      `Sending live mirrored traffic to prod v1 & shadow v2 (bugs: ${bugs.length ? bugs.join(", ") : "none"})...`
    );
    try {
      const res = await fetch(`${GATE_API}/demo/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version,
          git_sha: Math.random().toString(16).slice(2, 9),
          seeded_bugs: bugs,
          samples_per_route: 6,
          run_ai_triage: autoTriage,
        }),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`HTTP ${res.status}: ${text}`);
      }
      const data = (await res.json()) as {
        release_id: number;
        version: string;
        verdict: { decision: Decision };
        triage: TriageResponse | null;
      };
      setSelectedId(data.release_id);
      if (data.triage) setTriage(data.triage);
      setStatusMsg(
        `Completed ${data.version} → Verdict: ${data.verdict.decision}`
      );
      await refreshAll();
      await loadReleaseDetails(data.release_id);
      setTab("overview");
    } catch (err) {
      setErrorMsg(`Live demo run failed: ${String(err)}`);
    } finally {
      setRunningDemo(false);
    }
  };

  const runTriageNow = async () => {
    if (selectedId === null) return;
    setRunningTriage(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`${GATE_API}/releases/${selectedId}/triage`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as TriageResponse;
      setTriage(data);
      const ruRes = await fetch(`${GATE_API}/rules`);
      if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
      setStatusMsg(`AI triage complete via ${data.backend} ($${data.spent_usd.toFixed(4)})`);
    } catch (err) {
      setErrorMsg(`AI triage failed: ${String(err)}`);
    } finally {
      setRunningTriage(false);
    }
  };

  const submitOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedId === null || ovReason.trim().length < 5) return;
    try {
      const res = await fetch(`${GATE_API}/releases/${selectedId}/override`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor: ovActor.trim() || "engineer",
          decision: ovDecision,
          reason: ovReason.trim(),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setOvReason("");
      setStatusMsg(`Manual override applied: ${ovDecision}`);
      await refreshAll();
      await loadReleaseDetails(selectedId);
    } catch (err) {
      setErrorMsg(`Override failed: ${String(err)}`);
    }
  };

  const submitRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch(`${GATE_API}/rules`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          route_pattern: ruleRoute,
          json_path: rulePath,
          rule_type: ruleType,
          reason: ruleReason || "Added via dashboard",
          created_by: "engineer",
          approved: true,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setRuleReason("");
      const ruRes = await fetch(`${GATE_API}/rules`);
      if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
      setStatusMsg("Normalization rule saved.");
    } catch (err) {
      setErrorMsg(`Save rule failed: ${String(err)}`);
    }
  };

  const approveRule = async (id: number) => {
    await fetch(`${GATE_API}/rules/${id}/approve`, { method: "POST" });
    const ruRes = await fetch(`${GATE_API}/rules`);
    if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
  };

  const deleteRule = async (id: number) => {
    await fetch(`${GATE_API}/rules/${id}`, { method: "DELETE" });
    const ruRes = await fetch(`${GATE_API}/rules`);
    if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
  };

  const routesList = useMemo(
    () => Array.from(new Set(clusters.map((c) => c.route))),
    [clusters]
  );

  const filteredClusters = useMemo(
    () =>
      clusters.filter(
        (c) =>
          (sevFilter === "ALL" || c.severity === sevFilter) &&
          (routeFilter === "ALL" || c.route === routeFilter)
      ),
    [clusters, sevFilter, routeFilter]
  );

  const triageMap = useMemo(() => {
    const m = new Map<string, TriageFinding>();
    if (triage) {
      for (const f of triage.findings) m.set(f.signature, f);
    }
    return m;
  }, [triage]);

  const vStyle = decisionStyle(verdict?.decision);

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", color: "var(--text)" }}>
      {/* Header */}
      <header
        style={{
          borderBottom: "1px solid var(--border)",
          background: "rgba(15, 23, 42, 0.85)",
          backdropFilter: "blur(8px)",
          position: "sticky",
          top: 0,
          zIndex: 20,
        }}
      >
        <div
          style={{
            maxWidth: 1220,
            margin: "0 auto",
            padding: "0.9rem 1.25rem",
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                background: "linear-gradient(135deg, #4f46e5, #0ea5e9)",
                display: "grid",
                placeItems: "center",
                fontWeight: 800,
                fontSize: "0.95rem",
              }}
            >
              SP
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: "1.05rem", lineHeight: 1.2 }}>
                Shadow Production
              </div>
              <div style={{ fontSize: "0.72rem", color: "var(--muted)" }}>
                Release-Assurance &amp; Traffic Mirroring Platform
              </div>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.45rem" }}>
            <span className="sp-pill">
              <span
                className="sp-dot"
                style={{
                  background: health?.database_connected ? "var(--green)" : "var(--amber)",
                }}
              />
              Supabase DB
            </span>
            <span className="sp-pill">
              <span
                className="sp-dot"
                style={{ background: proxyUp ? "var(--green)" : proxyUp === false ? "var(--red)" : "var(--amber)" }}
              />
              Mirror Proxy
            </span>
            <span className="sp-pill">
              <span
                className="sp-dot"
                style={{ background: health?.gemini_configured ? "var(--indigo)" : "var(--amber)" }}
              />
              {health?.gemini_configured ? health.gemini_model : "AI Fallback"}
            </span>
            <button className="sp-btn" onClick={() => void refreshAll()} disabled={loading}>
              {loading ? "Syncing..." : "Refresh"}
            </button>
          </div>
        </div>
      </header>

      <main style={{ maxWidth: 1220, margin: "0 auto", padding: "1.25rem" }}>
        {/* Alerts */}
        {errorMsg && (
          <div
            style={{
              background: "var(--red-bg)",
              border: "1px solid rgba(239,68,68,0.4)",
              color: "#fecaca",
              padding: "0.75rem 1rem",
              borderRadius: 10,
              marginBottom: "1rem",
              fontSize: "0.85rem",
            }}
          >
            {errorMsg}
          </div>
        )}
        {statusMsg && (
          <div
            style={{
              background: "var(--indigo-bg)",
              border: "1px solid rgba(99,102,241,0.4)",
              color: "#c7d2fe",
              padding: "0.65rem 1rem",
              borderRadius: 10,
              marginBottom: "1rem",
              fontSize: "0.85rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span>{statusMsg}</span>
            <button
              className="sp-btn"
              style={{ padding: "0.2rem 0.5rem", fontSize: "0.75rem" }}
              onClick={() => setStatusMsg(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Live Interactive Demo Runner */}
        <section className="sp-card" style={{ marginBottom: "1.25rem" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.75rem",
              marginBottom: "0.85rem",
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: "1rem" }}>
                Live Shadow Release Runner
              </h2>
              <p style={{ margin: "0.2rem 0 0", fontSize: "0.8rem", color: "var(--muted)" }}>
                Dispatches real HTTP traffic to live <code>demo-v1</code> &amp; <code>demo-v2</code>, runs the Diff Engine, Statistical Verdict Engine, ML Classifier, PELT, and Gemini AI Triage.
              </p>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
              <button
                className="sp-btn"
                disabled={runningDemo}
                style={{ borderColor: "rgba(34,197,94,0.45)", color: "#86efac" }}
                onClick={() => void runLiveDemo("v2-good", [])}
              >
                Ship v2-good (APPROVE)
              </button>
              <button
                className="sp-btn"
                disabled={runningDemo}
                style={{ borderColor: "rgba(239,68,68,0.45)", color: "#fca5a5" }}
                onClick={() => void runLiveDemo("v2-bad-money", ["field_removed", "rounding_bug"])}
              >
                Ship v2-bad: Schema + Rounding
              </button>
              <button
                className="sp-btn"
                disabled={runningDemo}
                style={{ borderColor: "rgba(239,68,68,0.45)", color: "#fca5a5" }}
                onClick={() => void runLiveDemo("v2-bad-perf", ["rare_500", "n_plus_one_latency"])}
              >
                Ship v2-bad: 500 + Latency
              </button>
            </div>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem", marginBottom: "0.85rem" }}>
            {ALL_BUGS.map((bug) => {
              const active = selectedBugs.includes(bug.id);
              return (
                <button
                  key={bug.id}
                  onClick={() => toggleBug(bug.id)}
                  className="sp-btn"
                  style={{
                    padding: "0.3rem 0.65rem",
                    fontSize: "0.75rem",
                    borderColor: active ? "var(--indigo)" : "var(--border)",
                    background: active ? "var(--indigo-bg)" : "var(--bg)",
                    color: active ? "#e0e7ff" : "var(--muted)",
                  }}
                >
                  {active ? "✓ " : ""}{bug.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>
            <input
              className="sp-input"
              style={{ maxWidth: 200 }}
              value={demoVersion}
              onChange={(e) => setDemoVersion(e.target.value)}
              placeholder="Release tag"
            />
            <label style={{ display: "flex", alignItems: "center", gap: "0.4rem", fontSize: "0.8rem", color: "var(--muted)" }}>
              <input
                type="checkbox"
                checked={autoTriage}
                onChange={(e) => setAutoTriage(e.target.checked)}
              />
              Run Gemini AI Triage automatically
            </label>
            <button
              className="sp-btn sp-btn-primary"
              disabled={runningDemo}
              onClick={() => void runLiveDemo(demoVersion.trim() || "v2-custom", selectedBugs)}
            >
              {runningDemo ? "Running live shadow test..." : "Run Live Shadow Test"}
            </button>
          </div>
        </section>

        {/* Release Picker + Tabs */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "0.75rem",
            marginBottom: "1rem",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
            {(
              [
                ["overview", "Overview"],
                ["diffs", `Diff Explorer (${clusters.length})`],
                ["latency", "Latency & Stats"],
                ["rules", `Rules & Override (${rules.length})`],
                ["report", "Release Report"],
              ] as [Tab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                className="sp-btn"
                onClick={() => setTab(key)}
                style={{
                  borderColor: tab === key ? "var(--indigo)" : "var(--border)",
                  background: tab === key ? "var(--indigo-bg)" : "var(--panel)",
                  color: tab === key ? "#fff" : "var(--muted)",
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={{ fontSize: "0.78rem", color: "var(--muted)" }}>Release:</span>
            <select
              className="sp-input"
              style={{ width: 240 }}
              value={selectedId ?? ""}
              onChange={(e) => setSelectedId(e.target.value ? Number(e.target.value) : null)}
            >
              {releases.length === 0 && <option value="">No releases yet — run a demo above</option>}
              {releases.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.version} ({r.decision}) · {(r.match_rate * 100).toFixed(1)}%
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* OVERVIEW TAB */}
        {tab === "overview" && (
          <div style={{ display: "grid", gap: "1rem" }}>
            {/* KPIs */}
            <div className="sp-grid-4">
              <div className="sp-card" style={{ borderColor: vStyle.color + "55", background: vStyle.bg }}>
                <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginBottom: "0.35rem" }}>
                  Verdict
                </div>
                <div style={{ fontSize: "1.65rem", fontWeight: 800, color: vStyle.color }}>
                  {verdict ? verdict.decision : "NO RUN YET"}
                </div>
                <div style={{ fontSize: "0.72rem", color: "var(--muted)", marginTop: "0.25rem" }}>
                  GitHub Check: <code>{verdict?.github_check_conclusion ?? "pending"}</code>
                </div>
              </div>
              <div className="sp-card">
                <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginBottom: "0.35rem" }}>
                  Match Rate
                </div>
                <div style={{ fontSize: "1.65rem", fontWeight: 800 }}>
                  {verdict ? `${(verdict.match_rate * 100).toFixed(2)}%` : "—"}
                </div>
                <div style={{ fontSize: "0.72rem", color: "var(--muted)", marginTop: "0.25rem" }}>
                  Normalized response equality
                </div>
              </div>
              <div className="sp-card">
                <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginBottom: "0.35rem" }}>
                  Confidence
                </div>
                <div style={{ fontSize: "1.65rem", fontWeight: 800 }}>
                  {verdict ? `${(verdict.confidence * 100).toFixed(0)}%` : "—"}
                </div>
                <div style={{ fontSize: "0.72rem", color: "var(--muted)", marginTop: "0.25rem" }}>
                  Deterministic + statistical gate
                </div>
              </div>
              <div className="sp-card">
                <div style={{ fontSize: "0.75rem", color: "var(--muted)", marginBottom: "0.35rem" }}>
                  Samples Compared
                </div>
                <div style={{ fontSize: "1.65rem", fontWeight: 800 }}>
                  {verdict ? verdict.samples : 0}
                </div>
                <div style={{ fontSize: "0.72rem", color: "var(--muted)", marginTop: "0.25rem" }}>
                  Proxy mirrored: {proxyStats?.mirrored_requests ?? 0}
                </div>
              </div>
            </div>

            {/* Architecture Flow */}
            <div className="sp-card">
              <div style={{ fontSize: "0.85rem", fontWeight: 600, marginBottom: "0.75rem" }}>
                System Pipeline Status
              </div>
              <div className="sp-pipe">
                <div className="sp-pipe-node">
                  <strong>Mirror Proxy</strong>
                  <span>{proxyUp ? `${proxyStats?.total_requests ?? 0} reqs` : "checking"}</span>
                </div>
                <span style={{ color: "var(--dim)" }}>→</span>
                <div className="sp-pipe-node">
                  <strong>Prod v1</strong>
                  <span>baseline</span>
                </div>
                <span style={{ color: "var(--dim)" }}>|</span>
                <div className="sp-pipe-node">
                  <strong>Upstash Redis</strong>
                  <span>capture stream</span>
                </div>
                <span style={{ color: "var(--dim)" }}>→</span>
                <div className="sp-pipe-node">
                  <strong>Shadow v2</strong>
                  <span>X-Shadow-Request</span>
                </div>
                <span style={{ color: "var(--dim)" }}>→</span>
                <div className="sp-pipe-node">
                  <strong>Diff Engine</strong>
                  <span>{clusters.length} clusters</span>
                </div>
                <span style={{ color: "var(--dim)" }}>→</span>
                <div className="sp-pipe-node">
                  <strong>Supabase DB</strong>
                  <span>{health?.database_connected ? "connected" : "offline"}</span>
                </div>
                <span style={{ color: "var(--dim)" }}>→</span>
                <div className="sp-pipe-node" style={{ borderColor: "var(--indigo)" }}>
                  <strong>Verdict + Gemini AI</strong>
                  <span>{verdict?.decision ?? "ready"}</span>
                </div>
              </div>
            </div>

            {/* Evidence */}
            <div className="sp-card">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "0.75rem",
                }}
              >
                <div style={{ fontSize: "0.9rem", fontWeight: 600 }}>
                  Verdict Evidence &amp; Statistical Signals
                </div>
                {verdict && clusters.length > 0 && (
                  <button
                    className="sp-btn sp-btn-primary"
                    disabled={runningTriage}
                    onClick={() => {
                      setTab("diffs");
                      void runTriageNow();
                    }}
                  >
                    {runningTriage ? "Running Gemini..." : "Explain with Gemini AI"}
                  </button>
                )}
              </div>
              {!verdict || verdict.evidence.length === 0 ? (
                <div style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
                  {verdict
                    ? "No regressions or statistical anomalies detected. Candidate matches baseline v1."
                    : "Click any preset in the Live Shadow Release Runner above to test real traffic against demo-v1 and demo-v2."}
                </div>
              ) : (
                <div style={{ display: "grid", gap: "0.6rem" }}>
                  {verdict.evidence.map((ev, idx) => (
                    <div
                      key={idx}
                      style={{
                        background: "var(--bg)",
                        border: "1px solid var(--border)",
                        borderRadius: 8,
                        padding: "0.75rem 1rem",
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        fontSize: "0.85rem",
                      }}
                    >
                      <div>
                        <strong style={{ color: ev.source === "ml" ? "#a5b4fc" : "#fca5a5" }}>
                          [{ev.type}]
                        </strong>{" "}
                        {ev.route && <code>{ev.route}</code>} —{" "}
                        <span>{ev.detail || ev.reason}</span>
                        {ev.actor && <span style={{ color: "var(--muted)" }}> (by {ev.actor})</span>}
                      </div>
                      {ev.affected ? (
                        <span className="sp-pill">{ev.affected} reqs</span>
                      ) : ev.source === "ml" ? (
                        <span className="sp-pill" style={{ borderColor: "var(--indigo)", color: "#c7d2fe" }}>
                          ML Layer
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* DIFF EXPLORER TAB */}
        {tab === "diffs" && (
          <div style={{ display: "grid", gap: "1rem" }}>
            <div className="sp-card" style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <select className="sp-input" style={{ width: 150 }} value={sevFilter} onChange={(e) => setSevFilter(e.target.value)}>
                  <option value="ALL">All severities</option>
                  <option value="Critical">Critical</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
                <select className="sp-input" style={{ width: 210 }} value={routeFilter} onChange={(e) => setRouteFilter(e.target.value)}>
                  <option value="ALL">All routes</option>
                  {routesList.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
              <button
                className="sp-btn sp-btn-primary"
                disabled={runningTriage || selectedId === null || clusters.length === 0}
                onClick={() => void runTriageNow()}
              >
                {runningTriage ? "Running Gemini AI Triage..." : "Run Gemini AI Triage"}
              </button>
            </div>

            {filteredClusters.length === 0 ? (
              <div className="sp-card" style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
                No diff clusters for the current release/filter.
              </div>
            ) : (
              filteredClusters.map((c) => {
                const st = severityStyle(c.severity);
                const ai = triageMap.get(c.signature);
                const open = expandedSig === c.signature;
                return (
                  <div key={c.signature} className="sp-card">
                    <div
                      onClick={() => setExpandedSig(open ? null : c.signature)}
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "0.5rem",
                        cursor: "pointer",
                      }}
                    >
                      <div>
                        <span
                          className="sp-pill"
                          style={{ background: st.bg, color: st.color, borderColor: "transparent", marginRight: "0.5rem" }}
                        >
                          {c.severity}
                        </span>
                        <strong>{c.diff_class}</strong> · <code>{c.route}</code> ·{" "}
                        <code style={{ color: "var(--sky)" }}>{c.normalized_path}</code>
                      </div>
                      <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap" }}>
                        <span className="sp-pill" style={{ borderColor: "var(--indigo)", color: "#c7d2fe" }}>
                          ML: {c.ml_label} ({(c.ml_probability * 100).toFixed(0)}%)
                        </span>
                        <span className="sp-pill">{c.affected_count} affected</span>
                        <span className="sp-pill" style={{ color: "var(--dim)" }}>
                          #{c.signature.slice(0, 8)}
                        </span>
                      </div>
                    </div>

                    {ai && (
                      <div
                        style={{
                          marginTop: "0.8rem",
                          padding: "0.75rem 1rem",
                          background: "var(--indigo-bg)",
                          border: "1px solid rgba(99,102,241,0.35)",
                          borderRadius: 8,
                          fontSize: "0.83rem",
                        }}
                      >
                        <div style={{ fontWeight: 600, color: "#c7d2fe", marginBottom: "0.2rem" }}>
                          AI Triage ({triage?.backend})
                        </div>
                        <div>{ai.explanation}</div>
                        <div style={{ color: "var(--muted)", marginTop: "0.25rem" }}>
                          <strong>Likely cause:</strong> {ai.likely_cause}
                        </div>
                      </div>
                    )}

                    {open && (
                      <div className="sp-grid-2" style={{ marginTop: "0.85rem" }}>
                        <div style={{ background: "var(--bg)", border: "1px solid rgba(34,197,94,0.3)", borderRadius: 8, padding: "0.75rem" }}>
                          <div style={{ fontSize: "0.72rem", color: "#86efac", marginBottom: "0.4rem", fontWeight: 600 }}>
                            PRODUCTION v1 (baseline)
                          </div>
                          <pre style={{ margin: 0, fontSize: "0.76rem", overflowX: "auto", color: "#e2e8f0" }}>
                            {JSON.stringify(c.sample_prod, null, 2)}
                          </pre>
                        </div>
                        <div style={{ background: "var(--bg)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 8, padding: "0.75rem" }}>
                          <div style={{ fontSize: "0.72rem", color: "#fca5a5", marginBottom: "0.4rem", fontWeight: 600 }}>
                            SHADOW v2 (candidate)
                          </div>
                          <pre style={{ margin: 0, fontSize: "0.76rem", overflowX: "auto", color: "#e2e8f0" }}>
                            {JSON.stringify(c.sample_shadow, null, 2)}
                          </pre>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* LATENCY & STATS TAB */}
        {tab === "latency" && (
          <div style={{ display: "grid", gap: "1rem" }}>
            {!verdict || verdict.latency_by_route.length === 0 ? (
              <div className="sp-card" style={{ color: "var(--muted)", fontSize: "0.85rem" }}>
                No latency data yet — run a live shadow test above.
              </div>
            ) : (
              verdict.latency_by_route.map((rl) => {
                const maxVal = Math.max(rl.prod_p99, rl.shadow_p99, 1);
                const bad = rl.p95_delta_pct >= 10;
                return (
                  <div key={rl.route} className="sp-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.85rem", flexWrap: "wrap", gap: "0.5rem" }}>
                      <div>
                        <code style={{ fontSize: "0.95rem", fontWeight: 700 }}>{rl.route}</code>
                        <span style={{ color: "var(--muted)", fontSize: "0.78rem", marginLeft: "0.6rem" }}>
                          {rl.samples} samples · Errors: v1={rl.prod_errors}, v2={rl.shadow_errors}
                        </span>
                      </div>
                      <span
                        className="sp-pill"
                        style={{
                          color: bad ? "#fca5a5" : "#86efac",
                          background: bad ? "var(--red-bg)" : "var(--green-bg)",
                          borderColor: "transparent",
                        }}
                      >
                        p95 {rl.p95_delta_pct >= 0 ? "+" : ""}{rl.p95_delta_pct}%
                      </span>
                    </div>

                    {(
                      [
                        ["p50", rl.prod_p50, rl.shadow_p50],
                        ["p95", rl.prod_p95, rl.shadow_p95],
                        ["p99", rl.prod_p99, rl.shadow_p99],
                      ] as [string, number, number][]
                    ).map(([label, pv, sv]) => (
                      <div key={label} style={{ marginBottom: "0.65rem" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.76rem", color: "var(--muted)", marginBottom: "0.2rem" }}>
                          <span>{label}</span>
                          <span>v1: {pv} ms · v2: {sv} ms</span>
                        </div>
                        <div style={{ display: "grid", gap: "0.2rem" }}>
                          <div style={{ height: 8, background: "var(--bg)", borderRadius: 4, overflow: "hidden" }}>
                            <div style={{ width: `${Math.max((pv / maxVal) * 100, 2)}%`, height: "100%", background: "#38bdf8" }} />
                          </div>
                          <div style={{ height: 8, background: "var(--bg)", borderRadius: 4, overflow: "hidden" }}>
                            <div style={{ width: `${Math.max((sv / maxVal) * 100, 2)}%`, height: "100%", background: bad ? "#ef4444" : "#6366f1" }} />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* RULES & OVERRIDE TAB */}
        {tab === "rules" && (
          <div className="sp-grid-2">
            <div className="sp-card">
              <h3 style={{ margin: "0 0 0.75rem", fontSize: "0.95rem" }}>Normalization Rules</h3>
              <form onSubmit={(e) => void submitRule(e)} style={{ display: "grid", gap: "0.55rem", marginBottom: "1rem" }}>
                <input className="sp-input" value={ruleRoute} onChange={(e) => setRuleRoute(e.target.value)} placeholder="Route pattern" />
                <input className="sp-input" value={rulePath} onChange={(e) => setRulePath(e.target.value)} placeholder="JSONPath (e.g. $.items[*].promo_badge)" />
                <select className="sp-input" value={ruleType} onChange={(e) => setRuleType(e.target.value as "ignore" | "mask" | "tolerance")}>
                  <option value="ignore">ignore</option>
                  <option value="mask">mask</option>
                  <option value="tolerance">tolerance</option>
                </select>
                <input className="sp-input" value={ruleReason} onChange={(e) => setRuleReason(e.target.value)} placeholder="Reason" />
                <button className="sp-btn sp-btn-primary" type="submit">Add Rule</button>
              </form>
              <div style={{ display: "grid", gap: "0.5rem" }}>
                {rules.length === 0 ? (
                  <div style={{ color: "var(--muted)", fontSize: "0.82rem" }}>No rules saved yet.</div>
                ) : (
                  rules.map((r) => (
                    <div key={r.id} style={{ background: "var(--bg)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.65rem 0.8rem", fontSize: "0.8rem" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                        <div>
                          <code>{r.json_path}</code> <span className="sp-pill">{r.rule_type}</span>
                          <div style={{ color: "var(--muted)", fontSize: "0.73rem", marginTop: "0.2rem" }}>
                            {r.route_pattern} · {r.approved ? "Approved" : "Pending human approval"} ({r.created_by})
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: "0.35rem" }}>
                          {!r.approved && (
                            <button className="sp-btn" style={{ padding: "0.25rem 0.55rem", fontSize: "0.72rem", color: "#86efac" }} onClick={() => void approveRule(r.id)}>
                              Approve
                            </button>
                          )}
                          <button className="sp-btn" style={{ padding: "0.25rem 0.55rem", fontSize: "0.72rem", color: "#fca5a5" }} onClick={() => void deleteRule(r.id)}>
                            Delete
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="sp-card">
              <h3 style={{ margin: "0 0 0.75rem", fontSize: "0.95rem" }}>Audited Manual Override</h3>
              <p style={{ margin: "0 0 0.8rem", fontSize: "0.8rem", color: "var(--muted)" }}>
                Overrides are persisted in the Supabase <code>overrides</code> audit table with actor, decision, reason, and timestamp.
              </p>
              <form onSubmit={(e) => void submitOverride(e)} style={{ display: "grid", gap: "0.6rem" }}>
                <input className="sp-input" value={ovActor} onChange={(e) => setOvActor(e.target.value)} placeholder="Your name / actor" />
                <select className="sp-input" value={ovDecision} onChange={(e) => setOvDecision(e.target.value as "APPROVE" | "BLOCK" | "NEEDS_REVIEW")}>
                  <option value="APPROVE">APPROVE</option>
                  <option value="BLOCK">BLOCK</option>
                  <option value="NEEDS_REVIEW">NEEDS_REVIEW</option>
                </select>
                <textarea className="sp-input" rows={3} value={ovReason} onChange={(e) => setOvReason(e.target.value)} placeholder="Reason (min 5 characters)..." />
                <button className="sp-btn sp-btn-primary" disabled={selectedId === null || ovReason.trim().length < 5} type="submit">
                  Apply Audited Override
                </button>
              </form>
            </div>
          </div>
        )}

        {/* REPORT TAB */}
        {tab === "report" && (
          <div className="sp-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.75rem" }}>
              <h3 style={{ margin: 0, fontSize: "0.95rem" }}>Markdown Release Report (PR Comment)</h3>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button className="sp-btn" disabled={runningTriage || selectedId === null} onClick={() => void runTriageNow()}>
                  {runningTriage ? "Generating..." : "Generate with Gemini"}
                </button>
                <button
                  className="sp-btn sp-btn-primary"
                  disabled={!triage?.report_markdown}
                  onClick={() => {
                    if (triage?.report_markdown) {
                      void navigator.clipboard.writeText(triage.report_markdown);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }
                  }}
                >
                  {copied ? "Copied!" : "Copy Markdown"}
                </button>
              </div>
            </div>
            <pre
              style={{
                background: "var(--bg)",
                border: "1px solid var(--border)",
                borderRadius: 8,
                padding: "1rem",
                fontSize: "0.82rem",
                whiteSpace: "pre-wrap",
                color: "#e2e8f0",
                minHeight: 160,
              }}
            >
              {triage?.report_markdown ||
                "Click 'Generate with Gemini' (or run a Live Shadow Test with AI Triage checked) to produce a Markdown release report."}
            </pre>
          </div>
        )}
      </main>
    </div>
  );
}
