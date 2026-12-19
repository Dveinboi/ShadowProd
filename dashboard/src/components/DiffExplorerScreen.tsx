"use client";

import React, { useMemo, useState } from "react";
import { Check, Copy, Search } from "lucide-react";
import type { ComparisonRow, DiffCluster, TriageFinding } from "../lib/types";
import { formatNumber, severityTone, truncateMiddle } from "../lib/format";
import { Button, Card, EmptyState, Pill, Tabs } from "./ui";

type DetailTab = "diff" | "samples" | "summary" | "rule";

function buildJsonLines(value: unknown, kind: string, side: "prod" | "shadow"): {
  num: number;
  text: string;
  tint?: string;
}[] {
  if (side === "shadow" && kind === "removed") {
    return [{ num: 1, text: "(field omitted)", tint: "var(--diff-removed-bg)" }];
  }
  if (side === "prod" && kind === "added") {
    return [{ num: 1, text: "(field absent)", tint: "var(--diff-added-bg)" }];
  }
  const formatted = JSON.stringify(value, null, 2) ?? "null";
  const lines = formatted.split("\n");
  const tint =
    kind === "removed" && side === "prod"
      ? "var(--diff-removed-bg)"
      : kind === "added" && side === "shadow"
        ? "var(--diff-added-bg)"
        : kind === "changed" || kind === "type_changed" || kind === "status_changed"
          ? "var(--diff-changed-bg)"
          : undefined;
  return lines.map((text, idx) => ({ num: idx + 1, text, tint }));
}

