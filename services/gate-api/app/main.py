import os
from typing import Any

from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session, sessionmaker

# Reuse Result Store models from verdict service
from services.verdict.app.models import Base, ManualOverride, Release, VerdictRecord

DATABASE_URL = os.getenv(
    "DATABASE_URL", "postgresql+psycopg://shadow:shadow_results_password@localhost:5434/shadow_results"
)
_engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {},
    pool_pre_ping=True,
)
_SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=_engine)


def get_db() -> Any:
    db = _SessionLocal()
    try:
        yield db
    finally:
        db.close()


app = FastAPI(title="ShadowProd Release Gate API", version="1.0.0")


class RegisterReleaseRequest(BaseModel):
    git_sha: str = Field(min_length=4, max_length=64)
    version: str = Field(min_length=1, max_length=64)


class OverrideRequest(BaseModel):
    actor: str = Field(min_length=1, max_length=128)
    decision: str = Field(pattern="^(APPROVE|BLOCK|NEEDS_REVIEW)$")
    reason: str = Field(min_length=5)


def github_check_conclusion(decision: str) -> str:
    if decision == "APPROVE":
        return "success"
    if decision == "BLOCK":
        return "failure"
    return "action_required"


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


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
        "evidence": evidence,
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
