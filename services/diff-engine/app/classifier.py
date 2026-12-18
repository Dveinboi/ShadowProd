import hashlib
import json
import re
from enum import StrEnum
from typing import Any

from pydantic import BaseModel

from app.comparator import DiffItem, DiffKind, compare_headers, compare_json, compare_status
from app.normalizer import NormalizationConfig, normalize_value

INDEX_RE = re.compile(r"\[\d+\]")


class DiffClass(StrEnum):
    STATUS_REGRESSION = "STATUS_REGRESSION"
    SCHEMA_BREAKING = "SCHEMA_BREAKING"
    VALUE_CHANGE = "VALUE_CHANGE"
    ADDITIVE_CHANGE = "ADDITIVE_CHANGE"
    ORDERING_ONLY = "ORDERING_ONLY"
    NOISE = "NOISE"


class Severity(StrEnum):
    CRITICAL = "Critical"
    HIGH = "High"
    MEDIUM = "Medium"
    LOW = "Low"
    IGNORED = "Ignored"


class ClassifiedDiff(BaseModel):
    json_path: str
    normalized_path: str
    kind: DiffKind
    diff_class: DiffClass
    severity: Severity
    signature: str
    prod_value: Any = None
    shadow_value: Any = None


class DiffComparisonResult(BaseModel):
    identical: bool
    top_class: DiffClass | None = None
    top_severity: Severity | None = None
    diffs: list[ClassifiedDiff] = []


def normalize_json_path(path: str) -> str:
    return INDEX_RE.sub("[*]", path)


def _value_shape(val: Any) -> str:
    if val is None:
        return "null"
    if isinstance(val, bool):
        return "bool"
    if isinstance(val, int):
        return "int"
    if isinstance(val, float):
        return "float"
    if isinstance(val, str):
        return "str"
    if isinstance(val, list):
        return "list"
    if isinstance(val, dict):
        return "dict"
    return "other"


def compute_signature(
    route: str, norm_path: str, kind: DiffKind, prod_val: Any, shadow_val: Any
) -> str:
    shape = f"{_value_shape(prod_val)}->{_value_shape(shadow_val)}"
    raw = f"{route}|{norm_path}|{kind.value}|{shape}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def classify_diff(route: str, item: DiffItem) -> ClassifiedDiff:
    norm_path = normalize_json_path(item.json_path)
    sig = compute_signature(route, norm_path, item.kind, item.prod_value, item.shadow_value)

    if item.kind == DiffKind.STATUS_CHANGED:
        diff_class, severity = DiffClass.STATUS_REGRESSION, Severity.CRITICAL
    elif item.kind in (DiffKind.REMOVED, DiffKind.TYPE_CHANGED):
        diff_class, severity = DiffClass.SCHEMA_BREAKING, Severity.HIGH
    elif item.kind == DiffKind.ADDED:
        diff_class, severity = DiffClass.ADDITIVE_CHANGE, Severity.LOW
    elif item.kind == DiffKind.HEADER_CHANGED:
        diff_class, severity = DiffClass.VALUE_CHANGE, Severity.MEDIUM
    else:
        lower = norm_path.lower()
        is_money = "cents" in lower or "price" in lower or "tax" in lower
        diff_class = DiffClass.VALUE_CHANGE
        severity = Severity.HIGH if is_money else Severity.MEDIUM

    return ClassifiedDiff(
        json_path=item.json_path,
        normalized_path=norm_path,
        kind=item.kind,
        diff_class=diff_class,
        severity=severity,
        signature=sig,
        prod_value=item.prod_value,
        shadow_value=item.shadow_value,
    )


_SEVERITY_RANK = {
    Severity.CRITICAL: 4,
    Severity.HIGH: 3,
    Severity.MEDIUM: 2,
    Severity.LOW: 1,
    Severity.IGNORED: 0,
}


_CLASS_RANK = {
    DiffClass.STATUS_REGRESSION: 5,
    DiffClass.SCHEMA_BREAKING: 4,
    DiffClass.VALUE_CHANGE: 3,
    DiffClass.ADDITIVE_CHANGE: 2,
    DiffClass.ORDERING_ONLY: 1,
    DiffClass.NOISE: 0,
}


def run_diff_pipeline(
    route: str,
    prod_status: int,
    shadow_status: int | None,
    prod_headers: dict[str, str],
    shadow_headers: dict[str, str],
    prod_body: str,
    shadow_body: str,
    norm_config: NormalizationConfig | None = None,
    float_epsilon: float = 0.0,
) -> DiffComparisonResult:
    cfg = norm_config or NormalizationConfig()
    raw_diffs: list[DiffItem] = []
    raw_diffs.extend(compare_status(prod_status, shadow_status))
    raw_diffs.extend(compare_headers(prod_headers, shadow_headers))

    if prod_body or shadow_body:
        try:
            prod_json = json.loads(prod_body) if prod_body else None
            shadow_json = json.loads(shadow_body) if shadow_body else None
            prod_norm = normalize_value(prod_json, cfg)
            shadow_norm = normalize_value(shadow_json, cfg)
            raw_diffs.extend(compare_json(prod_norm, shadow_norm, "$", float_epsilon))
        except json.JSONDecodeError:
            if prod_body != shadow_body:
                raw_diffs.append(
                    DiffItem(
                        json_path="$",
                        kind=DiffKind.CHANGED,
                        prod_value=prod_body[:200],
                        shadow_value=shadow_body[:200],
                    )
                )

    classified = [classify_diff(route, d) for d in raw_diffs]
    if not classified:
        return DiffComparisonResult(identical=True)

    top = max(classified, key=lambda c: (_SEVERITY_RANK[c.severity], _CLASS_RANK[c.diff_class]))
    return DiffComparisonResult(
        identical=False,
        top_class=top.diff_class,
        top_severity=top.severity,
        diffs=classified,
    )
