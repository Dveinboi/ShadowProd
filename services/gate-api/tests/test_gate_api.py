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


def test_custom_url_validation_and_ssrf_guard(monkeypatch) -> None:
    import socket

    import pytest
    from app import main as gate_main
    from fastapi import HTTPException

    # Reject non-HTTP schemes and local/metadata hosts
    for bad in (
        "file:///etc/passwd",
        "ftp://example.com",
        "http://localhost:8000",
        "https://metadata.google.internal",
        "http://service.local",
    ):
        with pytest.raises(HTTPException) as exc:
            gate_main._validate_external_url(bad)
        assert exc.value.status_code == 400

    # Reject private / loopback / link-local IPs
    for bad_ip in ("127.0.0.1", "10.0.0.5", "169.254.169.254", "192.168.1.1"):
        monkeypatch.setattr(
            socket,
            "getaddrinfo",
            lambda _h, _p, _ip=bad_ip: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (_ip, 443))],
        )
        with pytest.raises(HTTPException) as exc:
            gate_main._validate_external_url("https://api.example.com")
        assert exc.value.status_code == 400

    # Accept valid public IP
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda _h, _p: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
    )
    assert gate_main._validate_external_url("https://api.example.com/") == "https://api.example.com"

    # Path normalization caps at 5 and drops embedded schemes
    paths = gate_main._normalize_custom_paths(
        ["users/1", "/posts/1", "http://evil.com", "/a", "/b", "/c", "/d"]
    )
    assert paths == ["/users/1", "/posts/1", "/a", "/b", "/c"]


def test_custom_url_comparison_end_to_end(tmp_path, monkeypatch) -> None:
    import socket

    import httpx

    db_file = tmp_path / "gate_custom.db"
    os.environ["DATABASE_URL"] = f"sqlite:///{db_file}"

    from app import main as gate_main

    from services.verdict.app.models import Base

    Base.metadata.create_all(bind=gate_main._engine)
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda _h, _p: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))],
    )

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def request(self, method: str, url: str, json=None, headers=None):
            if "v1.example.com" in url:
                return httpx.Response(
                    200,
                    json={"id": 1, "total_cents": 500},
                    headers={"content-type": "application/json"},
                )
            if "good-v2.example.com" in url:
                return httpx.Response(
                    200,
                    json={"id": 1, "total_cents": 500},
                    headers={"content-type": "application/json"},
                )
            return httpx.Response(
                200,
                json={"id": 1},
                headers={"content-type": "application/json"},
            )

    monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)
    client = TestClient(gate_main.app)

    # Missing shadow_url -> 400
    r_bad_req = client.post(
        "/demo/run",
        json={"version": "v2-missing", "prod_url": "https://v1.example.com"},
    )
    assert r_bad_req.status_code == 400

    # Matching custom URLs -> APPROVE
    r_ok = client.post(
        "/demo/run",
        json={
            "version": "custom-good",
            "prod_url": "https://v1.example.com",
            "shadow_url": "https://good-v2.example.com",
            "custom_paths": ["/orders/1"],
            "samples_per_route": 3,
            "run_ai_triage": False,
        },
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["mode"] == "custom"
    assert r_ok.json()["verdict"]["decision"] == "APPROVE"
    assert r_ok.json()["verdict"]["match_rate"] == 1.0

    # Removed field on custom v2 -> BLOCK
    r_blk = client.post(
        "/demo/run",
        json={
            "version": "custom-bad",
            "prod_url": "https://v1.example.com",
            "shadow_url": "https://bad-v2.example.com",
            "custom_paths": ["/orders/1"],
            "samples_per_route": 3,
            "run_ai_triage": False,
        },
    )
    assert r_blk.status_code == 200
    assert r_blk.json()["mode"] == "custom"
    assert r_blk.json()["verdict"]["decision"] == "BLOCK"
