import math
from collections.abc import Sequence

import numpy as np
from scipy import stats


def compare_error_rates(
    prod_errors: int, prod_total: int, shadow_errors: int, shadow_total: int
) -> float:
    """Return p-value comparing shadow vs prod error rates (Fisher's exact or z-test)."""
    if prod_total == 0 or shadow_total == 0:
        return 1.0
    if min(prod_errors, shadow_errors, prod_total - prod_errors, shadow_total - shadow_errors) < 5:
        _, p_val = stats.fisher_exact(
            [[shadow_errors, shadow_total - shadow_errors], [prod_errors, prod_total - prod_errors]],
            alternative="greater",
        )
        return float(p_val)

    p1 = shadow_errors / shadow_total
    p2 = prod_errors / prod_total
    p_pool = (shadow_errors + prod_errors) / (shadow_total + prod_total)
    se = math.sqrt(p_pool * (1 - p_pool) * (1 / shadow_total + 1 / prod_total))
    if se == 0:
        return 1.0
    z = (p1 - p2) / se
    return float(1.0 - stats.norm.cdf(z))


def mann_whitney_latency(prod_ms: Sequence[float], shadow_ms: Sequence[float]) -> float:
    """One-sided Mann-Whitney U test: is shadow latency stochastically greater than prod?"""
    if len(prod_ms) < 5 or len(shadow_ms) < 5:
        return 1.0
    _, p_val = stats.mannwhitneyu(shadow_ms, prod_ms, alternative="greater")
    return float(p_val)


def bootstrap_percentile_diff_ci(
    prod_ms: Sequence[float],
    shadow_ms: Sequence[float],
    percentile: float = 95.0,
    n_boot: int = 500,
    seed: int = 42,
) -> tuple[float, float, float]:
    """Return (pct_change, ci_low_pct, ci_high_pct) for p95/p99 latency."""
    if not prod_ms or not shadow_ms:
        return (0.0, 0.0, 0.0)
    rng = np.random.default_rng(seed)
    p_arr = np.asarray(prod_ms, dtype=float)
    s_arr = np.asarray(shadow_ms, dtype=float)
    base_p = float(np.percentile(p_arr, percentile))
    if base_p <= 0:
        return (0.0, 0.0, 0.0)
    obs_pct = ((float(np.percentile(s_arr, percentile)) - base_p) / base_p) * 100.0

    diffs = []
    for _ in range(n_boot):
        bp = rng.choice(p_arr, size=len(p_arr), replace=True)
        bs = rng.choice(s_arr, size=len(s_arr), replace=True)
        p_val = float(np.percentile(bp, percentile))
        s_val = float(np.percentile(bs, percentile))
        diffs.append(((s_val - p_val) / p_val) * 100.0 if p_val > 0 else 0.0)

    ci_low, ci_high = np.percentile(diffs, [2.5, 97.5])
    return (round(obs_pct, 2), round(float(ci_low), 2), round(float(ci_high), 2))


def benjamini_hochberg(p_values: Sequence[float], alpha: float = 0.05) -> list[bool]:
    """Control FDR across multiple route tests."""
    m = len(p_values)
    if m == 0:
        return []
    indexed = sorted(enumerate(p_values), key=lambda x: x[1])
    significant = [False] * m
    max_k = -1
    for rank, (_, p) in enumerate(indexed, start=1):
        if p <= (rank / m) * alpha:
            max_k = rank
    if max_k > 0:
        for rank in range(max_k):
            orig_idx = indexed[rank][0]
            significant[orig_idx] = True
    return significant


def sprt_error_check(
    errors: int,
    total: int,
    p0: float = 0.01,
    p1: float = 0.05,
    alpha: float = 0.05,
    beta: float = 0.10,
) -> str:
    """Sequential Probability Ratio Test: returns 'REJECT_H0', 'ACCEPT_H0', or 'CONTINUE'."""
    if total == 0:
        return "CONTINUE"
    llr = errors * math.log(p1 / p0) + (total - errors) * math.log((1 - p1) / (1 - p0))
    upper = math.log((1 - beta) / alpha)
    lower = math.log(beta / (1 - alpha))
    if llr >= upper:
        return "REJECT_H0"
    if llr <= lower:
        return "ACCEPT_H0"
    return "CONTINUE"
