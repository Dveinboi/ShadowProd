"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  FileText,
  GitCompare,
  History,
  LayoutGrid,
  Search,
  Settings,
  ShieldCheck,
} from "lucide-react";
import type {
  ComparisonRow,
  DiffCluster,
  NavSection,
  ProxyStats,
  ReleaseSummary,
  RuleItem,
  TriageFinding,
  TriageResponse,
  VerdictDetail,
} from "../lib/types";
import {
  formatDecision,
  GATE_API,
  PROXY_URL,
} from "../lib/format";
import {
  Button,
  Card,
  ErrorState,
  Modal,
  Pill,
  Tabs,
  ToastHost,
  Tooltip,
  type ToastMessage,
} from "../components/ui";
import { OverviewScreen } from "../components/OverviewScreen";
import { DiffExplorerScreen } from "../components/DiffExplorerScreen";
import { LatencyScreen } from "../components/LatencyScreen";
import { RulesScreen } from "../components/RulesScreen";
import { HistoryScreen } from "../components/HistoryScreen";
import { ReportScreen } from "../components/ReportScreen";

const NAV_GROUPS: {
  heading: string;
  items: { id: NavSection; label: string; icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }[];
}[] = [
  {
    heading: "Releases",
    items: [
      { id: "overview", label: "Overview", icon: LayoutGrid },
      { id: "history", label: "Verdict history", icon: History },
      { id: "report", label: "Release report", icon: FileText },
    ],
  },
  {
    heading: "Diffs",
    items: [{ id: "diffs", label: "Diff explorer", icon: GitCompare }],
  },
  {
    heading: "Performance",
    items: [{ id: "latency", label: "Latency", icon: Activity }],
  },
  {
    heading: "Rules",
    items: [{ id: "rules", label: "Rule manager", icon: ShieldCheck }],
  },
  {
    heading: "Settings",
    items: [{ id: "settings", label: "Settings", icon: Settings }],
  },
];

const SECTION_META: Record<NavSection, { breadcrumb: string; title: string }> = {
  overview: { breadcrumb: "Releases", title: "Release overview" },
  history: { breadcrumb: "Releases", title: "Verdict history" },
  report: { breadcrumb: "Releases", title: "Release report" },
  diffs: { breadcrumb: "Diffs", title: "Diff explorer" },
  latency: { breadcrumb: "Performance", title: "Latency and performance" },
  rules: { breadcrumb: "Rules", title: "Rule manager" },
  settings: { breadcrumb: "Settings", title: "Settings" },
};

const BUG_OPTIONS = [
  { id: "field_removed", label: "Removed field" },
  { id: "rounding_bug", label: "Price rounding change" },
  { id: "rare_500", label: "Intermittent 500 error" },
  { id: "enum_changed", label: "Changed enum value" },
  { id: "n_plus_one_latency", label: "Latency regression" },
  { id: "timezone_bug", label: "Timezone offset shift" },
  { id: "case_sensitive_search", label: "Case-sensitive search" },
  { id: "array_order_change", label: "Array order change" },
  { id: "added_field", label: "Added optional field" },
];

