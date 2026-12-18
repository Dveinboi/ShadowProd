import re
from typing import Any

UUID_RE = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)
ISO_TS_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?\b")
JWT_RE = re.compile(r"\beyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\b")


class NormalizationConfig:
    def __init__(
        self,
        ignore_paths: set[str] | None = None,
        mask_patterns: bool = True,
        unordered_array_paths: set[str] | None = None,
    ) -> None:
        self.ignore_paths = ignore_paths or set()
        self.mask_patterns = mask_patterns
        self.unordered_array_paths = unordered_array_paths or set()


def _mask_string(val: str) -> str:
    val = JWT_RE.sub("<JWT>", val)
    val = UUID_RE.sub("<UUID>", val)
    val = ISO_TS_RE.sub("<TIMESTAMP>", val)
    return val


def normalize_value(
    value: Any,
    config: NormalizationConfig,
    path: str = "$",
) -> Any:
    """Idempotently normalize a JSON value according to rules."""
    if path in config.ignore_paths:
        return "<IGNORED>"

    if isinstance(value, dict):
        return {
            k: normalize_value(v, config, f"{path}.{k}")
            for k, v in sorted(value.items())
            if f"{path}.{k}" not in config.ignore_paths
        }

    if isinstance(value, list):
        normalized_items = [normalize_value(item, config, f"{path}[*]") for item in value]
        if path in config.unordered_array_paths:
            return sorted(normalized_items, key=lambda x: str(x))
        return normalized_items

    if isinstance(value, str) and config.mask_patterns:
        return _mask_string(value)

    return value
