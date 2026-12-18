from enum import StrEnum
from typing import Any

from pydantic import BaseModel

HEADER_ALLOWLIST = {"content-type", "cache-control", "access-control-allow-origin"}


class DiffKind(StrEnum):
    ADDED = "added"
    REMOVED = "removed"
    CHANGED = "changed"
    TYPE_CHANGED = "type_changed"
    STATUS_CHANGED = "status_changed"
    HEADER_CHANGED = "header_changed"


class DiffItem(BaseModel):
    json_path: str
    kind: DiffKind
    prod_value: Any = None
    shadow_value: Any = None


def compare_status(prod_status: int, shadow_status: int | None) -> list[DiffItem]:
    if shadow_status is None or prod_status != shadow_status:
        return [
            DiffItem(
                json_path="$._status",
                kind=DiffKind.STATUS_CHANGED,
                prod_value=prod_status,
                shadow_value=shadow_status,
            )
        ]
    return []


def compare_headers(prod_headers: dict[str, str], shadow_headers: dict[str, str]) -> list[DiffItem]:
    diffs: list[DiffItem] = []
    prod_norm = {k.lower(): v for k, v in prod_headers.items() if k.lower() in HEADER_ALLOWLIST}
    shadow_norm = {k.lower(): v for k, v in shadow_headers.items() if k.lower() in HEADER_ALLOWLIST}
    for key in sorted(set(prod_norm) | set(shadow_norm)):
        pv = prod_norm.get(key)
        sv = shadow_norm.get(key)
        if pv != sv:
            diffs.append(
                DiffItem(
                    json_path=f"$._headers.{key}",
                    kind=DiffKind.HEADER_CHANGED,
                    prod_value=pv,
                    shadow_value=sv,
                )
            )
    return diffs


def _is_money_path(path: str) -> bool:
    lower = path.lower()
    return "cents" in lower or "price" in lower or "amount" in lower or "tax" in lower


def compare_json(
    prod: Any,
    shadow: Any,
    path: str = "$",
    float_epsilon: float = 0.0,
) -> list[DiffItem]:
    """Recursively compare two normalized JSON structures."""
    if type(prod) is not type(shadow):
        # Allow int vs float comparison if float_epsilon > 0 and not money
        if (
            isinstance(prod, (int, float))
            and isinstance(shadow, (int, float))
            and not isinstance(prod, bool)
            and not isinstance(shadow, bool)
            and float_epsilon > 0
            and not _is_money_path(path)
            and abs(float(prod) - float(shadow)) <= float_epsilon
        ):
            return []
        return [
            DiffItem(
                json_path=path,
                kind=DiffKind.TYPE_CHANGED,
                prod_value=prod,
                shadow_value=shadow,
            )
        ]

    if isinstance(prod, dict):
        diffs: list[DiffItem] = []
        all_keys = sorted(set(prod.keys()) | set(shadow.keys()))
        for k in all_keys:
            child_path = f"{path}.{k}"
            if k not in prod:
                diffs.append(
                    DiffItem(json_path=child_path, kind=DiffKind.ADDED, shadow_value=shadow[k])
                )
            elif k not in shadow:
                diffs.append(
                    DiffItem(json_path=child_path, kind=DiffKind.REMOVED, prod_value=prod[k])
                )
            else:
                diffs.extend(compare_json(prod[k], shadow[k], child_path, float_epsilon))
        return diffs

    if isinstance(prod, list):
        diffs = []
        min_len = min(len(prod), len(shadow))
        for idx in range(min_len):
            diffs.extend(compare_json(prod[idx], shadow[idx], f"{path}[{idx}]", float_epsilon))
        for idx in range(min_len, len(prod)):
            diffs.append(
                DiffItem(json_path=f"{path}[{idx}]", kind=DiffKind.REMOVED, prod_value=prod[idx])
            )
        for idx in range(min_len, len(shadow)):
            diffs.append(
                DiffItem(json_path=f"{path}[{idx}]", kind=DiffKind.ADDED, shadow_value=shadow[idx])
            )
        return diffs

    if isinstance(prod, float) and float_epsilon > 0 and not _is_money_path(path):
        if abs(prod - shadow) <= float_epsilon:
            return []

    if prod != shadow:
        return [
            DiffItem(
                json_path=path,
                kind=DiffKind.CHANGED,
                prod_value=prod,
                shadow_value=shadow,
            )
        ]
    return []
