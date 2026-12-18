import sys
from pathlib import Path

import httpx
import pytest

REPLAYER_DIR = str(Path(__file__).resolve().parents[1])
if REPLAYER_DIR not in sys.path:
    sys.path.insert(0, REPLAYER_DIR)

from app.policy import PolicyEngine, ReplayPolicy  # noqa: E402
from app.replayer import CaptureRecord, ShadowReplayer  # noqa: E402
from app.resilience import CircuitBreaker, TokenBucket  # noqa: E402


def _sample_record(method: str = "GET", path: str = "/api/products/1") -> CaptureRecord:
    return CaptureRecord(
        request_id="req-123",
        traceparent="00-abc-def-01",
        ts=1700000000.0,
        method=method,
        path=path,
        query="",
        headers={"content-type": "application/json"},
        body="",
        prod_status=200,
        prod_headers={"content-type": "application/json"},
        prod_body='{"id": 1}',
        prod_latency_ms=4.2,
        release_candidate_id="v2-test",
    )


def test_policy_engine_from_yaml():
    engine = PolicyEngine.from_yaml(Path(REPLAYER_DIR) / "policies.yaml")
    assert engine.evaluate("GET", "/api/products/1") == ReplayPolicy.REPLAY
    assert engine.evaluate("POST", "/api/orders") == ReplayPolicy.REPLAY_ISOLATED
    assert engine.evaluate("POST", "/api/payments") == ReplayPolicy.SKIP
    assert engine.evaluate("DELETE", "/api/unknown") == ReplayPolicy.SKIP


@pytest.mark.asyncio
async def test_replayer_skips_unsafe_routes_and_injects_shadow_headers():
    seen_headers: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal seen_headers
        seen_headers = dict(request.headers)
        return httpx.Response(201, json={"id": 10})

    engine = PolicyEngine.from_yaml(Path(REPLAYER_DIR) / "policies.yaml")
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler), base_url="http://shadow")
    replayer = ShadowReplayer(
        http_client=client,
        policy_engine=engine,
        rate_limiter=TokenBucket(1000.0),
        circuit_breaker=CircuitBreaker(5, 10.0),
    )

    # Skip policy
    skipped = await replayer.replay_one(_sample_record("POST", "/api/payments"))
    assert skipped is None

    # Isolated write policy
    res = await replayer.replay_one(_sample_record("POST", "/api/orders"))
    assert res is not None
    assert res.shadow_status == 201
    assert seen_headers.get("x-shadow-request") == "true"
    assert seen_headers.get("x-shadow-isolated") == "true"
    await client.aclose()


@pytest.mark.asyncio
async def test_replayer_retries_on_503_and_opens_circuit_breaker():
    attempts = 0

    def flaky_handler(_: httpx.Request) -> httpx.Response:
        nonlocal attempts
        attempts += 1
        if attempts < 2:
            return httpx.Response(503, text="unavailable")
        return httpx.Response(200, json={"ok": True})

    engine = PolicyEngine.from_yaml(Path(REPLAYER_DIR) / "policies.yaml")
    client = httpx.AsyncClient(
        transport=httpx.MockTransport(flaky_handler), base_url="http://shadow"
    )
    replayer = ShadowReplayer(
        http_client=client,
        policy_engine=engine,
        rate_limiter=TokenBucket(1000.0),
        circuit_breaker=CircuitBreaker(2, 60.0),
        max_retries=2,
    )
    res = await replayer.replay_one(_sample_record("GET", "/api/products/1"))
    assert res is not None
    assert res.shadow_status == 200
    assert attempts == 2
    await client.aclose()

    # Circuit breaker opens after 2 consecutive transport failures
    def failing_handler(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused")

    fail_client = httpx.AsyncClient(
        transport=httpx.MockTransport(failing_handler), base_url="http://shadow"
    )
    cb = CircuitBreaker(failure_threshold=2, reset_seconds=60.0)
    fail_replayer = ShadowReplayer(
        http_client=fail_client,
        policy_engine=engine,
        rate_limiter=TokenBucket(1000.0),
        circuit_breaker=cb,
        max_retries=0,
    )
    r1 = await fail_replayer.replay_one(_sample_record("GET", "/api/products/1"))
    r2 = await fail_replayer.replay_one(_sample_record("GET", "/api/products/1"))
    r3 = await fail_replayer.replay_one(_sample_record("GET", "/api/products/1"))
    assert r1 is not None and r1.error is not None
    assert r2 is not None and r2.error is not None
    assert r3 is not None and r3.error == "circuit_breaker_open"
    await fail_client.aclose()
