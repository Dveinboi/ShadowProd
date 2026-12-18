import asyncio
import sys
from pathlib import Path

import httpx
import pytest

PROXY_DIR = str(Path(__file__).resolve().parents[1])
if PROXY_DIR not in sys.path:
    sys.path.insert(0, PROXY_DIR)

from app.main import app, state  # noqa: E402
from app.queue import InMemoryQueuePublisher  # noqa: E402
from app.redaction import redact_body, redact_headers, should_sample  # noqa: E402


def test_redaction_headers_and_body():
    headers = {
        "Authorization": "Bearer secret-token",
        "Cookie": "session=abc",
        "Content-Type": "application/json",
    }
    redacted = redact_headers(headers)
    assert redacted["Authorization"] == "[REDACTED]"
    assert redacted["Cookie"] == "[REDACTED]"
    assert redacted["Content-Type"] == "application/json"

    body = b'{"email": "alice@example.com", "card": "4111-1111-1111-1111"}'
    redacted_b = redact_body(body, "application/json")
    assert "alice@example.com" not in redacted_b
    assert "4111-1111-1111-1111" not in redacted_b
    assert "[REDACTED_EMAIL]" in redacted_b
    assert "[REDACTED_CARD]" in redacted_b


def test_sampling_rules():
    assert should_sample(0.0, 0.5, {"x-shadow-sample": "always"}) is True
    assert should_sample(1.0, 0.1, {"x-shadow-sample": "never"}) is False
    assert should_sample(0.5, 0.2, {}) is True
    assert should_sample(0.5, 0.8, {}) is False


@pytest.mark.asyncio
async def test_proxy_forwards_and_mirrors_with_redaction():
    def mock_prod_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"ok": True, "echo_email": "bob@example.com"},
            headers={"content-type": "application/json", "set-cookie": "sid=xyz"},
        )

    publisher = InMemoryQueuePublisher()
    state.http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(mock_prod_handler), base_url="http://prod"
    )
    state.publisher = publisher
    state.total_requests = 0
    state.mirrored_requests = 0
    state.dropped_requests = 0
    state.publish_errors = 0

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://proxy") as client:
            resp = await client.post(
                "/api/orders",
                headers={
                    "Authorization": "Bearer topsecret",
                    "traceparent": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
                },
                json={"customer_email": "alice@example.com"},
            )
        await asyncio.sleep(0.05)

    assert resp.status_code == 200
    assert resp.json()["ok"] is True
    assert "x-request-id" in resp.headers
    assert len(publisher.records) == 1
    rec = publisher.records[0]
    assert rec.headers["authorization"] == "[REDACTED]"
    assert rec.prod_headers["set-cookie"] == "[REDACTED]"
    assert "alice@example.com" not in rec.body
    assert "bob@example.com" not in rec.prod_body
    assert rec.traceparent == "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"


@pytest.mark.asyncio
async def test_proxy_backpressure_drops_without_blocking_prod():
    def mock_prod_handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"status": "ok"})

    class FailingPublisher:
        async def publish(self, record):
            raise RuntimeError("Redis down")

        async def close(self):
            return None

    state.http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(mock_prod_handler), base_url="http://prod"
    )
    state.publisher = FailingPublisher()
    state.total_requests = 0
    state.mirrored_requests = 0
    state.dropped_requests = 0
    state.publish_errors = 0

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://proxy") as client:
            resp = await client.get("/api/products")
        await asyncio.sleep(0.05)

    assert resp.status_code == 200
    assert state.publish_errors == 1
