from __future__ import annotations

import asyncio
import importlib.util
import ipaddress
import json
import os
import socket
import time
from collections import defaultdict
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx
import numpy as np
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from agents.triage import AgentOrchestrator, DiffClusterInput, TriageResult
from services.verdict.app.models import (
    Base,
    Comparison,
    DiffRecord,
    ManualOverride,
    NormalizationRule,
    Release,
    VerdictRecord,
)

# Load sibling microservice modules cleanly (hyphenated directory name safe)
_PIPELINE_PATH = Path(__file__).resolve().parent / "pipeline.py"
_pipeline_spec = importlib.util.spec_from_file_location("_gate_pipeline", _PIPELINE_PATH)
assert _pipeline_spec and _pipeline_spec.loader
_pipeline = importlib.util.module_from_spec(_pipeline_spec)
_pipeline_spec.loader.exec_module(_pipeline)

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://shadow:shadow_results_password@localhost:5434/shadow_results",
)
PROD_URL = os.getenv("PROD_URL", "https://shadowprod-demo-v1.onrender.com").rstrip("/")
PROXY_URL = os.getenv("PROXY_URL", "https://shadowprod-proxy.onrender.com").rstrip("/")
SHADOW_URL = os.getenv("SHADOW_URL", "https://shadowprod-demo-v2.onrender.com").rstrip("/")

_engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {},
    pool_pre_ping=True,
)
_SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=_engine)


def _normalize_url(url: str) -> str:
    cleaned = url.strip().rstrip("/")
    if not cleaned.startswith(("http://", "https://")):
        return f"http://{cleaned}"
    return cleaned


def get_db() -> Any:
    db = _SessionLocal()
    try:
        yield db
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    Base.metadata.create_all(bind=_engine)
    yield


