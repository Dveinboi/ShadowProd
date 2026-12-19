"""Clean bridge importing diff-engine, verdict, ml, and agents without `app` collisions."""
from __future__ import annotations

import importlib.util
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parents[3]


def _load_service_package(pkg_alias: str, app_dir: Path, order: list[str]) -> dict[str, Any]:
    """Import a microservice's `app/` modules in dependency order under a unique alias."""
    if pkg_alias in sys.modules:
        cached: dict[str, Any] = sys.modules[pkg_alias]  # type: ignore[assignment]
        return cached

    saved_app = {k: v for k, v in sys.modules.items() if k == "app" or k.startswith("app.")}
    for k in list(saved_app.keys()):
        del sys.modules[k]

    app_parent = str(app_dir.parent)
    sys.path.insert(0, app_parent)
    try:
        modules: dict[str, Any] = {}
        for stem in order:
            py_file = app_dir / f"{stem}.py"
            mod_name = f"app.{stem}"
            spec = importlib.util.spec_from_file_location(mod_name, py_file)
            if spec and spec.loader:
                mod = importlib.util.module_from_spec(spec)
                sys.modules[mod_name] = mod
                spec.loader.exec_module(mod)
                modules[stem] = mod
        sys.modules[pkg_alias] = modules  # type: ignore[assignment]
        return modules
    finally:
        if app_parent in sys.path:
            sys.path.remove(app_parent)
        for k in [m for m in sys.modules if m == "app" or m.startswith("app.")]:
            del sys.modules[k]
        sys.modules.update(saved_app)


def load_diff_engine() -> dict[str, Any]:
    return _load_service_package(
        "_shadow_diff_engine",
        ROOT_DIR / "services" / "diff-engine" / "app",
        ["normalizer", "comparator", "classifier"],
    )


def load_verdict_engine() -> dict[str, Any]:
    return _load_service_package(
        "_shadow_verdict_engine",
        ROOT_DIR / "services" / "verdict" / "app",
        ["stats", "engine"],
    )


def load_ml_layer() -> dict[str, Any]:
    return _load_service_package(
        "_shadow_ml_layer",
        ROOT_DIR / "services" / "ml" / "app",
        ["features", "classifier", "changepoint"],
    )
