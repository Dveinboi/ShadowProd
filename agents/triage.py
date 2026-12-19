import json
import os
import re
from typing import Protocol

import httpx
from pydantic import BaseModel, Field

INJECTION_RE = re.compile(
    r"(ignore previous instructions|system prompt|you are now|<\|im_start\|>)",
    re.IGNORECASE,
)


def sanitize_untrusted(text: str, max_len: int = 500) -> str:
    """Defend against prompt injection from untrusted shadow payloads."""
    cleaned = INJECTION_RE.sub("[FILTERED]", text)
    return cleaned[:max_len]


class DiffClusterInput(BaseModel):
    signature: str
    route: str
    normalized_path: str
    kind: str = "changed"
    diff_class: str
    severity: str
    affected_count: int
    sample_prod: str
    sample_shadow: str


class TriageResult(BaseModel):
    signature: str
    explanation: str
    likely_cause: str
    suggested_severity: str
    estimated_cost_usd: float = 0.001


class RuleSuggestion(BaseModel):
    route_pattern: str
    json_path: str
    rule_type: str = Field(pattern="^(ignore|mask|tolerance)$")
    reason: str
    requires_human_approval: bool = True


class LLMBackend(Protocol):
    def triage(self, cluster: DiffClusterInput) -> TriageResult: ...


class DeterministicFallbackBackend:
    """Offline/test backend when no external LLM API key is configured."""

    def triage(self, cluster: DiffClusterInput) -> TriageResult:
        return TriageResult(
            signature=cluster.signature,
            explanation=(
                f"{cluster.diff_class} on {cluster.route} at {cluster.normalized_path} "
                f"affecting {cluster.affected_count} requests."
            ),
            likely_cause="Candidate v2 altered response structure or calculation logic.",
            suggested_severity=cluster.severity,
            estimated_cost_usd=0.0,
        )


class GeminiLLMBackend:
    """Live Gemini API backend for AI diff triage."""

    def __init__(self, api_key: str, model: str = "gemini-3.5-flash-lite") -> None:
        self._api_key = api_key
        self._model = model

    def triage(self, cluster: DiffClusterInput) -> TriageResult:
        kind_note = ""
        if cluster.kind == "removed":
            kind_note = (
                "IMPORTANT: diff kind is 'removed', meaning the JSON key was completely OMITTED "
                "from shadow v2's response (do NOT say shadow returned null).\n"
            )
        elif cluster.kind == "added":
            kind_note = (
                "IMPORTANT: diff kind is 'added', meaning shadow v2 introduced a new JSON key "
                "that was absent in prod v1 (do NOT say prod returned null).\n"
            )
        elif cluster.kind == "status_changed":
            kind_note = "IMPORTANT: diff kind is 'status_changed' (HTTP status code regression).\n"
        elif cluster.kind == "type_changed":
            kind_note = "IMPORTANT: diff kind is 'type_changed' (JSON value type changed).\n"

        prompt = (
            "You are a senior SRE triaging a shadow-production diff cluster. "
            "Respond ONLY with valid JSON matching keys: explanation, likely_cause, suggested_severity. "
            "Keep explanation to 1-2 concise sentences and likely_cause to 1 concrete sentence.\n"
            f"{kind_note}"
            f"Route: {cluster.route}\n"
            f"Path: {cluster.normalized_path}\n"
            f"Kind: {cluster.kind} | Class: {cluster.diff_class} "
            f"(severity={cluster.severity}, affected={cluster.affected_count})\n"
            f"Prod sample: {cluster.sample_prod}\n"
            f"Shadow sample: {cluster.sample_shadow}\n"
        )
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self._model}:generateContent?key={self._api_key}"
        )
        resp = httpx.post(
            url,
            json={
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseMimeType": "application/json"},
            },
            timeout=25.0,
        )
        resp.raise_for_status()
        text = resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
        if text.startswith("```"):
            text = text.strip("`").removeprefix("json").strip()
        data = json.loads(text)
        return TriageResult(
            signature=cluster.signature,
            explanation=str(data.get("explanation", "")),
            likely_cause=str(data.get("likely_cause", "")),
            suggested_severity=str(data.get("suggested_severity", cluster.severity)),
            estimated_cost_usd=0.001,
        )


def default_backend() -> LLMBackend:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key:
        return GeminiLLMBackend(
            api_key=api_key, model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
        )
    return DeterministicFallbackBackend()


class AgentOrchestrator:
    def __init__(
        self,
        backend: LLMBackend | None = None,
        budget_cap_usd: float = 0.50,
    ) -> None:
        self._backend: LLMBackend = backend or default_backend()
        self._budget_cap_usd = budget_cap_usd
        self._spent_usd = 0.0
        self._cache: dict[str, TriageResult] = {}

    @property
    def spent_usd(self) -> float:
        return round(self._spent_usd, 6)

    def triage_cluster(self, cluster: DiffClusterInput) -> TriageResult:
        if cluster.signature in self._cache:
            return self._cache[cluster.signature]
        if self._spent_usd >= self._budget_cap_usd:
            raise RuntimeError("Release AI budget cap exceeded")

        safe_cluster = cluster.model_copy(
            update={
                "sample_prod": sanitize_untrusted(cluster.sample_prod),
                "sample_shadow": sanitize_untrusted(cluster.sample_shadow),
            }
        )
        result = self._backend.triage(safe_cluster)
        self._spent_usd += result.estimated_cost_usd
        self._cache[cluster.signature] = result
        return result

    def suggest_rule(self, cluster: DiffClusterInput) -> RuleSuggestion | None:
        if cluster.diff_class not in ("NOISE", "ORDERING_ONLY", "ADDITIVE_CHANGE"):
            return None
        return RuleSuggestion(
            route_pattern=cluster.route,
            json_path=cluster.normalized_path,
            rule_type="ignore",
            reason=f"Cluster {cluster.signature} appears non-breaking ({cluster.diff_class}).",
            requires_human_approval=True,
        )

    def write_release_report(
        self,
        release: str,
        decision: str,
        match_rate: float,
        findings: list[TriageResult],
    ) -> str:
        lines = [
            f"# Shadow Production Report: `{release}`",
            f"- **Verdict:** `{decision}`",
            f"- **Match Rate:** `{match_rate * 100:.2f}%`",
            "",
            "## Top Findings",
        ]
        if not findings:
            lines.append("- No regressions detected.")
        for f in findings:
            lines.append(
                f"- **[{f.suggested_severity}]** `{f.signature}`: {f.explanation} "
                f"(Likely cause: {f.likely_cause})"
            )
        return "\n".join(lines)
