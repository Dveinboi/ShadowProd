"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";

export function Sparkline({
  values,
  height = 48,
}: {
  values: number[];
  height?: number;
}) {
  const width = 180;
  const pts = values.length >= 2 ? values : [0, 0];
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const pad = 4;

  const d = pts
    .map((v, i) => {
      const x = (i / Math.max(pts.length - 1, 1)) * width;
      const y = height - pad - ((v - min) / span) * (height - pad * 2);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: "100%", height, display: "block" }}
      aria-hidden="true"
    >
      <path
        d={d}
        fill="none"
        stroke="var(--text-tertiary)"
        strokeWidth={1.25}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export interface LatencySeriesPoint {
  label: string;
  prod: number;
  shadow: number;
}

export function LatencyLineChart({
  points,
  height = 220,
  deployIndex,
  changepointLabel,
}: {
  points: LatencySeriesPoint[];
  height?: number;
  deployIndex?: number;
  changepointLabel?: string;
}) {
  const width = 640;
  const padL = 44;
  const padR = 16;
  const padT = 20;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const drawnRef = useRef(false);
  const [animateDraw, setAnimateDraw] = useState(false);

  useEffect(() => {
    if (!drawnRef.current) {
      drawnRef.current = true;
      setAnimateDraw(true);
    }
  }, []);

  const { maxVal, prodPath, shadowPath, yTicks } = useMemo(() => {
    const safePts = points.length >= 2 ? points : [{ label: "Start", prod: 0, shadow: 0 }, { label: "End", prod: 0, shadow: 0 }];
    const allVals = safePts.flatMap((p) => [p.prod, p.shadow]);
    const mv = Math.max(...allVals, 10) * 1.15;
    const toX = (i: number) => padL + (i / Math.max(safePts.length - 1, 1)) * innerW;
    const toY = (v: number) => padT + innerH - (v / mv) * innerH;
    const pp = safePts
      .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.prod).toFixed(1)}`)
      .join(" ");
    const sp = safePts
      .map((p, i) => `${i === 0 ? "M" : "L"}${toX(i).toFixed(1)},${toY(p.shadow).toFixed(1)}`)
      .join(" ");
    const ticks = [0, mv / 2, mv].map((v) => ({
      val: Math.round(v),
      y: toY(v),
    }));
    return { maxVal: mv, prodPath: pp, shadowPath: sp, yTicks: ticks };
  }, [points, innerW, innerH]);

  const safePts = points.length >= 2 ? points : [{ label: "Start", prod: 0, shadow: 0 }, { label: "End", prod: 0, shadow: 0 }];
  const xFor = (i: number) => padL + (i / Math.max(safePts.length - 1, 1)) * innerW;
  const yFor = (v: number) => padT + innerH - (v / maxVal) * innerH;

  const hoverPoint = hoverIdx !== null ? safePts[hoverIdx] : null;
  const hoverDelta = hoverPoint
    ? hoverPoint.shadow - hoverPoint.prod
    : 0;

  return (
    <div style={{ position: "relative", width: "100%" }}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", height: "auto", display: "block" }}
        onMouseLeave={() => setHoverIdx(null)}
        role="img"
        aria-label="Latency comparison line chart, production versus shadow"
      >
        {yTicks.map((t) => (
          <g key={t.val}>
            <line
              x1={padL}
              y1={t.y}
              x2={width - padR}
              y2={t.y}
              stroke="var(--chart-grid)"
              strokeWidth={1}
            />
            <text
              x={padL - 8}
              y={t.y + 4}
              textAnchor="end"
              fontSize={11}
              fill="var(--text-tertiary)"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {t.val}
            </text>
          </g>
        ))}

        {typeof deployIndex === "number" && deployIndex >= 0 && deployIndex < safePts.length && (
          <g>
            <line
              x1={xFor(deployIndex)}
              y1={padT}
              x2={xFor(deployIndex)}
              y2={padT + innerH}
              stroke="var(--line-strong)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <text
              x={xFor(deployIndex) + 4}
              y={padT + 10}
              fontSize={11}
              fill="var(--text-tertiary)"
            >
              Deploy
            </text>
          </g>
        )}

        <path
          d={prodPath}
          fill="none"
          stroke="var(--chart-prod)"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={animateDraw ? "anim-line" : undefined}
          strokeDasharray={animateDraw ? 1400 : undefined}
          strokeDashoffset={animateDraw ? 1400 : undefined}
        />
        <path
          d={shadowPath}
          fill="none"
          stroke="var(--chart-shadow)"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={animateDraw ? "anim-line" : undefined}
          strokeDasharray={animateDraw ? 1400 : undefined}
          strokeDashoffset={animateDraw ? 1400 : undefined}
        />

        {hoverIdx !== null && hoverPoint && (
          <g>
            <line
              x1={xFor(hoverIdx)}
              y1={padT}
              x2={xFor(hoverIdx)}
              y2={padT + innerH}
              stroke="var(--line-strong)"
              strokeWidth={1}
            />
            <circle cx={xFor(hoverIdx)} cy={yFor(hoverPoint.prod)} r={3.5} fill="var(--chart-prod)" />
            <circle cx={xFor(hoverIdx)} cy={yFor(hoverPoint.shadow)} r={3.5} fill="var(--chart-shadow)" />
          </g>
        )}

        {safePts.map((p, i) => (
          <g key={`${p.label}-${i}`}>
            {(i === 0 || i === safePts.length - 1 || i === Math.floor(safePts.length / 2)) && (
              <text
                x={xFor(i)}
                y={height - 8}
                textAnchor={i === 0 ? "start" : i === safePts.length - 1 ? "end" : "middle"}
                fontSize={11}
                fill="var(--text-tertiary)"
              >
                {p.label.length > 18 ? p.label.slice(0, 18) : p.label}
              </text>
            )}
            <rect
              x={xFor(i) - innerW / Math.max(safePts.length * 2, 2)}
              y={padT}
              width={innerW / Math.max(safePts.length, 1)}
              height={innerH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
            />
          </g>
        ))}
      </svg>

      {hoverIdx !== null && hoverPoint && (
        <div
          style={{
            position: "absolute",
            top: 8,
            right: 12,
            background: "var(--bg-surface)",
            boxShadow: "var(--shadow-2)",
            borderRadius: "var(--r-md)",
            padding: "8px 12px",
            fontSize: 12,
            lineHeight: "18px",
            pointerEvents: "none",
          }}
        >
          <div style={{ fontWeight: 500, color: "var(--text-primary)", marginBottom: 2 }}>
            {hoverPoint.label}
          </div>
          <div className="tabular" style={{ color: "var(--text-secondary)" }}>
            Prod: {hoverPoint.prod.toFixed(1)} ms
          </div>
          <div className="tabular" style={{ color: "var(--text-secondary)" }}>
            Shadow: {hoverPoint.shadow.toFixed(1)} ms
          </div>
          <div
            className="tabular"
            style={{
              color: hoverDelta > 10 ? "var(--block)" : "var(--text-tertiary)",
              fontWeight: 500,
            }}
          >
            Delta: {hoverDelta >= 0 ? "+" : ""}
            {hoverDelta.toFixed(1)} ms
          </div>
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, fontSize: 12, color: "var(--text-tertiary)" }}>
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 10, height: 2, background: "var(--chart-prod)", display: "inline-block" }} />
            Prod
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span style={{ width: 10, height: 2, background: "var(--chart-shadow)", display: "inline-block" }} />
            Shadow
          </span>
        </div>
        {changepointLabel && <span>{changepointLabel}</span>}
      </div>
    </div>
  );
}
