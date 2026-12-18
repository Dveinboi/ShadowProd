from pydantic import BaseModel


class DiffClusterFeaturesInput(BaseModel):
    release_id: str
    json_path: str
    kind: str  # added, removed, changed, type_changed, status_changed
    cluster_size: int
    total_requests: int
    is_money_field: bool = False
    has_volatile_pattern: bool = False
    relative_numeric_delta: float = 0.0


FEATURE_NAMES = [
    "path_depth",
    "is_money_field",
    "has_volatile_pattern",
    "is_status_changed",
    "is_removed",
    "is_added",
    "is_type_changed",
    "cluster_size",
    "share_affected",
    "relative_numeric_delta",
]


def extract_features(item: DiffClusterFeaturesInput) -> list[float]:
    depth = float(item.json_path.count(".") + item.json_path.count("["))
    share = item.cluster_size / max(item.total_requests, 1)
    return [
        depth,
        1.0 if item.is_money_field else 0.0,
        1.0 if item.has_volatile_pattern else 0.0,
        1.0 if item.kind == "status_changed" else 0.0,
        1.0 if item.kind == "removed" else 0.0,
        1.0 if item.kind == "added" else 0.0,
        1.0 if item.kind == "type_changed" else 0.0,
        float(item.cluster_size),
        share,
        item.relative_numeric_delta,
    ]
