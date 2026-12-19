import type { Decision } from "./types";

export const GATE_API =
  process.env.NEXT_PUBLIC_GATE_API_URL || "https://shadowprod-gate-api.onrender.com";

export const PROXY_URL =
  process.env.NEXT_PUBLIC_PROXY_URL || "https://shadowprod-proxy.onrender.com";

export function formatDecision(decision?: Decision | string): string {
  if (decision === "APPROVE") return "Approve";
  if (decision === "BLOCK") return "Block";
  if (decision === "NEEDS_REVIEW") return "Needs review";
  if (decision === "RUNNING") return "Running";
  return "Needs review";
}

export function decisionTone(decision?: Decision | string): {
  color: string;
  tint: string;
} {
  if (decision === "APPROVE") return { color: "var(--approve)", tint: "var(--approve-tint)" };
  if (decision === "BLOCK") return { color: "var(--block)", tint: "var(--block-tint)" };
  if (decision === "NEEDS_REVIEW") return { color: "var(--review)", tint: "var(--review-tint)" };
  return { color: "var(--info)", tint: "var(--info-tint)" };
}

export function severityTone(severity: string): {
  color: string;
  tint: string;
} {
  if (severity === "Critical") return { color: "var(--block)", tint: "var(--block-tint)" };
  if (severity === "High") return { color: "var(--block)", tint: "var(--block-tint)" };
  if (severity === "Medium") return { color: "var(--review)", tint: "var(--review-tint)" };
  return { color: "var(--info)", tint: "var(--info-tint)" };
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

export function formatPercent(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function truncateMiddle(text: string, maxLen = 28): string {
  if (text.length <= maxLen) return text;
  const keep = Math.floor((maxLen - 3) / 2);
  return `${text.slice(0, keep)}...${text.slice(-keep)}`;
}

export function formatRelativeTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatClockTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function verdictReason(decision?: Decision, evidenceCount = 0, samples = 0): string {
  if (decision === "APPROVE") {
    return `Traffic matched across ${formatNumber(samples)} sampled requests with no blocking regressions.`;
  }
  if (decision === "BLOCK") {
    const noun = evidenceCount === 1 ? "finding" : "findings";
    return `Blocked by ${evidenceCount} deterministic or statistical ${noun} on protected routes.`;
  }
  if (samples === 0) {
    return "Insufficient samples collected. Run a shadow release to evaluate behavior.";
  }
  return "Review required before promotion due to incomplete coverage or elevated variance.";
}
