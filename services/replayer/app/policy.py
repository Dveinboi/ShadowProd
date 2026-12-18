from enum import StrEnum
from fnmatch import fnmatch
from pathlib import Path

import yaml
from pydantic import BaseModel


class ReplayPolicy(StrEnum):
    REPLAY = "replay"
    REPLAY_ISOLATED = "replay_isolated"
    SKIP = "skip"


class RouteMatch(BaseModel):
    method: str
    path: str


class RouteRule(BaseModel):
    match: RouteMatch
    policy: ReplayPolicy


class PolicyConfig(BaseModel):
    routes: list[RouteRule] = []
    default_policy: ReplayPolicy = ReplayPolicy.SKIP


class PolicyEngine:
    def __init__(self, config: PolicyConfig) -> None:
        self._config = config

    @classmethod
    def from_yaml(cls, path: str | Path) -> "PolicyEngine":
        raw = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
        return cls(PolicyConfig.model_validate(raw))

    def evaluate(self, method: str, path: str) -> ReplayPolicy:
        upper_method = method.upper()
        for rule in self._config.routes:
            if rule.match.method.upper() in (upper_method, "*") and fnmatch(path, rule.match.path):
                return rule.policy
        return self._config.default_policy
