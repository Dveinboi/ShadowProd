import sys
from pathlib import Path

VERDICT_DIR = str(Path(__file__).resolve().parents[1])
if VERDICT_DIR not in sys.path:
    sys.path.insert(0, VERDICT_DIR)

from app.engine import Decision, RouteMetrics, VerdictThresholds, evaluate_verdict  # noqa: E402
from app.stats import (  # noqa: E402
    benjamini_hochberg,
    bootstrap_percentile_diff_ci,
    compare_error_rates,
    mann_whitney_latency,
    sprt_error_check,
)


def test_statistical_primitives() -> None:
    # Error rate comparison: 0/100 vs 20/100 should be highly significant
    p_err = compare_error_rates(0, 100, 20, 100)
    assert p_err < 0.001

    # Mann-Whitney U: shadow 2x slower than prod
    prod = [10.0 + (i % 5) for i in range(50)]
    shadow = [25.0 + (i % 5) for i in range(50)]
    assert mann_whitney_latency(prod, shadow) < 0.001

    pct, ci_lo, ci_hi = bootstrap_percentile_diff_ci(prod, shadow, percentile=95.0, n_boot=200)
    assert pct > 50.0
    assert ci_lo <= pct <= ci_hi

    # Benjamini-Hochberg
    sig = benjamini_hochberg([0.001, 0.02, 0.80], alpha=0.05)
    assert sig == [True, True, False]

    # SPRT
    assert sprt_error_check(errors=10, total=50) == "REJECT_H0"
    assert sprt_error_check(errors=0, total=200) == "ACCEPT_H0"


def test_verdict_approve_block_and_needs_review() -> None:
    prod_lat = [10.0 + (i % 3) for i in range(30)]
    shadow_lat_ok = [10.2 + (i % 3) for i in range(30)]
    shadow_lat_slow = [20.0 + (i % 3) for i in range(30)]

    # 1. APPROVE
    res_ok = evaluate_verdict(
        "v2-good",
        [
            RouteMetrics(
                route="GET /api/products",
                samples=30,
                identical_count=30,
                prod_errors=0,
                shadow_errors=0,
                prod_latencies_ms=prod_lat,
                shadow_latencies_ms=shadow_lat_ok,
            )
        ],
    )
    assert res_ok.decision == Decision.APPROVE
    assert res_ok.match_rate == 1.0

    # 2. BLOCK on schema breaking + perf regression
    res_bad = evaluate_verdict(
        "v2-bad",
        [
            RouteMetrics(
                route="GET /api/orders/{id}",
                samples=30,
                identical_count=10,
                prod_errors=0,
                shadow_errors=0,
                schema_breaking_diffs=20,
                prod_latencies_ms=prod_lat,
                shadow_latencies_ms=shadow_lat_slow,
            )
        ],
    )
    assert res_bad.decision == Decision.BLOCK
    types = {e["type"] for e in res_bad.evidence}
    assert "SCHEMA_BREAKING" in types
    assert "PERF_REGRESSION" in types

    # 3. NEEDS_REVIEW on insufficient coverage
    res_low = evaluate_verdict(
        "v2-low",
        [
            RouteMetrics(
                route="GET /api/products",
                samples=5,
                identical_count=5,
                prod_errors=0,
                shadow_errors=0,
            )
        ],
        thresholds=VerdictThresholds(min_samples_per_route=20),
    )
    assert res_low.decision == Decision.NEEDS_REVIEW
