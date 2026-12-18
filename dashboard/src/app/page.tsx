"use client";

import React, { useState } from "react";

type VerdictDecision = "APPROVE" | "BLOCK" | "NEEDS_REVIEW";

interface EvidenceItem {
  type: string;
  route: string;
  detail: string;
  affected?: number;
}

export default function DashboardPage() {
  const [release] = useState("v2.4.1");
  const [decision] = useState<VerdictDecision>("BLOCK");
  const [matchRate] = useState(0.962);
  const [evidence] = useState<EvidenceItem[]>([
    {
      type: "SCHEMA_BREAKING",
      route: "GET /api/orders/{id}",
      detail: "field total_cents removed",
      affected: 1204,
    },
    {
      type: "PERF_REGRESSION",
      route: "GET /api/products",
      detail: "p95 +38% (CI 31-45%)",
    },
  ]);

  const badgeColor =
    decision === "APPROVE" ? "#16a34a" : decision === "BLOCK" ? "#dc2626" : "#d97706";

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: "2rem", maxWidth: 960, margin: "0 auto" }}>
      <h1 style={{ fontSize: "1.75rem", marginBottom: "0.5rem" }}>Shadow Production — Release Gate</h1>
      <p style={{ color: "#64748b", marginBottom: "1.5rem" }}>
        Candidate: <strong>{release}</strong> | Match Rate: <strong>{(matchRate * 100).toFixed(2)}%</strong>
      </p>

      <div style={{ padding: "1rem 1.5rem", borderRadius: 8, background: "#f8fafc", border: "1px solid #e2e8f0", marginBottom: "2rem" }}>
        <span>Verdict: </span>
        <strong style={{ color: badgeColor, fontSize: "1.25rem" }}>{decision}</strong>
      </div>

      <h2 style={{ fontSize: "1.25rem", marginBottom: "1rem" }}>Diff Clusters &amp; Evidence</h2>
      <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: "0.75rem" }}>
        {evidence.map((ev, idx) => (
          <li key={idx} style={{ padding: "1rem", borderRadius: 8, border: "1px solid #e2e8f0" }}>
            <strong>[{ev.type}]</strong> <code>{ev.route}</code> — {ev.detail}
            {ev.affected ? <span> ({ev.affected} requests)</span> : null}
          </li>
        ))}
      </ul>
    </main>
  );
}
