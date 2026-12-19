"use client";

import React, { useMemo, useState } from "react";
import { ArrowRight } from "lucide-react";
import type {
  ComparisonRow,
  DiffCluster,
  ProxyStats,
  ReleaseSummary,
  VerdictDetail,
} from "../lib/types";
import {
  decisionTone,
  formatClockTime,
  formatDecision,
  formatNumber,
  formatPercent,
  severityTone,
  truncateMiddle,
  verdictReason,
} from "../lib/format";
import { Button, Card, CountUpNumber, EmptyState, Pill, Skeleton, Tabs } from "./ui";
import { LatencyLineChart, Sparkline } from "./charts";

export function OverviewScreen({
  loading,
  release,
  verdict,
  clusters,
  comparisons,
  proxyStats,
  onOpenReport,
  onOpenDiffs,
  onSelectCluster,
  onRunRelease,
}: {
  loading: boolean;
  release: ReleaseSummary | null;
  verdict: VerdictDetail | null;
  clusters: DiffCluster[];
  comparisons: ComparisonRow[];
  proxyStats: ProxyStats | null;
  onOpenReport: () => void;
  onOpenDiffs: () => void;
  onSelectCluster: (signature: string) => void;
  onRunRelease: () => void;
}) {
  const [percentile, setPercentile] = useState<"p50" | "p95" | "p99">("p95");

  const latencyPoints = useMemo(() => {
    const routes = verdict?.latency_by_route ?? [];
    if (routes.length === 0) return [];
    return routes.map((r) => ({
      label: r.route,
      prod: percentile === "p50" ? r.prod_p50 : percentile === "p95" ? r.prod_p95 : r.prod_p99,
      shadow:
        percentile === "p50" ? r.shadow_p50 : percentile === "p95" ? r.shadow_p95 : r.shadow_p99,
    }));
  }, [verdict, percentile]);

  const { errDeltaPct, p95DeltaPct, mirroredSpark, matchSpark, errSpark, latSpark } = useMemo(() => {
    const routes = verdict?.latency_by_route ?? [];
    const total = Math.max(verdict?.samples ?? 0, 1);
    const prodErr = routes.reduce((acc, r) => acc + r.prod_errors, 0);
    const shadowErr = routes.reduce((acc, r) => acc + r.shadow_errors, 0);
    const ed = ((shadowErr - prodErr) / total) * 100;

    const avgProdP95 =
      routes.length > 0 ? routes.reduce((a, r) => a + r.prod_p95, 0) / routes.length : 0;
    const avgShadowP95 =
      routes.length > 0 ? routes.reduce((a, r) => a + r.shadow_p95, 0) / routes.length : 0;
    const pd = avgProdP95 > 0 ? ((avgShadowP95 - avgProdP95) / avgProdP95) * 100 : 0;

    const ordered = [...comparisons].reverse();
    const mSpark = ordered.map((_, idx) => idx + 1);
    let hits = 0;
    const matSpark = ordered.map((c, idx) => {
      if (c.identical) hits += 1;
      return (hits / (idx + 1)) * 100;
    });
    const eSpark = ordered.map((c) => (c.shadow_status === null || c.shadow_status >= 500 ? 1 : 0));
    const lSpark = ordered.map((c) => (c.shadow_latency_ms ?? c.prod_latency_ms) - c.prod_latency_ms);

    return {
      errDeltaPct: ed,
      p95DeltaPct: pd,
      mirroredSpark: mSpark.length >= 2 ? mSpark : [0, proxyStats?.mirrored_requests ?? 0],
      matchSpark: matSpark.length >= 2 ? matSpark : [0, (verdict?.match_rate ?? 0) * 100],
      errSpark: eSpark.length >= 2 ? eSpark : [0, 0],
      latSpark: lSpark.length >= 2 ? lSpark : [0, 0],
    };
  }, [verdict, comparisons, proxyStats]);

  if (loading && !verdict) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
        <Card elevated>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 24 }}>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 12 }}>
              <Skeleton width={80} height={14} />
              <Skeleton width={160} height={36} />
              <Skeleton width="65%" height={18} />
            </div>
            <div style={{ display: "flex", gap: 32 }}>
              <Skeleton width={88} height={48} />
              <Skeleton width={88} height={48} />
              <Skeleton width={88} height={48} />
            </div>
          </div>
        </Card>
        <div className="sp-metrics-grid">
          {[0, 1, 2, 3].map((i) => (
            <Card dense key={i}>
              <Skeleton width="55%" height={14} />
              <div style={{ height: 12 }} />
              <Skeleton width="40%" height={24} />
              <div style={{ height: 12 }} />
              <Skeleton width="100%" height={48} />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (!verdict) {
    return (
      <Card>
        <EmptyState
          message="No releases evaluated yet. Run a release comparison to see response diffs, latency deltas, and verdict evidence."
          actionLabel="Run release"
          onAction={onRunRelease}
        />
      </Card>
    );
  }

  const tone = decisionTone(verdict.decision);
  const runKey = `${verdict.release_id}`;
  const mirroredCount = proxyStats?.mirrored_requests ?? verdict.samples;
  const evidenceSlice = verdict.evidence.slice(0, 3);

  const steps = [
    { label: "Mirrored", done: mirroredCount > 0 || verdict.samples > 0, time: formatClockTime(release?.started_at) },
    { label: "Replayed", done: verdict.samples > 0, time: formatClockTime(release?.started_at) },
    { label: "Compared", done: verdict.samples > 0, time: formatClockTime(release?.started_at) },
    { label: "Verdict", done: verdict.decision !== "RUNNING", time: formatClockTime(release?.started_at) },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
      {/* Verdict hero card (--shadow-1) */}
      <Card elevated className="anim-verdict">
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 24 }}>
          <div style={{ flex: "1 1 360px", minWidth: 0 }}>
            <div className="overline" style={{ marginBottom: 8 }}>
              Verdict
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
              <span
                className="sp-dot sp-dot-lg"
                style={{ background: tone.color }}
                aria-hidden="true"
              />
              <span
                style={{
                  fontSize: 28,
                  lineHeight: "36px",
                  fontWeight: 600,
                  letterSpacing: "-0.02em",
                  color: "var(--text-primary)",
                }}
              >
                {formatDecision(verdict.decision)}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: 14, lineHeight: "22px", color: "var(--text-secondary)" }}>
              {verdictReason(verdict.decision, verdict.evidence.length, verdict.samples)}
            </p>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 32, alignItems: "flex-start" }}>
            <div>
              <div style={{ fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.01em" }}>
                <CountUpNumber target={verdict.confidence * 100} decimals={0} suffix="%" runKey={runKey} />
              </div>
              <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-tertiary)", marginTop: 4 }}>
                Confidence
              </div>
            </div>
            <div>
              <div style={{ fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.01em" }}>
                <CountUpNumber target={verdict.samples} decimals={0} runKey={runKey} />
              </div>
              <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-tertiary)", marginTop: 4 }}>
                Samples
              </div>
            </div>
            <div>
              <div style={{ fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.01em" }}>
                <CountUpNumber target={verdict.match_rate * 100} decimals={1} suffix="%" runKey={runKey} />
              </div>
              <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-tertiary)", marginTop: 4 }}>
                Match rate
              </div>
            </div>
          </div>
        </div>

        {/* Thin horizontal evidence list (max 3 items) */}
        <div
          style={{
            marginTop: 24,
            paddingTop: 16,
            borderTop: "1px solid var(--line)",
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 24, alignItems: "center", minWidth: 0 }}>
            {evidenceSlice.length === 0 ? (
              <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                No blocking evidence recorded for this candidate.
              </span>
            ) : (
              evidenceSlice.map((ev, idx) => {
                const evTone =
                  ev.type === "STATUS_REGRESSION" || ev.type === "SCHEMA_BREAKING" || ev.type === "ERROR_RATE_REGRESSION" || ev.type === "PERF_REGRESSION"
                    ? "var(--block)"
                    : ev.type === "INSUFFICIENT_COVERAGE"
                      ? "var(--review)"
                      : "var(--info)";
                return (
                  <div
                    key={`${ev.type}-${idx}`}
                    style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 13, lineHeight: "20px", minWidth: 0 }}
                  >
                    <span className="sp-dot" style={{ background: evTone }} aria-hidden="true" />
                    {ev.route && (
                      <code style={{ fontSize: 12.5, color: "var(--text-primary)" }}>{ev.route}</code>
                    )}
                    <span style={{ color: "var(--text-secondary)" }}>{ev.detail || ev.reason}</span>
                    {typeof ev.affected === "number" && (
                      <span className="tabular" style={{ color: "var(--text-tertiary)" }}>
                        {formatNumber(ev.affected)}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <Button variant="ghost" size="sm" onClick={onOpenReport}>
            View full report
            <ArrowRight size={16} strokeWidth={1.5} />
          </Button>
        </div>
      </Card>

      {/* 4-up flat metric tiles */}
      <div className="sp-metrics-grid">
        {[
          {
            label: "Requests mirrored",
            value: formatNumber(mirroredCount),
            delta: `${formatNumber(verdict.samples)} compared`,
            deltaColor: "var(--text-tertiary)",
            spark: mirroredSpark,
          },
          {
            label: "Match rate",
            value: formatPercent(verdict.match_rate, 1),
            delta: verdict.match_rate >= 0.99 ? "↑ nominal" : `↓ ${((1 - verdict.match_rate) * 100).toFixed(1)}% diff`,
            deltaColor: verdict.match_rate >= 0.99 ? "var(--approve)" : "var(--block)",
            spark: matchSpark,
          },
          {
            label: "Error rate delta",
            value: `${errDeltaPct >= 0 ? "+" : ""}${errDeltaPct.toFixed(2)}%`,
            delta: errDeltaPct > 1 ? "↑ elevated" : "→ flat",
            deltaColor: errDeltaPct > 1 ? "var(--block)" : "var(--text-tertiary)",
            spark: errSpark,
          },
          {
            label: "p95 latency delta",
            value: `${p95DeltaPct >= 0 ? "+" : ""}${p95DeltaPct.toFixed(1)}%`,
            delta: p95DeltaPct >= 10 ? "↑ regression" : p95DeltaPct <= -5 ? "↓ faster" : "→ steady",
            deltaColor:
              p95DeltaPct >= 10
                ? "var(--block)"
                : p95DeltaPct <= -5
                  ? "var(--approve)"
                  : "var(--text-tertiary)",
            spark: latSpark,
          },
        ].map((tile, idx) => (
          <Card
            dense
            key={tile.label}
            className="anim-tile"
            style={{ animationDelay: `${idx * 40}ms` }}
          >
            <div style={{ fontSize: 12, lineHeight: "16px", color: "var(--text-tertiary)", marginBottom: 8 }}>
              {tile.label}
            </div>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
              <span className="tabular" style={{ fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.01em" }}>
                {tile.value}
              </span>
              <span className="tabular" style={{ fontSize: 12, lineHeight: "16px", color: tile.deltaColor }}>
                {tile.delta}
              </span>
            </div>
            <Sparkline values={tile.spark} height={48} />
          </Card>
        ))}
      </div>

      {/* 7/5 split: Top diff clusters & Latency prod vs shadow */}
      <div className="sp-split-7-5">
        <Card style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
              Top diff clusters
            </h2>
            <Button variant="ghost" size="sm" onClick={onOpenDiffs}>
              View all
              <ArrowRight size={16} strokeWidth={1.5} />
            </Button>
          </div>

          {clusters.length === 0 ? (
            <EmptyState message="No diffs found. Traffic matched on every sampled request." />
          ) : (
            <div className="sp-table-wrap">
              <table className="sp-table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Path</th>
                    <th>Route</th>
                    <th className="num">Affected</th>
                  </tr>
                </thead>
                <tbody>
                  {clusters.slice(0, 5).map((c) => {
                    const st = severityTone(c.severity);
                    return (
                      <tr
                        key={c.signature}
                        data-clickable="true"
                        onClick={() => onSelectCluster(c.signature)}
                      >
                        <td>
                          <Pill color={st.color} tint={st.tint}>
                            {c.severity}
                          </Pill>
                        </td>
                        <td>
                          <code style={{ fontSize: 12.5 }} title={c.normalized_path}>
                            {truncateMiddle(c.normalized_path, 26)}
                          </code>
                        </td>
                        <td>
                          <code style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                            {c.route}
                          </code>
                        </td>
                        <td className="num">{formatNumber(c.affected_count)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
              Latency, prod vs shadow
            </h2>
            <Tabs
              ariaLabel="Latency percentile"
              value={percentile}
              onChange={setPercentile}
              items={[
                { value: "p50", label: "p50" },
                { value: "p95", label: "p95" },
                { value: "p99", label: "p99" },
              ]}
            />
          </div>
          {latencyPoints.length === 0 ? (
            <EmptyState message="No latency data collected yet for this release." />
          ) : (
            <LatencyLineChart points={latencyPoints} height={220} />
          )}
        </Card>
      </div>

      {/* Release timeline strip */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 12,
          fontSize: 12,
          lineHeight: "16px",
          paddingTop: 8,
          borderTop: "1px solid var(--line)",
        }}
      >
        {steps.map((s, idx) => (
          <React.Fragment key={s.label}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                color: s.done ? "var(--text-primary)" : "var(--text-tertiary)",
                fontWeight: s.done ? 500 : 400,
              }}
            >
              <span
                className="sp-dot"
                style={{
                  background: s.done ? "var(--text-primary)" : "var(--text-disabled)",
                }}
                aria-hidden="true"
              />
              {s.label}
              <span className="tabular" style={{ color: "var(--text-tertiary)", fontWeight: 400 }}>
                {s.time}
              </span>
            </span>
            {idx < steps.length - 1 && (
              <span style={{ color: "var(--text-tertiary)" }} aria-hidden="true">
                →
              </span>
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}
