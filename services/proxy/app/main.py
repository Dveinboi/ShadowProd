import asyncio
import random
import time
import uuid
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.queue import CaptureRecord, QueuePublisher, RedisStreamPublisher
from app.redaction import (
    filter_hop_by_hop_headers,
    redact_body,
    redact_headers,
    should_sample,
)


def _normalize_base_url(url: str) -> str:
    cleaned = url.strip().rstrip("/")
    if not cleaned.startswith(("http://", "https://")):
        return f"http://{cleaned}"
    return cleaned


class ProxyState:
    def __init__(self) -> None:
        self.http_client: httpx.AsyncClient | None = None
        self.publisher: QueuePublisher | None = None
        self.buffer: asyncio.Queue[CaptureRecord] = asyncio.Queue(maxsize=1000)
        self.worker_task: asyncio.Task[None] | None = None
        self.total_requests: int = 0
        self.mirrored_requests: int = 0
        self.dropped_requests: int = 0
        self.publish_errors: int = 0


state = ProxyState()


async def _mirror_worker() -> None:
    while True:
        record = await state.buffer.get()
        try:
            if state.publisher is not None:
                await state.publisher.publish(record)
        except Exception:
            state.publish_errors += 1
        finally:
            state.buffer.task_done()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    settings = get_settings()
    state.buffer = asyncio.Queue(maxsize=settings.mirror_queue_maxsize)
    if state.http_client is None:
        state.http_client = httpx.AsyncClient(
            base_url=_normalize_base_url(settings.prod_url),
            timeout=settings.proxy_timeout_seconds,
            limits=httpx.Limits(max_connections=200, max_keepalive_connections=50),
        )
    if state.publisher is None:
        state.publisher = RedisStreamPublisher(
            redis_url=settings.redis_url,
            stream_name=settings.stream_name,
            maxlen=settings.stream_maxlen,
        )
    state.worker_task = asyncio.create_task(_mirror_worker())
    try:
        yield
    finally:
        if state.worker_task is not None:
            state.worker_task.cancel()
            try:
                await state.worker_task
            except asyncio.CancelledError:
                pass
        if state.http_client is not None:
            await state.http_client.aclose()
        if state.publisher is not None:
            await state.publisher.close()


app = FastAPI(title="ShadowProd Mirror Proxy", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/proxy-health")
def proxy_health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/proxy-stats")
def proxy_stats() -> dict[str, Any]:
    return {
        "total_requests": state.total_requests,
        "mirrored_requests": state.mirrored_requests,
        "dropped_requests": state.dropped_requests,
        "publish_errors": state.publish_errors,
        "buffer_size": state.buffer.qsize(),
    }


@app.api_route(
    "/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
)
async def mirror_proxy(request: Request, path: str) -> Response:
    settings = get_settings()
    state.total_requests += 1

    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    traceparent = request.headers.get("traceparent")

    raw_body = await request.body()
    forward_headers = filter_hop_by_hop_headers(dict(request.headers))
    forward_headers["x-request-id"] = request_id
    if traceparent:
        forward_headers["traceparent"] = traceparent

    target_path = f"/{path}" if path else "/"
    start = time.perf_counter()
    assert state.http_client is not None
    try:
        prod_resp = await state.http_client.request(
            method=request.method,
            url=target_path,
            params=request.query_params,
            headers=forward_headers,
            content=raw_body,
        )
    except httpx.HTTPError as exc:
        return JSONResponse(
            status_code=502,
            content={"detail": f"Upstream prod unreachable: {exc}"},
        )
    prod_latency_ms = (time.perf_counter() - start) * 1000.0

    # Non-blocking async tee with sampling, PII redaction, and bounded backpressure
    if should_sample(settings.sample_rate, random.random(), dict(request.headers)):
        req_ct = request.headers.get("content-type")
        resp_ct = prod_resp.headers.get("content-type")
        capped_req_body = raw_body[: settings.max_body_bytes]
        capped_resp_body = prod_resp.content[: settings.max_body_bytes]
        rc_id = request.headers.get("x-release-candidate-id") or settings.release_candidate_id

        record = CaptureRecord(
            request_id=request_id,
            traceparent=traceparent,
            ts=time.time(),
            method=request.method,
            path=target_path,
            query=str(request.query_params),
            headers=redact_headers(dict(request.headers)),
            body=redact_body(capped_req_body, req_ct),
            prod_status=prod_resp.status_code,
            prod_headers=redact_headers(dict(prod_resp.headers)),
            prod_body=redact_body(capped_resp_body, resp_ct),
            prod_latency_ms=round(prod_latency_ms, 3),
            release_candidate_id=rc_id,
        )
        try:
            state.buffer.put_nowait(record)
            state.mirrored_requests += 1
        except asyncio.QueueFull:
            state.dropped_requests += 1

    resp_headers = filter_hop_by_hop_headers(dict(prod_resp.headers))
    resp_headers["x-request-id"] = request_id
    return Response(
        content=prod_resp.content,
        status_code=prod_resp.status_code,
        headers=resp_headers,
    )
