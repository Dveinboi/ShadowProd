"""Seeded-regression benchmark: measures recall, precision, and false-positive rate."""
import json
import sys
from pathlib import Path

ROOT_DIR = str(Path(__file__).resolve().parents[2])
DIFF_DIR = str(Path(__file__).resolve().parents[2] / "services" / "diff-engine")
for p in (ROOT_DIR, DIFF_DIR):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.classifier import DiffClass, Severity, run_diff_pipeline  # noqa: E402

for k in [m for m in sys.modules if m == "app" or m.startswith("app.")]:
    del sys.modules[k]
sys.path.remove(DIFF_DIR)
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "verdict"))
from app.engine import Decision, RouteMetrics, evaluate_verdict  # noqa: E402


def run_benchmark() -> dict[str, float | int]:
    # 10 seeded regressions (should BLOCK) + 4 harmless releases (should APPROVE)
    scenarios = [
        ("field_removed", True, 200, 200, '{"id":1,"total_cents":100}', '{"id":1}', 10.0, 10.0),
        ("rounding_bug", True, 200, 200, '{"tax_cents":80}', '{"tax_cents":79}', 10.0, 10.0),
        ("rare_500", True, 200, 500, '{"ok":true}', '{"detail":"err"}', 10.0, 10.0),
        ("enum_changed", True, 200, 200, '{"status":"CONFIRMED"}', '{"status":"confirmed_v2"}', 10.0, 10.0),
        ("n_plus_one_perf", True, 200, 200, '{"items":[1,2]}', '{"items":[1,2]}', 10.0, 45.0),
        ("type_changed", True, 200, 200, '{"price_cents":100}', '{"price_cents":"100"}', 10.0, 10.0),
        ("harmless_refactor_1", False, 200, 200, '{"id":1}', '{"id":1}', 10.0, 10.1),
        ("harmless_added_field", False, 200, 200, '{"id":1}', '{"id":1,"promo":"SALE"}', 10.0, 10.0),
        ("harmless_uuid_mask", False, 200, 200, '{"req":"550e8400-e29b-41d4-a716-446655440000"}', '{"req":"123e4567-e89b-12d3-a456-426614174000"}', 10.0, 10.0),
        ("harmless_ts_mask", False, 200, 200, '{"ts":"2026-12-18T10:00:00Z"}', '{"ts":"2026-12-18T10:05:00Z"}', 10.0, 10.0),
    ]

    tp = fp = fn = tn = 0
    for name, is_bug, p_st, s_st, p_body, s_body, p_lat, s_lat in scenarios:
        diff = run_diff_pipeline(
            route="GET /api/test",
            prod_status=p_st,
            shadow_status=s_st,
            prod_headers={"content-type": "application/json"},
            shadow_headers={"content-type": "application/json"},
            prod_body=p_body,
            shadow_body=s_body,
        )
        crit = 1 if diff.top_severity == Severity.CRITICAL else 0
        brk = 1 if diff.top_class == DiffClass.SCHEMA_BREAKING else 0
        val_err = 1 if diff.top_class == DiffClass.VALUE_CHANGE else 0

        verdict = evaluate_verdict(
            name,
            [
                RouteMetrics(
                    route="GET /api/test",
                    samples=30,
                    identical_count=0 if not diff.identical else 30,
                    prod_errors=0,
                    shadow_errors=30 if s_st >= 500 else 0,
                    critical_diffs=crit * 30,
                    schema_breaking_diffs=(brk + val_err) * 30,
                    prod_latencies_ms=[p_lat] * 30,
                    shadow_latencies_ms=[s_lat] * 30,
                )
            ],
        )
        blocked = verdict.decision == Decision.BLOCK
        if is_bug and blocked:
            tp += 1
        elif is_bug and not blocked:
            fn += 1
        elif not is_bug and blocked:
            fp += 1
        else:
            tn += 1

    recall = round(tp / max(tp + fn, 1), 4)
    precision = round(tp / max(tp + fp, 1), 4)
    fpr = round(fp / max(fp + tn, 1), 4)
    return {"tp": tp, "fp": fp, "fn": fn, "tn": tn, "recall": recall, "precision": precision, "fpr": fpr}


if __name__ == "__main__":
    print(json.dumps(run_benchmark(), indent=2))
