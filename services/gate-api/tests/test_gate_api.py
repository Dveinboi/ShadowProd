import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT_DIR = str(Path(__file__).resolve().parents[3])
GATE_DIR = str(Path(__file__).resolve().parents[1])
for p in (ROOT_DIR, GATE_DIR):
    if p not in sys.path:
        sys.path.insert(0, p)


def test_gate_api_lifecycle(tmp_path) -> None:
    db_file = tmp_path / "gate_test.db"
    os.environ["DATABASE_URL"] = f"sqlite:///{db_file}"

    from app import main as gate_main

    from services.verdict.app.models import Base

    Base.metadata.create_all(bind=gate_main._engine)
    client = TestClient(gate_main.app)

    # Register release
    r = client.post("/releases", json={"git_sha": "abc1234", "version": "v2.4.1"})
    assert r.status_code == 201
    rel_id = r.json()["id"]

    # Duplicate version -> 409
    r_dup = client.post("/releases", json={"git_sha": "abc1234", "version": "v2.4.1"})
    assert r_dup.status_code == 409

    # Initial verdict -> NEEDS_REVIEW / action_required
    r_v = client.get(f"/releases/{rel_id}/verdict")
    assert r_v.status_code == 200
    assert r_v.json()["decision"] == "NEEDS_REVIEW"
    assert r_v.json()["github_check_conclusion"] == "action_required"

    # Manual override -> APPROVE / success
    r_ov = client.post(
        f"/releases/{rel_id}/override",
        json={"actor": "parva", "decision": "APPROVE", "reason": "Verified harmless refactor"},
    )
    assert r_ov.status_code == 200
    assert r_ov.json()["github_check_conclusion"] == "success"

    r_v2 = client.get(f"/releases/{rel_id}/verdict")
    assert r_v2.json()["decision"] == "APPROVE"
    assert r_v2.json()["evidence"][0]["type"] == "MANUAL_OVERRIDE"