export default function ShadowProductionApp() {
  const [section, setSection] = useState<NavSection>("overview");
  const [timeRange, setTimeRange] = useState<"1h" | "24h" | "7d">("24h");
  const [scrolled, setScrolled] = useState(false);

  const [releases, setReleases] = useState<ReleaseSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [verdict, setVerdict] = useState<VerdictDetail | null>(null);
  const [clusters, setClusters] = useState<DiffCluster[]>([]);
  const [comparisons, setComparisons] = useState<ComparisonRow[]>([]);
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [proxyStats, setProxyStats] = useState<ProxyStats | null>(null);
  const [triage, setTriage] = useState<TriageResponse | null>(null);
  const [selectedSig, setSelectedSig] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningRelease, setRunningRelease] = useState(false);
  const [runningSummary, setRunningSummary] = useState(false);

  // Modals & Palette
  const [runModalOpen, setRunModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");

  // Run release form
  const [runMode, setRunMode] = useState<"demo" | "custom">("demo");
  const [newVersion, setNewVersion] = useState("v2.5.0");
  const [selectedBugs, setSelectedBugs] = useState<string[]>(["field_removed", "rounding_bug"]);
  const [customProdUrl, setCustomProdUrl] = useState("");
  const [customShadowUrl, setCustomShadowUrl] = useState("");
  const [customPaths, setCustomPaths] = useState("/users/1, /posts/1");
  const [customSamples, setCustomSamples] = useState(5);
  const [runFormError, setRunFormError] = useState<string | null>(null);

  // Manual override form (in Settings)
  const [ovActor, setOvActor] = useState("Parva");
  const [ovDecision, setOvDecision] = useState<"APPROVE" | "BLOCK" | "NEEDS_REVIEW">("APPROVE");
  const [ovReason, setOvReason] = useState("");

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastIdRef = useRef(0);
  const releaseCacheRef = useRef<
    Map<number, { verdict: VerdictDetail; clusters: DiffCluster[]; comparisons: ComparisonRow[] }>
  >(new Map());
  const activeReleaseIdRef = useRef<number | null>(null);
  const triageCacheRef = useRef<Map<number, TriageResponse>>(new Map());

  const pushToast = useCallback((text: string, tone: ToastMessage["tone"] = "neutral") => {
    toastIdRef.current += 1;
    const id = toastIdRef.current;
    setToasts((prev) => [...prev, { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        setPaletteQuery("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const applyCachedRelease = useCallback((id: number): boolean => {
    const cached = releaseCacheRef.current.get(id);
    if (!cached) return false;
    setVerdict(cached.verdict);
    setClusters(cached.clusters);
    setComparisons(cached.comparisons);
    setSelectedSig((prev) =>
      prev && cached.clusters.some((x) => x.signature === prev)
        ? prev
        : cached.clusters[0]?.signature ?? null
    );
    setTriage(triageCacheRef.current.get(id) ?? null);
    return true;
  }, []);

  const loadReleaseDetails = useCallback(async (id: number, applyToState = true) => {
    const [vRes, dRes, cRes] = await Promise.all([
      fetch(`${GATE_API}/releases/${id}/verdict`),
      fetch(`${GATE_API}/releases/${id}/diffs`),
      fetch(`${GATE_API}/releases/${id}/comparisons`),
    ]);
    if (!vRes.ok) throw new Error("Unable to load verdict details.");
    const nextVerdict = (await vRes.json()) as VerdictDetail;
    const prevCached = releaseCacheRef.current.get(id);
    const nextClusters = dRes.ok
      ? ((await dRes.json()) as { clusters: DiffCluster[] }).clusters || []
      : prevCached?.clusters ?? [];
    const nextComparisons = cRes.ok
      ? ((await cRes.json()) as ComparisonRow[])
      : prevCached?.comparisons ?? [];

    releaseCacheRef.current.set(id, {
      verdict: nextVerdict,
      clusters: nextClusters,
      comparisons: nextComparisons,
    });

    // Only update UI if user is still viewing this release
    if (applyToState && (activeReleaseIdRef.current === null || activeReleaseIdRef.current === id)) {
      setVerdict(nextVerdict);
      setClusters(nextClusters);
      setComparisons(nextComparisons);
      setSelectedSig((prev) =>
        prev && nextClusters.some((x) => x.signature === prev)
          ? prev
          : nextClusters[0]?.signature ?? null
      );
    }
  }, []);

  const refreshAll = useCallback(async (overrideTargetId?: number | null) => {
    setError(null);
    const hasExistingData = releases.length > 0 || verdict !== null;
    if (!hasExistingData) setLoading(true);
    try {
      const [rRes, ruRes] = await Promise.all([
        fetch(`${GATE_API}/releases`),
        fetch(`${GATE_API}/rules`),
      ]);
      if (!rRes.ok) throw new Error("Release service did not respond.");
      const list = (await rRes.json()) as ReleaseSummary[];
      setReleases(list);
      if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);

      const candidate =
        overrideTargetId !== undefined
          ? overrideTargetId
          : activeReleaseIdRef.current;
      const targetId =
        candidate && list.some((x) => x.id === candidate) ? candidate : list[0]?.id ?? null;
      activeReleaseIdRef.current = targetId;
      setSelectedId(targetId);
      if (targetId !== null) {
        applyCachedRelease(targetId);
        await loadReleaseDetails(targetId, true);
        try {
          window.localStorage.setItem(
            "sp_snapshot_v1",
            JSON.stringify({
              releases: list,
              targetId,
              detail: releaseCacheRef.current.get(targetId) ?? null,
            })
          );
        } catch {
          // ignore storage quota / private mode
        }
        // Silently prefetch next few releases in background for 0ms switching
        const others = list.filter((r) => r.id !== targetId && !releaseCacheRef.current.has(r.id)).slice(0, 4);
        for (const r of others) {
          void loadReleaseDetails(r.id, false).catch(() => {});
        }
      } else {
        setVerdict(null);
        setClusters([]);
        setComparisons([]);
      }
    } catch {
      setError("Could not reach the release service. Check connectivity and retry.");
    } finally {
      setLoading(false);
    }

    // Fetch supplementary proxy metrics without blocking main UI loading state
    void fetch(`${PROXY_URL}/proxy-stats`)
      .then((pRes) => (pRes.ok ? pRes.json() : null))
      .then((stats) => {
        if (stats) setProxyStats(stats as ProxyStats);
      })
      .catch(() => {});
  }, [applyCachedRelease, loadReleaseDetails, releases.length, verdict]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("sp_snapshot_v1");
      if (raw) {
        const snap = JSON.parse(raw) as {
          releases?: ReleaseSummary[];
          targetId?: number | null;
          detail?: { verdict: VerdictDetail; clusters: DiffCluster[]; comparisons: ComparisonRow[] } | null;
        };
        if (snap.releases && snap.releases.length > 0) {
          setReleases(snap.releases);
        }
        if (typeof snap.targetId === "number" && snap.detail) {
          releaseCacheRef.current.set(snap.targetId, snap.detail);
          activeReleaseIdRef.current = snap.targetId;
          setSelectedId(snap.targetId);
          setVerdict(snap.detail.verdict);
          setClusters(snap.detail.clusters);
          setComparisons(snap.detail.comparisons);
          setSelectedSig(snap.detail.clusters[0]?.signature ?? null);
          setLoading(false);
        }
      }
    } catch {
      // ignore corrupted snapshot
    }
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSelectRelease = async (id: number) => {
    activeReleaseIdRef.current = id;
    setSelectedId(id);
    const hadCache = applyCachedRelease(id);
    if (!hadCache) setTriage(triageCacheRef.current.get(id) ?? null);
    try {
      await loadReleaseDetails(id, true);
    } catch {
      if (!hadCache) setError("Could not load details for the selected release.");
    }
  };

  const handleRunRelease = async (version: string, bugs: string[]) => {
    setRunFormError(null);
    const body: Record<string, unknown> = {
      version: version.trim() || "v2.5.0",
      git_sha: Math.random().toString(16).slice(2, 9),
      run_ai_triage: true,
    };

    if (runMode === "custom") {
      const pUrl = customProdUrl.trim();
      const sUrl = customShadowUrl.trim();
      if (!pUrl.startsWith("http://") && !pUrl.startsWith("https://")) {
        setRunFormError("Production URL must start with https:// or http://.");
        return;
      }
      if (!sUrl.startsWith("http://") && !sUrl.startsWith("https://")) {
        setRunFormError("Candidate URL must start with https:// or http://.");
        return;
      }
      body.prod_url = pUrl;
      body.shadow_url = sUrl;
      body.custom_paths = customPaths
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      body.samples_per_route = Math.min(Math.max(customSamples, 1), 10);
      body.seeded_bugs = [];
    } else {
      body.seeded_bugs = bugs;
      body.samples_per_route = 6;
    }

    setRunningRelease(true);
    setRunModalOpen(false);
    setError(null);
    try {
      const res = await fetch(`${GATE_API}/demo/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        let detail = "Release comparison could not complete.";
        try {
          const errData = (await res.json()) as { detail?: string };
          if (errData.detail) detail = errData.detail;
        } catch {
          // keep default message
        }
        throw new Error(detail);
      }
      const data = (await res.json()) as {
        release_id: number;
        version: string;
        verdict: { decision: string };
        triage: TriageResponse | null;
      };
      activeReleaseIdRef.current = data.release_id;
      setSelectedId(data.release_id);
      if (data.triage) triageCacheRef.current.set(data.release_id, data.triage);
      setTriage(data.triage);
      await refreshAll(data.release_id);
      setSection("overview");
      pushToast(
        `${data.version} evaluated: ${formatDecision(data.verdict.decision)}`,
        data.verdict.decision === "APPROVE"
          ? "approve"
          : data.verdict.decision === "BLOCK"
            ? "block"
            : "neutral"
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Release comparison could not complete.";
      setError(msg);
      pushToast("Release comparison failed", "block");
    } finally {
      setRunningRelease(false);
    }
  };

  const handleGenerateSummary = async () => {
    if (selectedId === null) return;
    setRunningSummary(true);
    try {
      const res = await fetch(`${GATE_API}/releases/${selectedId}/triage`, { method: "POST" });
      if (!res.ok) throw new Error("Summary generation failed.");
      const data = (await res.json()) as TriageResponse;
      triageCacheRef.current.set(selectedId, data);
      setTriage(data);
      const ruRes = await fetch(`${GATE_API}/rules`);
      if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
      pushToast("Summary generated", "neutral");
    } catch {
      pushToast("Could not generate summary", "block");
    } finally {
      setRunningSummary(false);
    }
  };

  const handleApproveRule = async (id: number) => {
    const prev = rules;
    setRules((cur) => cur.map((r) => (r.id === id ? { ...r, approved: true } : r)));
    pushToast("Rule approved", "approve");
    try {
      const res = await fetch(`${GATE_API}/rules/${id}/approve`, { method: "POST" });
      if (!res.ok) throw new Error("approve failed");
    } catch {
      setRules(prev);
      pushToast("Could not approve rule", "block");
    }
  };

  const handleDeleteRule = async (id: number) => {
    const prev = rules;
    setRules((cur) => cur.filter((r) => r.id !== id));
    pushToast("Rule removed", "neutral");
    try {
      const res = await fetch(`${GATE_API}/rules/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("delete failed");
    } catch {
      setRules(prev);
      pushToast("Could not remove rule", "block");
    }
  };

  const handleCreateRule = async (payload: {
    route_pattern: string;
    json_path: string;
    rule_type: "ignore" | "mask" | "tolerance";
    reason: string;
  }) => {
    const res = await fetch(`${GATE_API}/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, created_by: "Parva", approved: true }),
    });
    if (res.ok) {
      const ruRes = await fetch(`${GATE_API}/rules`);
      if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
      pushToast("Rule created", "approve");
    }
  };

  const handleUpdateRule = async (
    oldId: number,
    payload: {
      route_pattern: string;
      json_path: string;
      rule_type: "ignore" | "mask" | "tolerance";
      reason: string;
      approved: boolean;
    }
  ) => {
    await fetch(`${GATE_API}/rules/${oldId}`, { method: "DELETE" });
    const res = await fetch(`${GATE_API}/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, created_by: "Parva" }),
    });
    if (res.ok) {
      const ruRes = await fetch(`${GATE_API}/rules`);
      if (ruRes.ok) setRules((await ruRes.json()) as RuleItem[]);
      pushToast("Rule updated", "neutral");
    }
  };

  const handleApproveSuggestedFromCluster = async (cluster: DiffCluster) => {
    await handleCreateRule({
      route_pattern: cluster.route,
      json_path: cluster.normalized_path,
      rule_type: "ignore",
      reason: `Approved from cluster ${cluster.signature.slice(0, 10)}`,
    });
  };

  const handleOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedId === null || ovReason.trim().length < 5) return;
    const res = await fetch(`${GATE_API}/releases/${selectedId}/override`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actor: ovActor.trim() || "Parva",
        decision: ovDecision,
        reason: ovReason.trim(),
      }),
    });
    if (res.ok) {
      setOvReason("");
      await refreshAll();
      await loadReleaseDetails(selectedId);
      pushToast(`Verdict set to ${formatDecision(ovDecision)}`, "neutral");
    } else {
      pushToast("Could not apply override", "block");
    }
  };

  const handleExportReport = () => {
    if (!verdict) return;
    const lines = [
      `# Release report: ${verdict.version}`,
      `Commit: ${verdict.git_sha}`,
      `Verdict: ${formatDecision(verdict.decision)}`,
      `Confidence: ${Math.round(verdict.confidence * 100)}%`,
      `Samples: ${verdict.samples}`,
      `Match rate: ${(verdict.match_rate * 100).toFixed(1)}%`,
      "",
      "## Evidence",
      ...verdict.evidence.map(
        (ev) => `- ${ev.type.replaceAll("_", " ")} (${ev.route || "all"}): ${ev.detail || ev.reason || ""}`
      ),
    ];
    const text = triage?.report_markdown || lines.join("\n");
    const blob = new Blob([text], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `release-report-${verdict.version}.md`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast("Report exported", "neutral");
  };

  const triageMap = useMemo(() => {
    const m = new Map<string, TriageFinding>();
    if (triage) {
      for (const f of triage.findings) m.set(f.signature, f);
    }
    return m;
  }, [triage]);

  const activeRelease = releases.find((r) => r.id === selectedId) ?? null;
  const meta = SECTION_META[section];

  const paletteResults = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const relHits = releases
      .filter((r) => !q || r.version.toLowerCase().includes(q) || r.git_sha.toLowerCase().includes(q))
      .slice(0, 5)
      .map((r) => ({
        key: `rel-${r.id}`,
        group: "Release",
        label: `${r.version}`,
        meta: r.git_sha.slice(0, 7),
        onSelect: () => {
          void handleSelectRelease(r.id);
          setSection("overview");
          setPaletteOpen(false);
        },
      }));
    const clHits = clusters
      .filter(
        (c) =>
          !q ||
          c.route.toLowerCase().includes(q) ||
          c.normalized_path.toLowerCase().includes(q) ||
          c.signature.toLowerCase().includes(q)
      )
      .slice(0, 5)
      .map((c) => ({
        key: `cl-${c.signature}`,
        group: "Cluster",
        label: `${c.normalized_path}`,
        meta: c.route,
        onSelect: () => {
          setSelectedSig(c.signature);
          setSection("diffs");
          setPaletteOpen(false);
        },
      }));
    return [...relHits, ...clHits];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteQuery, releases, clusters]);

  return (
    <div className="sp-shell">
      {/* Fixed Left Sidebar (232px -> 56px rail below 1100px) */}
      <aside className="sp-sidebar" aria-label="Primary navigation">
        <div className="sp-sidebar-brand">
          <span className="sp-sidebar-brand-full">Shadow Production</span>
          <span className="sp-sidebar-brand-rail">SP</span>
        </div>

        <nav className="sp-sidebar-nav">
          {NAV_GROUPS.map((group) => (
            <div key={group.heading}>
              <div className="overline sp-nav-group-label">{group.heading}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  const btn = (
                    <button
                      key={item.id}
                      type="button"
                      className="sp-nav-item"
                      data-active={active ? "true" : "false"}
                      aria-current={active ? "page" : undefined}
                      aria-label={item.label}
                      onClick={() => setSection(item.id)}
                    >
                      <Icon size={16} strokeWidth={1.5} />
                      <span className="sp-nav-label">{item.label}</span>
                    </button>
                  );
                  return (
                    <div key={item.id}>
                      <Tooltip label={item.label}>{btn}</Tooltip>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="sp-sidebar-footer">
          <span className="sp-avatar" aria-hidden="true">P</span>
          <div className="sp-user-meta" style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, lineHeight: "18px", fontWeight: 500, color: "var(--text-primary)" }}>
              Parva
            </div>
            <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-tertiary)" }}>
              Release manager
            </div>
          </div>
        </div>
      </aside>

      {/* Content Area */}
      <div className="sp-main">
        <header className="sp-topbar" data-scrolled={scrolled ? "true" : "false"}>
          <div className="sp-topbar-left">
            <span className="sp-breadcrumb">{meta.breadcrumb} /</span>
            <h1 className="sp-page-title">{meta.title}</h1>
          </div>

          <div className="sp-topbar-right">
            <select
              className="sp-select mono"
              style={{ width: 210 }}
              value={selectedId ?? ""}
              onChange={(e) => {
                if (e.target.value) void handleSelectRelease(Number(e.target.value));
              }}
              aria-label="Select release"
            >
              {releases.length === 0 && <option value="">No releases</option>}
              {releases.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.git_sha.slice(0, 7)} · {r.version}
                </option>
              ))}
            </select>

            <Tabs
              ariaLabel="Time range"
              value={timeRange}
              onChange={setTimeRange}
              items={[
                { value: "1h", label: "1h" },
                { value: "24h", label: "24h" },
                { value: "7d", label: "7d" },
              ]}
            />

            <Button
              variant="primary"
              disabled={runningRelease}
              onClick={() => setRunModalOpen(true)}
            >
              {runningRelease ? "Running..." : "Run release"}
            </Button>
          </div>
        </header>

        <main className="sp-content">
          {error && <ErrorState message={error} onRetry={() => void refreshAll()} />}

          {section === "overview" && (
            <OverviewScreen
              loading={loading}
              release={activeRelease}
              verdict={verdict}
              clusters={clusters}
              comparisons={comparisons}
              proxyStats={proxyStats}
              onOpenReport={() => setSection("report")}
              onOpenDiffs={() => setSection("diffs")}
              onSelectCluster={(sig) => {
                setSelectedSig(sig);
                setSection("diffs");
              }}
              onRunRelease={() => setRunModalOpen(true)}
            />
          )}

          {section === "diffs" && (
            <DiffExplorerScreen
              clusters={clusters}
              comparisons={comparisons}
              selectedSig={selectedSig}
              onSelectSig={setSelectedSig}
              triageFindings={triageMap}
              runningSummary={runningSummary}
              onGenerateSummary={() => void handleGenerateSummary()}
              onApproveSuggestedRule={(c) => void handleApproveSuggestedFromCluster(c)}
              onDismissSuggestedRule={() => pushToast("Suggestion dismissed", "neutral")}
              onCopy={(text, label) => {
                void navigator.clipboard.writeText(text);
                pushToast(label, "neutral");
              }}
            />
          )}

          {section === "latency" && <LatencyScreen verdict={verdict} />}

          {section === "rules" && (
            <RulesScreen
              rules={rules}
              onApprove={(id) => void handleApproveRule(id)}
              onDelete={(id) => void handleDeleteRule(id)}
              onCreate={(p) => void handleCreateRule(p)}
              onUpdate={(id, p) => void handleUpdateRule(id, p)}
            />
          )}

          {section === "history" && (
            <HistoryScreen
              releases={releases}
              onSelectRelease={(id) => {
                void handleSelectRelease(id);
                setSection("overview");
              }}
              onRunRelease={() => setRunModalOpen(true)}
            />
          )}

          {section === "report" && (
            <ReportScreen
              verdict={verdict}
              clusters={clusters}
              triage={triage}
              runningSummary={runningSummary}
              onGenerateSummary={() => void handleGenerateSummary()}
              onExport={handleExportReport}
            />
          )}

          {section === "settings" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 32, maxWidth: 640 }}>
              <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
                    Manual verdict override
                  </h2>
                  <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-secondary)" }}>
                    Overrides are recorded in the audit log with actor, decision, and reason.
                  </p>
                </div>
                <form onSubmit={(e) => void handleOverride(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div>
                    <label className="overline" style={{ display: "block", marginBottom: 6 }}>
                      Actor
                    </label>
                    <input
                      className="sp-input"
                      value={ovActor}
                      onChange={(e) => setOvActor(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="overline" style={{ display: "block", marginBottom: 6 }}>
                      Decision
                    </label>
                    <select
                      className="sp-select"
                      value={ovDecision}
                      onChange={(e) =>
                        setOvDecision(e.target.value as "APPROVE" | "BLOCK" | "NEEDS_REVIEW")
                      }
                    >
                      <option value="APPROVE">Approve</option>
                      <option value="BLOCK">Block</option>
                      <option value="NEEDS_REVIEW">Needs review</option>
                    </select>
                  </div>
                  <div>
                    <label className="overline" style={{ display: "block", marginBottom: 6 }}>
                      Reason
                    </label>
                    <textarea
                      className="sp-textarea"
                      rows={3}
                      value={ovReason}
                      onChange={(e) => setOvReason(e.target.value)}
                      placeholder="Explain why this release verdict is overridden"
                    />
                  </div>
                  <div>
                    <Button
                      variant="primary"
                      type="submit"
                      disabled={selectedId === null || ovReason.trim().length < 5}
                    >
                      Apply override
                    </Button>
                  </div>
                </form>
              </Card>

              <Card style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
                  Keyboard shortcuts
                </h2>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                  <span style={{ color: "var(--text-secondary)" }}>Open command palette</span>
                  <code style={{ fontSize: 12 }}>Ctrl / Cmd + K</code>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                  <span style={{ color: "var(--text-secondary)" }}>Navigate diff list</span>
                  <code style={{ fontSize: 12 }}>↑ / ↓ / Enter</code>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                  <span style={{ color: "var(--text-secondary)" }}>Close modal or drawer</span>
                  <code style={{ fontSize: 12 }}>Esc</code>
                </div>
              </Card>
            </div>
          )}
        </main>
      </div>

      {/* Run Release Modal (--shadow-3) */}
      <Modal
        open={runModalOpen}
        title="Run release comparison"
        onClose={() => setRunModalOpen(false)}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <p style={{ margin: 0, fontSize: 13, lineHeight: "20px", color: "var(--text-secondary)" }}>
            Send sampled requests to production and candidate versions, compute response diffs, and record a verdict.
          </p>

          <Tabs
            ariaLabel="Comparison target mode"
            value={runMode}
            onChange={(next) => {
              setRunMode(next);
              setRunFormError(null);
            }}
            items={[
              { value: "demo", label: "Demo store" },
              { value: "custom", label: "Custom URLs" },
            ]}
          />

          <div>
            <label className="overline" style={{ display: "block", marginBottom: 6 }}>
              Version
            </label>
            <input
              className="sp-input mono"
              value={newVersion}
              onChange={(e) => setNewVersion(e.target.value)}
            />
          </div>

          {runMode === "demo" ? (
            <div>
              <div className="overline" style={{ marginBottom: 8 }}>
                Candidate behavior variations
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                {BUG_OPTIONS.map((opt) => {
                  const checked = selectedBugs.includes(opt.id);
                  return (
                    <label
                      key={opt.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        fontSize: 13,
                        color: "var(--text-secondary)",
                        cursor: "pointer",
                        padding: "4px 6px",
                        borderRadius: "var(--r-sm)",
                        background: checked ? "var(--bg-subtle)" : "transparent",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedBugs((prev) =>
                            prev.includes(opt.id) ? prev.filter((x) => x !== opt.id) : [...prev, opt.id]
                          )
                        }
                      />
                      {opt.label}
                    </label>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label className="overline" style={{ display: "block", marginBottom: 6 }}>
                  Production URL (v1)
                </label>
                <input
                  className="sp-input mono"
                  value={customProdUrl}
                  onChange={(e) => setCustomProdUrl(e.target.value)}
                  placeholder="https://api-v1.example.com"
                />
              </div>
              <div>
                <label className="overline" style={{ display: "block", marginBottom: 6 }}>
                  Candidate URL (v2)
                </label>
                <input
                  className="sp-input mono"
                  value={customShadowUrl}
                  onChange={(e) => setCustomShadowUrl(e.target.value)}
                  placeholder="https://api-v2.example.com"
                />
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 96px", gap: 12 }}>
                <div>
                  <label className="overline" style={{ display: "block", marginBottom: 6 }}>
                    GET paths (comma-separated)
                  </label>
                  <input
                    className="sp-input mono"
                    value={customPaths}
                    onChange={(e) => setCustomPaths(e.target.value)}
                    placeholder="/users/1, /posts/1"
                  />
                </div>
                <div>
                  <label className="overline" style={{ display: "block", marginBottom: 6 }}>
                    Samples
                  </label>
                  <input
                    className="sp-input tabular"
                    type="number"
                    min={1}
                    max={10}
                    value={customSamples}
                    onChange={(e) => setCustomSamples(Number(e.target.value) || 1)}
                  />
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 12, lineHeight: "16px", color: "var(--text-tertiary)" }}>
                Read-only GET requests only. Up to 5 paths, 10 samples per path. Private and local addresses are blocked.
              </p>
            </div>
          )}

          {runFormError && (
            <p style={{ margin: 0, fontSize: 13, lineHeight: "18px", color: "var(--block)" }}>
              {runFormError}
            </p>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
            {runMode === "demo" ? (
              <Button variant="ghost" size="sm" onClick={() => setSelectedBugs([])}>
                Clear all
              </Button>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCustomProdUrl("https://jsonplaceholder.typicode.com");
                  setCustomShadowUrl("https://jsonplaceholder.typicode.com");
                  setCustomPaths("/users/1, /todos/1");
                  setRunFormError(null);
                }}
              >
                Use sample API
              </Button>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <Button variant="secondary" onClick={() => setRunModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => void handleRunRelease(newVersion, selectedBugs)}
              >
                Run comparison
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Command Palette (Cmd/Ctrl+K, --shadow-3) */}
      <Modal
        open={paletteOpen}
        title="Search releases and clusters"
        onClose={() => setPaletteOpen(false)}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ position: "relative" }}>
            <Search
              size={16}
              strokeWidth={1.5}
              style={{
                position: "absolute",
                left: 10,
                top: 8,
                color: "var(--text-tertiary)",
                pointerEvents: "none",
              }}
            />
            <input
              autoFocus
              className="sp-input"
              style={{ paddingLeft: 32 }}
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
              placeholder="Search by version, SHA, route, or JSON path"
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", maxHeight: 280, overflowY: "auto" }}>
            {paletteResults.length === 0 ? (
              <p style={{ margin: "12px 0", fontSize: 13, color: "var(--text-tertiary)" }}>
                No matching releases or clusters.
              </p>
            ) : (
              paletteResults.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onSelect}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "8px 10px",
                    borderRadius: "var(--r-sm)",
                    fontSize: 13,
                    textAlign: "left",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "var(--bg-subtle)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "transparent";
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Pill color="var(--info)" tint="var(--info-tint)" dot={false}>
                      {item.group}
                    </Pill>
                    <code style={{ fontSize: 12.5 }}>{item.label}</code>
                  </div>
                  <code style={{ fontSize: 12, color: "var(--text-tertiary)" }}>{item.meta}</code>
                </button>
              ))
            )}
          </div>
        </div>
      </Modal>

      <ToastHost items={toasts} />
    </div>
  );
}