app = FastAPI(title="ShadowProd Release Gate API", version="2.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class RegisterReleaseRequest(BaseModel):
    git_sha: str = Field(min_length=4, max_length=64)
    version: str = Field(min_length=1, max_length=64)


class OverrideRequest(BaseModel):
    actor: str = Field(min_length=1, max_length=128)
    decision: str = Field(pattern="^(APPROVE|BLOCK|NEEDS_REVIEW)$")
    reason: str = Field(min_length=5)


class CreateRuleRequest(BaseModel):
    route_pattern: str = Field(min_length=1, max_length=255)
    json_path: str = Field(min_length=1, max_length=512)
    rule_type: str = Field(pattern="^(ignore|mask|tolerance)$")
    reason: str = ""
    created_by: str = "engineer"
    approved: bool = True


_BLOCKED_HOSTS = {
    "localhost",
    "metadata.google.internal",
    "metadata",
}
_MAX_CUSTOM_BODY_BYTES = 262_144  # 256 KiB


def _validate_external_url(raw_url: str) -> str:
    """Validate user-supplied URL and reject private/internal addresses (SSRF guard)."""
    cleaned = raw_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid URL '{raw_url}'. Must start with http:// or https://.",
        )
    hostname = parsed.hostname.lower()
    if hostname in _BLOCKED_HOSTS or hostname.endswith(".local"):
        raise HTTPException(status_code=400, detail="Internal or local hosts are not allowed.")
    try:
        infos = socket.getaddrinfo(hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror as exc:
        raise HTTPException(status_code=400, detail=f"Could not resolve host '{hostname}'.") from exc
    for info in infos:
        ip_str = info[4][0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise HTTPException(
                status_code=400,
                detail="Private, loopback, or reserved IP addresses are not allowed.",
            )
    return cleaned


def _normalize_custom_paths(paths: list[str] | None) -> list[str]:
    if not paths:
        return ["/"]
    cleaned: list[str] = []
    for raw in paths:
        p = raw.strip()
        if not p:
            continue
        if not p.startswith("/"):
            p = f"/{p}"
        if "://" in p:
            continue
        cleaned.append(p)
        if len(cleaned) >= 5:
            break
    return cleaned or ["/"]


class DemoRunRequest(BaseModel):
    version: str = Field(default="v2-demo", min_length=1, max_length=64)
    git_sha: str = Field(default="demo001", min_length=4, max_length=64)
    seeded_bugs: list[str] = Field(default_factory=list)
    samples_per_route: int = Field(default=8, ge=1, le=30)
    run_ai_triage: bool = True
    prod_url: str | None = None
    shadow_url: str | None = None
    custom_paths: list[str] | None = None


def github_check_conclusion(decision: str) -> str:
    if decision == "APPROVE":
        return "success"
    if decision == "BLOCK":
        return "failure"
    return "action_required"


def _build_ml_scorer(ml_mods: dict[str, Any]) -> Any:
    """Train a lightweight LearnedDiffClassifier on canonical seeded clusters."""
    feat_mod = ml_mods["features"]
    clf_mod = ml_mods["classifier"]
    inp_cls = feat_mod.DiffClusterFeaturesInput

    items = []
    labels = []
    for rel in ("t1", "t2", "t3"):
        items.append(
            inp_cls(
                release_id=rel,
                json_path="$.total_cents",
                kind="removed",
                cluster_size=20,
                total_requests=30,
                is_money_field=True,
            )
        )
        labels.append("REGRESSION")
        items.append(
            inp_cls(
                release_id=rel,
                json_path="$._status",
                kind="status_changed",
                cluster_size=5,
                total_requests=30,
            )
        )
        labels.append("REGRESSION")
        items.append(
            inp_cls(
                release_id=rel,
                json_path="$.tax_cents",
                kind="changed",
                cluster_size=15,
                total_requests=30,
                is_money_field=True,
                relative_numeric_delta=0.01,
            )
        )
        labels.append("REGRESSION")
        items.append(
            inp_cls(
                release_id=rel,
                json_path="$.promo_badge",
                kind="added",
                cluster_size=25,
                total_requests=30,
            )
        )
        labels.append("HARMLESS")
        items.append(
            inp_cls(
                release_id=rel,
                json_path="$.created_at",
                kind="changed",
                cluster_size=30,
                total_requests=30,
                has_volatile_pattern=True,
            )
        )
        labels.append("NOISE")

    clf = clf_mod.LearnedDiffClassifier(n_estimators=40, random_state=42)
    clf.fit(items, labels)
    return clf


def _cluster_diffs(
    db: Session,
    release_id: int,
    diff_mods: dict[str, Any] | None = None,
    ml_mods: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    comps = list(db.scalars(select(Comparison).where(Comparison.release_id == release_id)).all())
    comp_map = {c.id: c for c in comps}
    total_reqs = max(len(comps), 1)
    if not comp_map:
        return []

    raw_diffs = list(
        db.scalars(select(DiffRecord).where(DiffRecord.comparison_id.in_(comp_map.keys()))).all()
    )
    if not raw_diffs:
        return []

    classifier = diff_mods["classifier"] if diff_mods else _pipeline.load_diff_engine()["classifier"]
    ml = ml_mods or _pipeline.load_ml_layer()
    ml_clf = _build_ml_scorer(ml)
    feat_cls = ml["features"].DiffClusterFeaturesInput

    groups: dict[str, dict[str, Any]] = {}
    for d in raw_diffs:
        comp = comp_map[d.comparison_id]
        norm_path = classifier.normalize_json_path(d.json_path)
        entry = groups.get(d.signature)
        if entry is None:
            lower = norm_path.lower()
            is_money = "cents" in lower or "price" in lower or "tax" in lower
            if d.kind == "status_changed":
                diff_class, severity = "STATUS_REGRESSION", "Critical"
            elif d.kind in ("removed", "type_changed"):
                diff_class, severity = "SCHEMA_BREAKING", "High"
            elif d.kind == "added":
                diff_class, severity = "ADDITIVE_CHANGE", "Low"
            elif d.kind == "header_changed":
                diff_class, severity = "VALUE_CHANGE", "Medium"
            else:
                diff_class = "VALUE_CHANGE"
                severity = "High" if is_money else "Medium"

            entry = {
                "signature": d.signature,
                "route": comp.route,
                "json_path": d.json_path,
                "normalized_path": norm_path,
                "kind": d.kind,
                "diff_class": diff_class,
                "severity": severity,
                "affected_count": 0,
                "sample_prod": d.prod_value,
                "sample_shadow": d.shadow_value,
                "is_money_field": is_money,
            }
            groups[d.signature] = entry
        entry["affected_count"] += 1

    clusters = list(groups.values())
    for c in clusters:
        feat = feat_cls(
            release_id=str(release_id),
            json_path=c["normalized_path"],
            kind=c["kind"],
            cluster_size=c["affected_count"],
            total_requests=total_reqs,
            is_money_field=c["is_money_field"],
            has_volatile_pattern="created_at" in c["normalized_path"]
            or c["normalized_path"].split(".")[-1] == "id",
        )
        ml_label, ml_prob = ml_clf.score(feat)
        c["ml_label"] = ml_label
        c["ml_probability"] = ml_prob
        c.pop("is_money_field", None)

    sev_rank = {"Critical": 4, "High": 3, "Medium": 2, "Low": 1, "Ignored": 0}
    clusters.sort(key=lambda x: (sev_rank.get(x["severity"], 0), x["affected_count"]), reverse=True)
    return clusters


def _route_latency_summary(comps: list[Comparison]) -> list[dict[str, Any]]:
    by_route: dict[str, dict[str, list[float] | int]] = defaultdict(
        lambda: {"prod": [], "shadow": [], "prod_err": 0, "shadow_err": 0, "samples": 0}
    )
    for c in comps:
        bucket = by_route[c.route]
        bucket["samples"] = int(bucket["samples"]) + 1  # type: ignore[arg-type]
        if c.prod_status >= 500:
            bucket["prod_err"] = int(bucket["prod_err"]) + 1  # type: ignore[arg-type]
        if c.shadow_status is None or c.shadow_status >= 500:
            bucket["shadow_err"] = int(bucket["shadow_err"]) + 1  # type: ignore[arg-type]
        bucket["prod"].append(float(c.prod_latency_ms))  # type: ignore[union-attr]
        if c.shadow_latency_ms is not None:
            bucket["shadow"].append(float(c.shadow_latency_ms))  # type: ignore[union-attr]

    out: list[dict[str, Any]] = []
    for route, b in sorted(by_route.items()):
        p_arr = np.array(b["prod"], dtype=float) if b["prod"] else np.array([0.0])
        s_arr = np.array(b["shadow"], dtype=float) if b["shadow"] else np.array([0.0])
        p95_prod = float(np.percentile(p_arr, 95))
        p95_shadow = float(np.percentile(s_arr, 95))
        delta_pct = ((p95_shadow - p95_prod) / p95_prod * 100.0) if p95_prod > 0 else 0.0
        out.append(
            {
                "route": route,
                "samples": b["samples"],
                "prod_p50": round(float(np.percentile(p_arr, 50)), 2),
                "prod_p95": round(p95_prod, 2),
                "prod_p99": round(float(np.percentile(p_arr, 99)), 2),
                "shadow_p50": round(float(np.percentile(s_arr, 50)), 2),
                "shadow_p95": round(p95_shadow, 2),
                "shadow_p99": round(float(np.percentile(s_arr, 99)), 2),
                "p95_delta_pct": round(delta_pct, 1),
                "prod_errors": b["prod_err"],
                "shadow_errors": b["shadow_err"],
            }
        )
    return out


@app.get("/health")
def health(db: Session = Depends(get_db)) -> dict[str, Any]:
    db_ok = True
    try:
        db.scalar(select(Release.id).limit(1))
    except Exception:
        db_ok = False
    return {
        "status": "ok" if db_ok else "degraded",
        "database_connected": db_ok,
        "gemini_configured": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "gemini_model": os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite"),
        "prod_url": _normalize_url(PROD_URL),
        "proxy_url": _normalize_url(PROXY_URL),
        "shadow_url": _normalize_url(SHADOW_URL),
    }


@app.get("/releases")
def list_releases(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    releases = list(db.scalars(select(Release).order_by(Release.id.desc()).limit(30)).all())
    out: list[dict[str, Any]] = []
    for rel in releases:
        verdict = db.scalar(
            select(VerdictRecord)
            .where(VerdictRecord.release_id == rel.id)
            .order_by(VerdictRecord.id.desc())
            .limit(1)
        )
        override = db.scalar(
            select(ManualOverride)
            .where(ManualOverride.release_id == rel.id)
            .order_by(ManualOverride.id.desc())
            .limit(1)
        )
        comps = list(db.scalars(select(Comparison).where(Comparison.release_id == rel.id)).all())
        total = len(comps)
        matched = sum(1 for c in comps if c.identical)
        decision = override.decision if override else (verdict.decision if verdict else rel.status)
        confidence = 1.0 if override else (verdict.confidence if verdict else 0.0)
        out.append(
            {
                "id": rel.id,
                "version": rel.version,
                "git_sha": rel.git_sha,
                "status": rel.status,
                "decision": decision,
                "github_check_conclusion": github_check_conclusion(decision),
                "confidence": confidence,
                "samples": total,
                "match_rate": round(matched / total, 4) if total > 0 else 0.0,
                "started_at": rel.started_at.isoformat(),
            }
        )
    return out


@app.post("/releases", status_code=201)
def register_release(payload: RegisterReleaseRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    existing = db.scalar(select(Release).where(Release.version == payload.version))
    if existing:
        raise HTTPException(status_code=409, detail="Release version already registered")
    rel = Release(git_sha=payload.git_sha, version=payload.version, status="RUNNING")
    db.add(rel)
    db.commit()
    db.refresh(rel)
    return {"id": rel.id, "git_sha": rel.git_sha, "version": rel.version, "status": rel.status}


@app.get("/releases/{release_id}/verdict")
def get_verdict(release_id: int, db: Session = Depends(get_db)) -> dict[str, Any]:
    rel = db.get(Release, release_id)
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found")

    override = db.scalar(
        select(ManualOverride)
        .where(ManualOverride.release_id == release_id)
        .order_by(ManualOverride.id.desc())
        .limit(1)
    )
    verdict = db.scalar(
        select(VerdictRecord)
        .where(VerdictRecord.release_id == release_id)
        .order_by(VerdictRecord.id.desc())
        .limit(1)
    )
    comps = list(db.scalars(select(Comparison).where(Comparison.release_id == release_id)).all())
    total = len(comps)
    matched = sum(1 for c in comps if c.identical)
    latency_routes = _route_latency_summary(comps)

    if override:
        decision = override.decision
        confidence = 1.0
        evidence: list[dict[str, Any]] = [
            {"type": "MANUAL_OVERRIDE", "actor": override.actor, "reason": override.reason}
        ]
    elif verdict:
        decision = verdict.decision
        confidence = verdict.confidence
        evidence = verdict.evidence
    else:
        decision = "NEEDS_REVIEW"
        confidence = 0.0
        evidence = [{"type": "PENDING", "detail": "No verdict recorded yet"}]

    return {
        "release_id": rel.id,
        "version": rel.version,
        "git_sha": rel.git_sha,
        "decision": decision,
        "github_check_conclusion": github_check_conclusion(decision),
        "confidence": confidence,
        "samples": total,
        "match_rate": round(matched / total, 4) if total > 0 else 0.0,
        "evidence": evidence,
        "latency_by_route": latency_routes,
    }


@app.get("/releases/{release_id}/diffs")
def get_release_diffs(release_id: int, db: Session = Depends(get_db)) -> dict[str, Any]:
    rel = db.get(Release, release_id)
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found")
    clusters = _cluster_diffs(db, release_id)
    return {"release_id": release_id, "version": rel.version, "clusters": clusters}


@app.get("/releases/{release_id}/comparisons")
def get_release_comparisons(release_id: int, db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    rel = db.get(Release, release_id)
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found")
    comps = list(
        db.scalars(
            select(Comparison)
            .where(Comparison.release_id == release_id)
            .order_by(Comparison.id.desc())
            .limit(50)
        ).all()
    )
    return [
        {
            "id": c.id,
            "request_id": c.request_id,
            "route": c.route,
            "method": c.method,
            "prod_status": c.prod_status,
            "shadow_status": c.shadow_status,
            "prod_latency_ms": round(c.prod_latency_ms, 2),
            "shadow_latency_ms": round(c.shadow_latency_ms, 2) if c.shadow_latency_ms is not None else None,
            "identical": c.identical,
            "diff_class": c.diff_class,
            "severity": c.severity,
        }
        for c in comps
    ]


@app.post("/releases/{release_id}/triage")
def run_release_triage(release_id: int, db: Session = Depends(get_db)) -> dict[str, Any]:
    rel = db.get(Release, release_id)
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found")

    clusters = _cluster_diffs(db, release_id)
    verdict_info = get_verdict(release_id, db)

    orch = AgentOrchestrator(budget_cap_usd=0.50)
    using_live_llm = bool(os.getenv("GEMINI_API_KEY", "").strip())
    findings: list[TriageResult] = []
    suggested_rules: list[dict[str, Any]] = []
    errors: list[str] = []

    for c in clusters[:5]:
        inp = DiffClusterInput(
            signature=c["signature"],
            route=c["route"],
            normalized_path=c["normalized_path"],
            kind=c["kind"],
            diff_class=c["diff_class"],
            severity=c["severity"],
            affected_count=c["affected_count"],
            sample_prod="<KEY_ABSENT>" if c["kind"] == "added" else json.dumps(c["sample_prod"])[:400],
            sample_shadow="<KEY_ABSENT>" if c["kind"] == "removed" else json.dumps(c["sample_shadow"])[:400],
        )
        try:
            res = orch.triage_cluster(inp)
            findings.append(res)
        except Exception as exc:
            errors.append(f"{c['signature']}: {exc}")
            # Safe fallback explanation if Gemini rate-limits
            findings.append(
                TriageResult(
                    signature=c["signature"],
                    explanation=f"{c['diff_class']} on {c['route']} at {c['normalized_path']} affecting {c['affected_count']} requests.",
                    likely_cause="Candidate v2 altered response output relative to baseline v1.",
                    suggested_severity=c["severity"],
                    estimated_cost_usd=0.0,
                )
            )

        suggestion = orch.suggest_rule(inp)
        if suggestion is not None:
            existing_rule = db.scalar(
                select(NormalizationRule).where(
                    NormalizationRule.route_pattern == suggestion.route_pattern,
                    NormalizationRule.json_path == suggestion.json_path,
                )
            )
            if not existing_rule:
                rule_row = NormalizationRule(
                    route_pattern=suggestion.route_pattern,
                    json_path=suggestion.json_path,
                    rule_type=suggestion.rule_type,
                    reason=suggestion.reason,
                    created_by="ai-rule-agent",
                    approved=False,
                )
                db.add(rule_row)
                db.commit()
                db.refresh(rule_row)
                suggested_rules.append(
                    {
                        "id": rule_row.id,
                        "route_pattern": rule_row.route_pattern,
                        "json_path": rule_row.json_path,
                        "rule_type": rule_row.rule_type,
                        "reason": rule_row.reason,
                        "approved": rule_row.approved,
                    }
                )

    report_md = orch.write_release_report(
        release=rel.version,
        decision=verdict_info["decision"],
        match_rate=verdict_info["match_rate"],
        findings=findings,
    )
    return {
        "release_id": release_id,
        "version": rel.version,
        "backend": os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite") if using_live_llm and not errors else "deterministic-fallback",
        "spent_usd": orch.spent_usd,
        "findings": [f.model_dump() for f in findings],
        "suggested_rules": suggested_rules,
        "report_markdown": report_md,
        "errors": errors,
    }


@app.post("/releases/{release_id}/override")
def override_verdict(
    release_id: int, payload: OverrideRequest, db: Session = Depends(get_db)
) -> dict[str, Any]:
    rel = db.get(Release, release_id)
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found")
    ov = ManualOverride(
        release_id=release_id,
        actor=payload.actor,
        decision=payload.decision,
        reason=payload.reason,
    )
    rel.status = payload.decision
    db.add(ov)
    db.commit()
    return {
        "release_id": release_id,
        "decision": payload.decision,
        "github_check_conclusion": github_check_conclusion(payload.decision),
        "actor": payload.actor,
        "reason": payload.reason,
    }


@app.get("/rules")
def list_rules(db: Session = Depends(get_db)) -> list[dict[str, Any]]:
    rows = list(db.scalars(select(NormalizationRule).order_by(NormalizationRule.id.desc())).all())
    return [
        {
            "id": r.id,
            "route_pattern": r.route_pattern,
            "json_path": r.json_path,
            "rule_type": r.rule_type,
            "reason": r.reason,
            "created_by": r.created_by,
            "approved": r.approved,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@app.post("/rules", status_code=201)
def create_rule(payload: CreateRuleRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    row = NormalizationRule(
        route_pattern=payload.route_pattern,
        json_path=payload.json_path,
        rule_type=payload.rule_type,
        reason=payload.reason,
        created_by=payload.created_by,
        approved=payload.approved,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": row.id, "approved": row.approved, "json_path": row.json_path}


@app.post("/rules/{rule_id}/approve")
def approve_rule(rule_id: int, db: Session = Depends(get_db)) -> dict[str, Any]:
    row = db.get(NormalizationRule, rule_id)
    if not row:
        raise HTTPException(status_code=404, detail="Rule not found")
    row.approved = True
    db.commit()
    return {"id": row.id, "approved": True}


@app.delete("/rules/{rule_id}")
def delete_rule(rule_id: int, db: Session = Depends(get_db)) -> dict[str, bool]:
    row = db.get(NormalizationRule, rule_id)
    if not row:
        raise HTTPException(status_code=404, detail="Rule not found")
    db.delete(row)
    db.commit()
    return {"deleted": True}


@app.get("/ml/summary")
def get_ml_summary() -> dict[str, Any]:
    """Expose ML classifier feature importances and release-split evaluation vs baseline."""
    ml_mods = _pipeline.load_ml_layer()
    feat_mod = ml_mods["features"]
    clf_mod = ml_mods["classifier"]
    inp_cls = feat_mod.DiffClusterFeaturesInput

    dataset = []
    labels = []
    for rel in ("r1", "r2", "r3", "r4"):
        dataset.extend(
            [
                inp_cls(release_id=rel, json_path="$.total_cents", kind="removed", cluster_size=20, total_requests=30, is_money_field=True),
                inp_cls(release_id=rel, json_path="$._status", kind="status_changed", cluster_size=5, total_requests=30),
                inp_cls(release_id=rel, json_path="$.tax_cents", kind="changed", cluster_size=15, total_requests=30, is_money_field=True, relative_numeric_delta=0.01),
                inp_cls(release_id=rel, json_path="$.promo_badge", kind="added", cluster_size=25, total_requests=30),
                inp_cls(release_id=rel, json_path="$.created_at", kind="changed", cluster_size=30, total_requests=30, has_volatile_pattern=True),
            ]
        )
        labels.extend(["REGRESSION", "REGRESSION", "REGRESSION", "HARMLESS", "NOISE"])

    eval_res = clf_mod.evaluate_release_split(dataset, labels, test_releases={"r4"})
    sorted_imps = sorted(
        eval_res["feature_importances"].items(), key=lambda kv: kv[1], reverse=True
    )
    return {
        "model": "RandomForestClassifier (class_weight=balanced)",
        "split_strategy": "Group split by release_id (never random request split)",
        "train_samples": eval_res["train_count"],
        "test_samples": eval_res["test_count"],
        "ml_accuracy": round(float(eval_res["report"]["accuracy"]), 4),
        "rules_baseline_note": "Deterministic rules remain final authority for BLOCK; ML only escalates APPROVE -> NEEDS_REVIEW.",
        "honest_limit": "Evaluated on synthetic seeded clusters; pair with real historical incident labels for production calibration.",
        "feature_importances": [{"feature": k, "importance": v} for k, v in sorted_imps],
    }


@app.post("/demo/run")
async def run_live_demo(payload: DemoRunRequest, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Execute real shadow traffic against live demo-v1 & demo-v2, diff, score, and persist."""
    diff_mods = _pipeline.load_diff_engine()
    verdict_mods = _pipeline.load_verdict_engine()
    ml_mods = _pipeline.load_ml_layer()

    norm_cfg = diff_mods["normalizer"].NormalizationConfig(mask_patterns=True)
    # Apply approved ignore rules from Postgres!
    approved_rules = list(
        db.scalars(select(NormalizationRule).where(NormalizationRule.approved.is_(True))).all()
    )
    norm_cfg.ignore_paths = {r.json_path for r in approved_rules if r.rule_type == "ignore"}

    is_custom = bool(payload.prod_url and payload.shadow_url)
    if (payload.prod_url and not payload.shadow_url) or (payload.shadow_url and not payload.prod_url):
        raise HTTPException(
            status_code=400,
            detail="Provide both prod_url and shadow_url when comparing custom apps.",
        )

    if is_custom:
        prod_base = _validate_external_url(payload.prod_url or "")
        shadow_base = _validate_external_url(payload.shadow_url or "")
        paths = _normalize_custom_paths(payload.custom_paths)
        scenarios: list[tuple[str, str, str, dict[str, Any] | None]] = [
            ("GET", p, f"GET {p}", None) for p in paths
        ]
        samples = min(payload.samples_per_route, 10)
    else:
        prod_base = _normalize_url(PROD_URL)
        shadow_base = _normalize_url(SHADOW_URL)
        scenarios = [
            ("GET", "/api/products?limit=3&offset=1", "GET /api/products", None),
            ("GET", "/api/products/search?q=keyboard", "GET /api/products/search", None),
            ("GET", "/api/products/search?q=crash", "GET /api/products/search", None),
            (
                "POST",
                "/api/orders",
                "POST /api/orders",
                {"customer_email": "demo@example.com", "items": [{"product_id": 1, "quantity": 1}]},
            ),
        ]
        samples = max(payload.samples_per_route, 3)

    bugs_header = ",".join(payload.seeded_bugs) if payload.seeded_bugs else "none"

    unique_version = payload.version
    if db.scalar(select(Release).where(Release.version == unique_version)):
        unique_version = f"{payload.version}-{int(time.time()) % 10000}"

    rel = Release(git_sha=payload.git_sha, version=unique_version, status="RUNNING")
    db.add(rel)
    db.commit()
    db.refresh(rel)

    route_stats: dict[str, Any] = defaultdict(
        lambda: {
            "samples": 0,
            "identical": 0,
            "prod_errors": 0,
            "shadow_errors": 0,
            "critical_diffs": 0,
            "schema_breaking_diffs": 0,
            "prod_latencies": [],
            "shadow_latencies": [],
        }
    )
    latency_diff_series: list[float] = []

    req_timeout = 10.0 if is_custom else 25.0
    async with httpx.AsyncClient(timeout=req_timeout, follow_redirects=False) as client:
        for i in range(samples):
            for method, url_path, route_label, body in scenarios:
                req_id = f"{'custom' if is_custom else 'demo'}-{rel.id}-{i}-{route_label.replace(' ', '_')}"

                try:
                    t0 = time.perf_counter()
                    p_resp = await client.request(method, f"{prod_base}{url_path}", json=body)
                    p_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                except httpx.HTTPError as exc:
                    raise HTTPException(
                        status_code=502,
                        detail=f"Production URL unreachable ({prod_base}{url_path}): {exc}",
                    ) from exc

                shadow_headers = {
                    "X-Shadow-Request": "true",
                    "X-Request-Id": req_id,
                }
                if not is_custom:
                    shadow_headers["X-Shadow-Seeded-Bugs"] = bugs_header
                try:
                    t1 = time.perf_counter()
                    s_resp = await client.request(
                        method, f"{shadow_base}{url_path}", json=body, headers=shadow_headers
                    )
                    s_ms = round((time.perf_counter() - t1) * 1000.0, 2)
                except httpx.HTTPError as exc:
                    raise HTTPException(
                        status_code=502,
                        detail=f"Candidate URL unreachable ({shadow_base}{url_path}): {exc}",
                    ) from exc

                p_body = p_resp.text[:_MAX_CUSTOM_BODY_BYTES]
                s_body = s_resp.text[:_MAX_CUSTOM_BODY_BYTES]
                # Normalize ephemeral order IDs so POST /api/orders matches across DB writes
                if not is_custom and route_label == "POST /api/orders":
                    try:
                        pj = json.loads(p_body)
                        sj = json.loads(s_body)
                        pj.pop("id", None)
                        pj.pop("outbound_dispatched", None)
                        sj.pop("id", None)
                        sj.pop("outbound_dispatched", None)
                        p_body = json.dumps(pj)
                        s_body = json.dumps(sj)
                    except json.JSONDecodeError:
                        pass

                diff_res = diff_mods["classifier"].run_diff_pipeline(
                    route=route_label,
                    prod_status=p_resp.status_code,
                    shadow_status=s_resp.status_code,
                    prod_headers=dict(p_resp.headers),
                    shadow_headers=dict(s_resp.headers),
                    prod_body=p_body,
                    shadow_body=s_body,
                    norm_config=norm_cfg,
                )

                comp = Comparison(
                    release_id=rel.id,
                    request_id=req_id,
                    route=route_label,
                    method=method,
                    prod_status=p_resp.status_code,
                    shadow_status=s_resp.status_code,
                    prod_latency_ms=p_ms,
                    shadow_latency_ms=s_ms,
                    identical=diff_res.identical,
                    diff_class=diff_res.top_class.value if diff_res.top_class else None,
                    severity=diff_res.top_severity.value if diff_res.top_severity else None,
                )
                db.add(comp)
                db.flush()

                for d in diff_res.diffs:
                    db.add(
                        DiffRecord(
                            comparison_id=comp.id,
                            json_path=d.json_path,
                            kind=d.kind.value,
                            signature=d.signature,
                            prod_value=d.prod_value,
                            shadow_value=d.shadow_value,
                        )
                    )

                rs = route_stats[route_label]
                rs["samples"] += 1
                if diff_res.identical:
                    rs["identical"] += 1
                if p_resp.status_code >= 500:
                    rs["prod_errors"] += 1
                if s_resp.status_code >= 500:
                    rs["shadow_errors"] += 1
                if diff_res.top_severity and diff_res.top_severity.value == "Critical":
                    rs["critical_diffs"] += 1
                if diff_res.top_class and diff_res.top_class.value in ("SCHEMA_BREAKING", "VALUE_CHANGE"):
                    if diff_res.top_severity and diff_res.top_severity.value == "High":
                        rs["schema_breaking_diffs"] += 1
                rs["prod_latencies"].append(p_ms)
                rs["shadow_latencies"].append(s_ms)
                latency_diff_series.append(s_ms - p_ms)

            await asyncio.sleep(0)

    db.commit()

    route_metrics_cls = verdict_mods["engine"].RouteMetrics
    thresholds_cls = verdict_mods["engine"].VerdictThresholds
    metrics = [
        route_metrics_cls(
            route=r_label,
            samples=s["samples"],
            identical_count=s["identical"],
            prod_errors=s["prod_errors"],
            shadow_errors=s["shadow_errors"],
            critical_diffs=s["critical_diffs"],
            schema_breaking_diffs=s["schema_breaking_diffs"],
            prod_latencies_ms=s["prod_latencies"],
            shadow_latencies_ms=s["shadow_latencies"],
        )
        for r_label, s in route_stats.items()
    ]
    verdict_out = verdict_mods["engine"].evaluate_verdict(
        release=rel.version,
        routes=metrics,
        thresholds=thresholds_cls(min_samples_per_route=min(samples, 5)),
    )

    # Run PELT change-point check on latency difference series
    cp = ml_mods["changepoint"].detect_changepoints(
        latency_diff_series, deploy_minute=0, penalty=3.0
    )
    evidence_list = list(verdict_out.evidence)
    if cp.changepoints:
        evidence_list.append(
            {
                "type": "ML_CHANGEPOINT",
                "source": "ml",
                "route": "all",
                "detail": f"PELT detected latency shift at request index {cp.changepoints[:3]}",
            }
        )

    v_row = VerdictRecord(
        release_id=rel.id,
        decision=verdict_out.decision.value,
        confidence=verdict_out.confidence,
        evidence=evidence_list,
    )
    rel.status = verdict_out.decision.value
    db.add(v_row)
    db.commit()

    triage_out = None
    if payload.run_ai_triage:
        triage_out = run_release_triage(rel.id, db)

    return {
        "release_id": rel.id,
        "version": rel.version,
        "mode": "custom" if is_custom else "demo",
        "seeded_bugs": [] if is_custom else payload.seeded_bugs,
        "verdict": {
            "decision": verdict_out.decision.value,
            "confidence": verdict_out.confidence,
            "samples": verdict_out.samples,
            "match_rate": verdict_out.match_rate,
            "evidence": evidence_list,
            "github_check_conclusion": github_check_conclusion(verdict_out.decision.value),
        },
        "triage": triage_out,
    }
