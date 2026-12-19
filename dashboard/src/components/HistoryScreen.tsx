"use client";

import React, { useMemo, useState } from "react";
import type { ReleaseSummary } from "../lib/types";
import {
  decisionTone,
  formatDecision,
  formatNumber,
  formatPercent,
  formatRelativeTime,
} from "../lib/format";
import { Card, EmptyState, Pill, Tabs } from "./ui";

export function HistoryScreen({
  releases,
  onSelectRelease,
  onRunRelease,
}: {
  releases: ReleaseSummary[];
  onSelectRelease: (id: number) => void;
  onRunRelease: () => void;
}) {
  const [filter, setFilter] = useState<string>("All");

  const filtered = useMemo(() => {
    if (filter === "All") return releases;
    return releases.filter((r) => r.decision === filter);
  }, [releases, filter]);

  return (
    <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
          Verdict history
        </h2>
        <Tabs
          ariaLabel="Filter history by decision"
          value={filter}
          onChange={setFilter}
          items={[
            { value: "All", label: "All" },
            { value: "APPROVE", label: "Approve" },
            { value: "BLOCK", label: "Block" },
            { value: "NEEDS_REVIEW", label: "Needs review" },
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          message="No releases match this filter."
          actionLabel="Run release"
          onAction={onRunRelease}
        />
      ) : (
        <div className="sp-table-wrap">
          <table className="sp-table">
            <thead>
              <tr>
                <th>Release</th>
                <th>Decision</th>
                <th className="num">Confidence</th>
                <th className="num">Samples</th>
                <th className="num">Match rate</th>
                <th className="num">Time</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const tone = decisionTone(r.decision);
                return (
                  <tr
                    key={r.id}
                    data-clickable="true"
                    onClick={() => onSelectRelease(r.id)}
                  >
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <code style={{ fontSize: 12.5, color: "var(--text-tertiary)" }}>
                          {r.git_sha.slice(0, 7)}
                        </code>
                        <span style={{ fontWeight: 500 }}>{r.version}</span>
                      </div>
                    </td>
                    <td>
                      <Pill color={tone.color} tint={tone.tint}>
                        {formatDecision(r.decision)}
                      </Pill>
                    </td>
                    <td className="num">{Math.round(r.confidence * 100)}%</td>
                    <td className="num">{formatNumber(r.samples)}</td>
                    <td className="num">{formatPercent(r.match_rate, 1)}</td>
                    <td className="num" style={{ color: "var(--text-tertiary)" }}>
                      {formatRelativeTime(r.started_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
