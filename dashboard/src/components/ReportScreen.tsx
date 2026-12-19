"use client";

import React from "react";
import { Download, Printer } from "lucide-react";
import type { DiffCluster, TriageResponse, VerdictDetail } from "../lib/types";
import {
  decisionTone,
  formatDecision,
  formatNumber,
  formatPercent,
  severityTone,
  verdictReason,
} from "../lib/format";
import { Button, EmptyState, Pill } from "./ui";

export function ReportScreen({
  verdict,
  clusters,
  triage,
  runningSummary,
  onGenerateSummary,
  onExport,
}: {
  verdict: VerdictDetail | null;
  clusters: DiffCluster[];
  triage: TriageResponse | null;
  runningSummary: boolean;
  onGenerateSummary: () => void;
  onExport: () => void;
}) {
  if (!verdict) {
    return (
      <div style={{ maxWidth: "var(--report-max-w)", margin: "0 auto", width: "100%" }}>
        <EmptyState message="Select a release to view its report." />
      </div>
    );
  }

  const tone = decisionTone(verdict.decision);

  return (
    <article
      style={{
        maxWidth: "var(--report-max-w)",
        margin: "0 auto",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        gap: 32,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
        <div>
          <div className="overline" style={{ marginBottom: 8 }}>
            Release report
          </div>
          <h1 style={{ margin: 0, fontSize: 28, lineHeight: "36px", fontWeight: 600, letterSpacing: "-0.02em" }}>
            {verdict.version}
          </h1>
          <div style={{ fontSize: 13, color: "var(--text-tertiary)", marginTop: 4 }}>
            Commit <code style={{ color: "var(--text-secondary)" }}>{verdict.git_sha.slice(0, 7)}</code> · Check status:{" "}
            <code style={{ color: "var(--text-secondary)" }}>{verdict.github_check_conclusion}</code>
          </div>
        </div>
        <div className="no-print" style={{ display: "flex", gap: 8 }}>
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer size={16} strokeWidth={1.5} />
            Print
          </Button>
          <Button variant="primary" size="sm" onClick={onExport}>
            <Download size={16} strokeWidth={1.5} />
            Export
          </Button>
        </div>
      </div>

      <section style={{ paddingTop: 16, borderTop: "1px solid var(--line)" }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.01em" }}>
          Verdict
        </h2>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 8 }}>
          <Pill color={tone.color} tint={tone.tint}>
            {formatDecision(verdict.decision)}
          </Pill>
          <span className="tabular" style={{ fontSize: 13, color: "var(--text-secondary)" }}>
            Confidence {Math.round(verdict.confidence * 100)}% · Samples {formatNumber(verdict.samples)} · Match rate{" "}
            {formatPercent(verdict.match_rate, 1)}
          </span>
        </div>
        <p style={{ margin: 0, fontSize: 14, lineHeight: "22px", color: "var(--text-secondary)" }}>
          {verdictReason(verdict.decision, verdict.evidence.length, verdict.samples)}
        </p>
      </section>

      <section style={{ paddingTop: 16, borderTop: "1px solid var(--line)" }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.01em" }}>
          Evidence
        </h2>
        {verdict.evidence.length === 0 ? (
          <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)" }}>
            No blocking evidence was recorded for this release.
          </p>
        ) : (
          <div className="sp-table-wrap">
            <table className="sp-table">
              <thead>
                <tr>
                  <th>Signal</th>
                  <th>Route</th>
                  <th>Detail</th>
                  <th className="num">Affected</th>
                </tr>
              </thead>
              <tbody>
                {verdict.evidence.map((ev, idx) => (
                  <tr key={`${ev.type}-${idx}`}>
                    <td style={{ fontWeight: 500 }}>{ev.type.replaceAll("_", " ")}</td>
                    <td>
                      <code style={{ fontSize: 12.5 }}>{ev.route || "—"}</code>
                    </td>
                    <td style={{ color: "var(--text-secondary)" }}>{ev.detail || ev.reason || "—"}</td>
                    <td className="num">{typeof ev.affected === "number" ? formatNumber(ev.affected) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section style={{ paddingTop: 16, borderTop: "1px solid var(--line)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <h2 style={{ margin: 0, fontSize: 20, lineHeight: "28px", fontWeight: 600, letterSpacing: "-0.01em" }}>
            Summary
          </h2>
          {!triage && clusters.length > 0 && (
            <Button
              variant="secondary"
              size="sm"
              className="no-print"
              disabled={runningSummary}
              onClick={onGenerateSummary}
            >
              {runningSummary ? "Generating..." : "Generate summary"}
            </Button>
          )}
        </div>

        {clusters.length === 0 ? (
          <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)" }}>
            Traffic matched on every sampled request.
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {clusters.map((c) => {
              const f = triage?.findings.find((item) => item.signature === c.signature);
              const st = severityTone(c.severity);
              return (
                <div key={c.signature} style={{ paddingBottom: 16, borderBottom: "1px solid var(--line)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                    <Pill color={st.color} tint={st.tint}>
                      {c.severity}
                    </Pill>
                    <code style={{ fontSize: 12.5 }}>{c.route}</code>
                    <code style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>{c.normalized_path}</code>
                  </div>
                  <p style={{ margin: 0, fontSize: 14, lineHeight: "22px", color: "var(--text-primary)" }}>
                    {f
                      ? f.explanation
                      : `${formatNumber(c.affected_count)} requests differ (${c.kind.replace("_", " ")}).`}
                  </p>
                  {f?.likely_cause && (
                    <p style={{ margin: "6px 0 0", fontSize: 13, lineHeight: "20px", color: "var(--text-secondary)" }}>
                      Likely cause: {f.likely_cause}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </article>
  );
}
