"use client";

import React, { useMemo, useState } from "react";
import type { VerdictDetail } from "../lib/types";
import { formatNumber } from "../lib/format";
import { Card, EmptyState, Pill, Tabs } from "./ui";
import { LatencyLineChart } from "./charts";

export function LatencyScreen({ verdict }: { verdict: VerdictDetail | null }) {
  const [percentile, setPercentile] = useState<"p50" | "p95" | "p99">("p95");

  const routes = verdict?.latency_by_route ?? [];

  const points = useMemo(
    () =>
      routes.map((r) => ({
        label: r.route,
        prod: percentile === "p50" ? r.prod_p50 : percentile === "p95" ? r.prod_p95 : r.prod_p99,
        shadow:
          percentile === "p50" ? r.shadow_p50 : percentile === "p95" ? r.shadow_p95 : r.shadow_p99,
      })),
    [routes, percentile]
  );

  const changepointEv = verdict?.evidence.find((e) => e.type === "ML_CHANGEPOINT");

  if (!verdict || routes.length === 0) {
    return (
      <Card>
        <EmptyState message="No latency measurements available for this release." />
      </Card>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 32 }}>
      <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
              Latency distribution, prod vs shadow
            </h2>
            <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--text-secondary)" }}>
              Per-route percentile comparison in milliseconds.
            </p>
          </div>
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
        <LatencyLineChart
          points={points}
          height={260}
          deployIndex={0}
          changepointLabel={changepointEv ? "Shift detected after deploy" : undefined}
        />
      </Card>

      <Card style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <h2 style={{ margin: 0, fontSize: 16, lineHeight: "24px", fontWeight: 600, letterSpacing: "-0.01em" }}>
          Latency by route
        </h2>
        <div className="sp-table-wrap">
          <table className="sp-table">
            <thead>
              <tr>
                <th>Route</th>
                <th className="num">Samples</th>
                <th className="num">p50</th>
                <th className="num">p95</th>
                <th className="num">p99</th>
                <th className="num">Delta</th>
                <th>Verdict</th>
              </tr>
            </thead>
            <tbody>
              {routes.map((r) => {
                const regressed = r.p95_delta_pct >= 10 || r.shadow_errors > r.prod_errors;
                const improved = r.p95_delta_pct <= -5 && r.shadow_errors <= r.prod_errors;
                return (
                  <tr key={r.route}>
                    <td>
                      <code style={{ fontSize: 12.5 }}>{r.route}</code>
                    </td>
                    <td className="num">{formatNumber(r.samples)}</td>
                    <td className="num">
                      {r.prod_p50.toFixed(1)} / {r.shadow_p50.toFixed(1)}
                    </td>
                    <td className="num">
                      {r.prod_p95.toFixed(1)} / {r.shadow_p95.toFixed(1)}
                    </td>
                    <td className="num">
                      {r.prod_p99.toFixed(1)} / {r.shadow_p99.toFixed(1)}
                    </td>
                    <td
                      className="num"
                      style={{
                        color: regressed
                          ? "var(--block)"
                          : improved
                            ? "var(--approve)"
                            : "var(--text-secondary)",
                        fontWeight: 500,
                      }}
                    >
                      {r.p95_delta_pct >= 0 ? "+" : ""}
                      {r.p95_delta_pct.toFixed(1)}%
                    </td>
                    <td>
                      {regressed ? (
                        <Pill color="var(--block)" tint="var(--block-tint)">
                          Block
                        </Pill>
                      ) : (
                        <Pill color="var(--approve)" tint="var(--approve-tint)">
                          Approve
                        </Pill>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