export function DiffExplorerScreen({
  clusters,
  comparisons,
  selectedSig,
  onSelectSig,
  triageFindings,
  runningSummary,
  onGenerateSummary,
  onApproveSuggestedRule,
  onDismissSuggestedRule,
  onCopy,
}: {
  clusters: DiffCluster[];
  comparisons: ComparisonRow[];
  selectedSig: string | null;
  onSelectSig: (sig: string) => void;
  triageFindings: Map<string, TriageFinding>;
  runningSummary: boolean;
  onGenerateSummary: () => void;
  onApproveSuggestedRule: (cluster: DiffCluster) => void;
  onDismissSuggestedRule: (signature: string) => void;
  onCopy: (text: string, label: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState<string>("All");
  const [routeFilter, setRouteFilter] = useState<string>("All");
  const [detailTab, setDetailTab] = useState<DetailTab>("diff");
  const [copiedPath, setCopiedPath] = useState(false);

  const routes = useMemo(() => Array.from(new Set(clusters.map((c) => c.route))), [clusters]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clusters.filter((c) => {
      if (severity !== "All" && c.severity !== severity) return false;
      if (routeFilter !== "All" && c.route !== routeFilter) return false;
      if (!q) return true;
      return (
        c.signature.toLowerCase().includes(q) ||
        c.route.toLowerCase().includes(q) ||
        c.normalized_path.toLowerCase().includes(q) ||
        c.diff_class.toLowerCase().includes(q)
      );
    });
  }, [clusters, query, severity, routeFilter]);

  const active = filtered.find((c) => c.signature === selectedSig) ?? filtered[0] ?? null;

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === "ArrowDown" && idx < filtered.length - 1) {
      e.preventDefault();
      onSelectSig(filtered[idx + 1].signature);
    } else if (e.key === "ArrowUp" && idx > 0) {
      e.preventDefault();
      onSelectSig(filtered[idx - 1].signature);
    } else if (e.key === "Enter") {
      e.preventDefault();
      onSelectSig(filtered[idx].signature);
    }
  };

  if (clusters.length === 0) {
    return (
      <Card>
        <EmptyState message="No diffs found. Traffic matched on every sampled request." />
      </Card>
    );
  }

  const finding = active ? triageFindings.get(active.signature) : undefined;
  const prodLines = active ? buildJsonLines(active.sample_prod, active.kind, "prod") : [];
  const shadowLines = active ? buildJsonLines(active.sample_shadow, active.kind, "shadow") : [];
  const matchingSamples = active
    ? comparisons.filter((row) => row.route === active.route).slice(0, 12)
    : [];

  return (
    <div className="sp-diff-layout">
      {/* Left list (360px) */}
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
            className="sp-input"
            style={{ paddingLeft: 32 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search signature, path, or route"
            aria-label="Search diff clusters"
          />
        </div>

        <Tabs
          ariaLabel="Filter by severity"
          value={severity}
          onChange={setSeverity}
          items={[
            { value: "All", label: "All" },
            { value: "Critical", label: "Critical" },
            { value: "High", label: "High" },
            { value: "Medium", label: "Medium" },
            { value: "Low", label: "Low" },
          ]}
        />

        <select
          className="sp-select"
          value={routeFilter}
          onChange={(e) => setRouteFilter(e.target.value)}
          aria-label="Filter by route"
        >
          <option value="All">All routes</option>
          {routes.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>

        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {filtered.length === 0 ? (
            <EmptyState
              message="No clusters match the current filters."
              actionLabel="Reset filters"
              onAction={() => {
                setQuery("");
                setSeverity("All");
                setRouteFilter("All");
              }}
            />
          ) : (
            filtered.map((c, idx) => {
              const st = severityTone(c.severity);
              const isSelected = active?.signature === c.signature;
              return (
                <button
                  key={c.signature}
                  type="button"
                  data-selected={isSelected ? "true" : "false"}
                  className="sp-diff-row"
                  onClick={() => onSelectSig(c.signature)}
                  onKeyDown={(e) => handleKeyDown(e, idx)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span className="sp-dot" style={{ background: st.color }} aria-hidden="true" />
                    <div style={{ minWidth: 0 }}>
                      <div
                        className="mono"
                        style={{
                          fontSize: 13,
                          lineHeight: "18px",
                          color: "var(--text-primary)",
                          fontWeight: isSelected ? 600 : 500,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={c.normalized_path}
                      >
                        {truncateMiddle(c.normalized_path, 24)}
                      </div>
                      <div
                        className="mono"
                        style={{
                          fontSize: 12,
                          lineHeight: "16px",
                          color: "var(--text-tertiary)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {c.route}
                      </div>
                    </div>
                  </div>
                  <span
                    className="tabular"
                    style={{ fontSize: 13, color: "var(--text-secondary)", flexShrink: 0 }}
                  >
                    {formatNumber(c.affected_count)}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right detail panel (--shadow-1) */}
      {active ? (
        <Card elevated key={active.signature} className="anim-detail">
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Header */}
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <Pill color={severityTone(active.severity).color} tint={severityTone(active.severity).tint}>
                    {active.severity}
                  </Pill>
                  <span style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                    {active.kind.replace("_", " ")}
                  </span>
                </div>
                <h2 style={{ margin: 0, fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.02em" }}>
                  {formatNumber(active.affected_count)} requests differ at {active.normalized_path}
                </h2>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, color: "var(--text-tertiary)", fontSize: 12.5 }}>
                  <code title={`${active.route} ${active.normalized_path}`}>
                    {active.route} · {active.normalized_path}
                  </code>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Copy JSON path"
                    onClick={() => {
                      onCopy(active.normalized_path, "JSON path copied");
                      setCopiedPath(true);
                      window.setTimeout(() => setCopiedPath(false), 1500);
                    }}
                  >
                    {copiedPath ? <Check size={14} strokeWidth={1.5} /> : <Copy size={14} strokeWidth={1.5} />}
                  </Button>
                </div>
              </div>
              <div className="tabular" style={{ fontSize: 12, color: "var(--text-tertiary)" }}>
                Signature <code style={{ color: "var(--text-secondary)" }}>{active.signature.slice(0, 10)}</code>
              </div>
            </div>

            {/* Tabs */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
              <Tabs
                ariaLabel="Diff detail view"
                value={detailTab}
                onChange={setDetailTab}
                items={[
                  { value: "diff", label: "Diff" },
                  { value: "samples", label: "Samples" },
                  { value: "summary", label: "Summary" },
                  { value: "rule", label: "Rule" },
                ]}
              />
            </div>

            {/* Diff Tab */}
            {detailTab === "diff" && (
              <div className="sp-json-grid">
                <div style={{ background: "var(--bg-page)", borderRadius: "var(--r-md)", padding: "12px 0", overflowX: "auto" }}>
                  <div className="overline" style={{ padding: "0 12px 8px" }}>
                    Production
                  </div>
                  {prodLines.map((l) => (
                    <div
                      key={`p-${l.num}`}
                      className="sp-code-line"
                      style={{ background: l.tint }}
                    >
                      <span className="sp-code-lineno">{l.num}</span>
                      <span>{l.text}</span>
                    </div>
                  ))}
                  <div style={{ padding: "8px 12px 0", fontSize: 12, color: "var(--text-tertiary)" }}>
                    Unchanged sibling fields collapsed
                  </div>
                </div>
                <div style={{ background: "var(--bg-page)", borderRadius: "var(--r-md)", padding: "12px 0", overflowX: "auto" }}>
                  <div className="overline" style={{ padding: "0 12px 8px" }}>
                    Shadow
                  </div>
                  {shadowLines.map((l) => (
                    <div
                      key={`s-${l.num}`}
                      className="sp-code-line"
                      style={{ background: l.tint }}
                    >
                      <span className="sp-code-lineno">{l.num}</span>
                      <span>{l.text}</span>
                    </div>
                  ))}
                  <div style={{ padding: "8px 12px 0", fontSize: 12, color: "var(--text-tertiary)" }}>
                    Unchanged sibling fields collapsed
                  </div>
                </div>
              </div>
            )}

            {/* Samples Tab */}
            {detailTab === "samples" && (
              <div className="sp-table-wrap">
                {matchingSamples.length === 0 ? (
                  <EmptyState message="No individual request samples recorded for this route." />
                ) : (
                  <table className="sp-table">
                    <thead>
                      <tr>
                        <th>Request ID</th>
                        <th>Status</th>
                        <th className="num">Prod ms</th>
                        <th className="num">Shadow ms</th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {matchingSamples.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <code style={{ fontSize: 12.5 }} title={row.request_id}>
                              {truncateMiddle(row.request_id, 22)}
                            </code>
                          </td>
                          <td className="tabular">
                            {row.prod_status} → {row.shadow_status ?? "ERR"}
                          </td>
                          <td className="num">{row.prod_latency_ms.toFixed(1)}</td>
                          <td className="num">
                            {row.shadow_latency_ms !== null ? row.shadow_latency_ms.toFixed(1) : "—"}
                          </td>
                          <td>
                            {row.identical ? (
                              <Pill color="var(--approve)" tint="var(--approve-tint)">Match</Pill>
                            ) : (
                              <Pill color="var(--block)" tint="var(--block-tint)">Diff</Pill>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Summary Tab */}
            {detailTab === "summary" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
                {!finding ? (
                  <EmptyState
                    message="No summary generated for this release yet."
                    actionLabel={runningSummary ? "Generating summary..." : "Generate summary"}
                    onAction={onGenerateSummary}
                  />
                ) : (
                  <>
                    <div>
                      <div className="overline" style={{ marginBottom: 6 }}>
                        Summary
                      </div>
                      <p style={{ margin: 0, fontSize: 14, lineHeight: "22px", color: "var(--text-primary)" }}>
                        {finding.explanation}
                      </p>
                    </div>
                    <div>
                      <div className="overline" style={{ marginBottom: 6 }}>
                        Likely cause
                      </div>
                      <p style={{ margin: 0, fontSize: 14, lineHeight: "22px", color: "var(--text-secondary)" }}>
                        {finding.likely_cause}
                      </p>
                    </div>
                    <div style={{ paddingTop: 16, borderTop: "1px solid var(--line)" }}>
                      <div className="overline" style={{ marginBottom: 8 }}>
                        Suggested rule
                      </div>
                      <p style={{ margin: "0 0 12px", fontSize: 13, lineHeight: "20px", color: "var(--text-secondary)" }}>
                        {active.severity === "Low"
                          ? `Ignore ${active.normalized_path} on ${active.route} for future comparisons.`
                          : "No automatic ignore rule is recommended for a blocking or high-severity diff."}
                      </p>
                      <div style={{ display: "flex", gap: 8 }}>
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => onApproveSuggestedRule(active)}
                        >
                          Approve rule
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onDismissSuggestedRule(active.signature)}
                        >
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Rule Tab */}
            {detailTab === "rule" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <p style={{ margin: 0, fontSize: 13, lineHeight: "20px", color: "var(--text-secondary)" }}>
                  Add an ignore rule if <code style={{ color: "var(--text-primary)" }}>{active.normalized_path}</code> represents expected nondeterminism on{" "}
                  <code style={{ color: "var(--text-primary)" }}>{active.route}</code>.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <Button variant="primary" size="sm" onClick={() => onApproveSuggestedRule(active)}>
                    Approve rule
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => onDismissSuggestedRule(active.signature)}>
                    Dismiss
                  </Button>
                </div>
              </div>
            )}
          </div>
        </Card>
      ) : (
        <Card>
          <EmptyState message="Select a diff cluster from the list to inspect its payload and summary." />
        </Card>
      )}
    </div>
  );
}
