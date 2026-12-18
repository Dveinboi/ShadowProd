import json
import sys
from pathlib import Path
from typing import Any

from hypothesis import given
from hypothesis import strategies as st

DIFF_ENGINE_DIR = str(Path(__file__).resolve().parents[1])
if DIFF_ENGINE_DIR not in sys.path:
    sys.path.insert(0, DIFF_ENGINE_DIR)

from app.classifier import DiffClass, Severity, run_diff_pipeline  # noqa: E402
from app.comparator import DiffKind, compare_json  # noqa: E402
from app.normalizer import NormalizationConfig, normalize_value  # noqa: E402

json_scalars = st.none() | st.booleans() | st.integers(-1000, 1000) | st.text(max_size=20)
json_values = st.recursive(
    json_scalars,
    lambda children: (
        st.lists(children, max_size=4)
        | st.dictionaries(st.text(min_size=1, max_size=10), children, max_size=4)
    ),
    max_leaves=15,
)


@given(val=json_values)
def test_property_diff_self_is_empty(val: Any) -> None:
    assert compare_json(val, val) == []


@given(val=json_values)
def test_property_normalization_is_idempotent(val: Any) -> None:
    cfg = NormalizationConfig(mask_patterns=True)
    once = normalize_value(val, cfg)
    twice = normalize_value(once, cfg)
    assert once == twice


@given(a=json_values, b=json_values)
def test_property_diff_symmetric_in_kind(a: Any, b: Any) -> None:
    ab = compare_json(a, b)
    ba = compare_json(b, a)
    flip = {
        DiffKind.ADDED: DiffKind.REMOVED,
        DiffKind.REMOVED: DiffKind.ADDED,
        DiffKind.CHANGED: DiffKind.CHANGED,
        DiffKind.TYPE_CHANGED: DiffKind.TYPE_CHANGED,
    }
    assert sorted(d.kind.value for d in ab) == sorted(flip[d.kind].value for d in ba)


def test_uuid_timestamp_masking_and_ignore_paths() -> None:
    cfg = NormalizationConfig(ignore_paths={"$.meta.generated_at"}, mask_patterns=True)
    prod = json.dumps(
        {
            "id": "550e8400-e29b-41d4-a716-446655440000",
            "created_at": "2026-12-18T10:00:00Z",
            "meta": {"generated_at": "123"},
            "total_cents": 1000,
        }
    )
    shadow = json.dumps(
        {
            "id": "123e4567-e89b-12d3-a456-426614174000",
            "created_at": "2026-12-18T10:05:00Z",
            "meta": {"generated_at": "999"},
            "total_cents": 1000,
        }
    )
    res = run_diff_pipeline(
        route="GET /api/orders/{id}",
        prod_status=200,
        shadow_status=200,
        prod_headers={"content-type": "application/json"},
        shadow_headers={"content-type": "application/json"},
        prod_body=prod,
        shadow_body=shadow,
        norm_config=cfg,
    )
    assert res.identical is True


def test_money_exact_vs_float_tolerance() -> None:
    prod = {"score": 0.9001, "price_cents": 100}
    shadow = {"score": 0.9002, "price_cents": 99}
    diffs = compare_json(prod, shadow, float_epsilon=0.01)
    assert len(diffs) == 1
    assert diffs[0].json_path == "$.price_cents"


def test_classification_and_signature_clustering() -> None:
    prod = json.dumps({"items": [{"tax": 10}, {"tax": 20}], "total_cents": 30})
    shadow = json.dumps({"items": [{"tax": 9}, {"tax": 19}], "extra": "ok"})
    res = run_diff_pipeline(
        route="GET /api/orders/{id}",
        prod_status=200,
        shadow_status=200,
        prod_headers={},
        shadow_headers={},
        prod_body=prod,
        shadow_body=shadow,
    )
    assert res.identical is False
    assert res.top_class == DiffClass.SCHEMA_BREAKING
    assert res.top_severity == Severity.HIGH

    tax_sigs = [d.signature for d in res.diffs if d.normalized_path == "$.items[*].tax"]
    assert len(tax_sigs) == 2
    assert tax_sigs[0] == tax_sigs[1]
