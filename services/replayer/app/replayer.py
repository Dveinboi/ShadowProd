import asyncio
import random
import time

import httpx
from pydantic import BaseModel

from app.policy import PolicyEngine, ReplayPolicy
from app.resilience import CircuitBreaker, TokenBucket


class CaptureRecord(BaseModel):
    schema_version: str = "1.0"
    request_id: str
    traceparent: str | None = None
    ts: float
    method: str
    path: str
    query: str
    headers: dict[str, str]
    body: str = ""
    prod_status: int
    prod_headers: dict[str, str]
    prod_body: str = ""
    prod_latency_ms: float
    release_candidate_id: str


class ReplayResult(BaseModel):
    schema_version: str = "1.0"
    request_id: str
    traceparent: str | None = None
    release_candidate_id: str
    method: str
    path: str
    policy: ReplayPolicy
    prod_status: int
    prod_headers: dict[str, str]
    prod_body: str
    prod_latency_ms: float
    shadow_status: int | None = None
    shadow_headers: dict[str, str] = {}
    shadow_body: str = ""
    shadow_latency_ms: float | None = None
    error: str | None = None


class ShadowReplayer:
    def __init__(
        self,
        http_client: httpx.AsyncClient,
        policy_engine: PolicyEngine,
        rate_limiter: TokenBucket,
        circuit_breaker: CircuitBreaker,
        max_concurrency: int = 20,
        max_retries: int = 2,
    ) -> None:
        self._client = http_client
        self._policy = policy_engine
        self._rate_limiter = rate_limiter
        self._cb = circuit_breaker
        self._sem = asyncio.Semaphore(max_concurrency)
        self._max_retries = max_retries

    async def replay_one(self, record: CaptureRecord) -> ReplayResult | None:
        policy = self._policy.evaluate(record.method, record.path)
        if policy == ReplayPolicy.SKIP:
            return None

        if self._cb.is_open:
            return ReplayResult(
                request_id=record.request_id,
                traceparent=record.traceparent,
                release_candidate_id=record.release_candidate_id,
                method=record.method,
                path=record.path,
                policy=policy,
                prod_status=record.prod_status,
                prod_headers=record.prod_headers,
                prod_body=record.prod_body,
                prod_latency_ms=record.prod_latency_ms,
                error="circuit_breaker_open",
            )

        headers = {
            k: v for k, v in record.headers.items() if k.lower() not in ("host", "content-length")
        }
        headers["X-Shadow-Request"] = "true"
        headers["X-Request-Id"] = record.request_id
        if policy == ReplayPolicy.REPLAY_ISOLATED:
            headers["X-Shadow-Isolated"] = "true"
        if record.traceparent:
            headers["traceparent"] = record.traceparent

        url = f"{record.path}?{record.query}" if record.query else record.path

        async with self._sem:
            await self._rate_limiter.acquire()
            last_err: str | None = None
            for attempt in range(self._max_retries + 1):
                start = time.perf_counter()
                try:
                    resp = await self._client.request(
                        method=record.method,
                        url=url,
                        headers=headers,
                        content=record.body.encode("utf-8") if record.body else None,
                    )
                    latency_ms = round((time.perf_counter() - start) * 1000.0, 3)
                    if resp.status_code in (502, 503, 504) and attempt < self._max_retries:
                        await asyncio.sleep((0.05 * (2**attempt)) + random.uniform(0, 0.02))
                        continue
                    self._cb.record_success()
                    return ReplayResult(
                        request_id=record.request_id,
                        traceparent=record.traceparent,
                        release_candidate_id=record.release_candidate_id,
                        method=record.method,
                        path=record.path,
                        policy=policy,
                        prod_status=record.prod_status,
                        prod_headers=record.prod_headers,
                        prod_body=record.prod_body,
                        prod_latency_ms=record.prod_latency_ms,
                        shadow_status=resp.status_code,
                        shadow_headers=dict(resp.headers),
                        shadow_body=resp.text,
                        shadow_latency_ms=latency_ms,
                    )
                except httpx.HTTPError as exc:
                    last_err = str(exc)
                    if attempt < self._max_retries:
                        await asyncio.sleep((0.05 * (2**attempt)) + random.uniform(0, 0.02))

            self._cb.record_failure()
            return ReplayResult(
                request_id=record.request_id,
                traceparent=record.traceparent,
                release_candidate_id=record.release_candidate_id,
                method=record.method,
                path=record.path,
                policy=policy,
                prod_status=record.prod_status,
                prod_headers=record.prod_headers,
                prod_body=record.prod_body,
                prod_latency_ms=record.prod_latency_ms,
                error=last_err or "replay_failed",
            )
