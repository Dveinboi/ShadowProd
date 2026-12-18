from enum import StrEnum
from typing import Any

from pydantic import BaseModel

from app.stats import (
    benjamini_hochberg,
    bootstrap_percentile_diff_ci,
    compare_error_rates,
    mann_whitney_latency,
)


class Decision(StrEnum):
    APPROVE = "APPROVE"
    BLOCK = "BLOCK"
    NEEDS_REVIEW = "NEEDS_REVIEW"


class RouteMetrics(BaseModel):
    route: str
    samples: int
    identical_count: int
    prod_errors: int
    shadow_errors: int
    critical_diffs: int = 0
    schema_breaking_diffs: int = 0
    prod_latencies_ms: list[float] = []
    shadow_latencies_ms: list[float] = []


class VerdictThresholds(BaseModel):
    min_samples_per_route: int = 20
    max_error_rate_delta: float = 0.02
    min_p95_regression_pct: float = 10.0
    alpha: float = 0.05


class VerdictOutput(BaseModel):
    release: str
    decision: Decision
    confidence: float
    samples: int
    match_rate: float
    evidence: list[dict[str, Any]] = []


def evaluate_verdict(
    release: str,
    routes: list[RouteMetrics],
    thresholds: VerdictThresholds | None = None,
) -> VerdictOutput:
    cfg = thresholds or VerdictThresholds()
    total_samples = sum(r.samples for r in routes)
    total_identical = sum(r.identical_count for r in routes)
    match_rate = round(total_identical / total_samples, 4) if total_samples > 0 else 0.0

    evidence: list[dict[str, Any]] = []
    hard_block = False
    needs_review = False

    # 1. Hard gates (deterministic)
    for r in routes:
        if r.critical_diffs > 0:
            hard_block = True
            evidence.append(
                {
                    "type": "STATUS_REGRESSION",
                    "route": r.route,
                    "detail": f"{r.critical_diffs} critical status regressions",
                    "affected": r.critical_diffs,
                }
            )
        if r.schema_breaking_diffs > 0:
            hard_block = True
            evidence.append(
                {
                    "type": "SCHEMA_BREAKING",
                    "route": r.route,
                    "detail": f"{r.schema_breaking_diffs} schema-breaking diffs",
                    "affected": r.schema_breaking_diffs,
                }
            )

    # 2. Statistical checks across routes with Benjamini-Hochberg FDR control
    lat_pvals = [mann_whitney_latency(r.prod_latencies_ms, r.shadow_latencies_ms) for r in routes]
    err_pvals = [
        compare_error_rates(r.prod_errors, r.samples, r.shadow_errors, r.samples) for r in routes
    ]
    lat_sig = benjamini_hochberg(lat_pvals, alpha=cfg.alpha)
    err_sig = benjamini_hochberg(err_pvals, alpha=cfg.alpha)

    for idx, r in enumerate(routes):
        if err_sig[idx] and r.samples > 0:
            delta = (r.shadow_errors - r.prod_errors) / r.samples
            if delta > cfg.max_error_rate_delta:
                hard_block = True
                evidence.append(
                    {
                        "type": "ERROR_RATE_REGRESSION",
                        "route": r.route,
                        "detail": f"error rate +{delta * 100:.2f}% (p={err_pvals[idx]:.4f})",
                        "affected": r.shadow_errors,
                    }
                )

        if lat_sig[idx]:
            pct, ci_lo, ci_hi = bootstrap_percentile_diff_ci(
                r.prod_latencies_ms, r.shadow_latencies_ms, percentile=95.0
            )
            if pct >= cfg.min_p95_regression_pct:
                hard_block = True
                evidence.append(
                    {
                        "type": "PERF_REGRESSION",
                        "route": r.route,
                        "detail": f"p95 +{pct}% (CI {ci_lo}-{ci_hi}%)",
                    }
                )

    # 3. Coverage check
    for r in routes:
        if r.samples < cfg.min_samples_per_route:
            needs_review = True
            evidence.append(
                {
                    "type": "INSUFFICIENT_COVERAGE",
                    "route": r.route,
                    "detail": f"only {r.samples} samples (min {cfg.min_samples_per_route})",
                }
            )

    if hard_block:
        return VerdictOutput(
            release=release,
            decision=Decision.BLOCK,
            confidence=0.97,
            samples=total_samples,
            match_rate=match_rate,
            evidence=evidence,
        )
    if needs_review or total_samples == 0:
        return VerdictOutput(
            release=release,
            decision=Decision.NEEDS_REVIEW,
            confidence=0.60,
            samples=total_samples,
            match_rate=match_rate,
            evidence=evidence,
        )
    return VerdictOutput(
        release=release,
        decision=Decision.APPROVE,
        confidence=0.95,
        samples=total_samples,
        match_rate=match_rate,
        evidence=evidence,
    )
