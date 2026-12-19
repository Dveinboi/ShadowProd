import asyncio
import os
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

import httpx
import redis.asyncio as aioredis
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from redis.exceptions import ResponseError

from app.config import get_settings
from app.policy import PolicyEngine
from app.replayer import CaptureRecord, ShadowReplayer
from app.resilience import CircuitBreaker, TokenBucket


def _normalize_base_url(url: str) -> str:
    cleaned = url.strip().rstrip("/")
    if not cleaned.startswith(("http://", "https://")):
        return f"http://{cleaned}"
    return cleaned


class ReplayerStats:
    def __init__(self) -> None:
        self.replayed: int = 0
        self.skipped: int = 0
        self.errors: int = 0
        self.worker_running: bool = False
        self.last_error: str | None = None


stats = ReplayerStats()


async def run_worker() -> None:
    settings = get_settings()
    stats.worker_running = True
    shadow_base = _normalize_base_url(settings.shadow_url)
    redis_client = aioredis.from_url(settings.redis_url, decode_responses=True)  # type: ignore[no-untyped-call]
    try:
        try:
            await redis_client.xgroup_create(
                settings.capture_stream, settings.consumer_group, id="0", mkstream=True
            )
        except ResponseError as exc:
            if "BUSYGROUP" not in str(exc):
                raise

        policy_engine = PolicyEngine.from_yaml(settings.policies_path)
        rate_limiter = TokenBucket(rate_per_sec=settings.rate_limit_rps)
        cb = CircuitBreaker(
            failure_threshold=settings.circuit_breaker_threshold,
            reset_seconds=settings.circuit_breaker_reset_seconds,
        )

        async with httpx.AsyncClient(
            base_url=shadow_base,
            timeout=settings.request_timeout_seconds,
            limits=httpx.Limits(max_connections=100, max_keepalive_connections=50),
        ) as http_client:
            replayer = ShadowReplayer(
                http_client=http_client,
                policy_engine=policy_engine,
                rate_limiter=rate_limiter,
                circuit_breaker=cb,
                max_concurrency=settings.max_concurrency,
                max_retries=settings.max_retries,
            )

            while True:
                entries = await redis_client.xreadgroup(
                    groupname=settings.consumer_group,
                    consumername=settings.consumer_name,
                    streams={settings.capture_stream: ">"},
                    count=20,
                    block=2000,
                )
                if not entries:
                    continue

                for _, messages in entries:
                    for msg_id, fields in messages:
                        payload = fields.get("payload")
                        if payload:
                            record = CaptureRecord.model_validate_json(payload)
                            result = await replayer.replay_one(record)
                            if result is None:
                                stats.skipped += 1
                            else:
                                if result.error:
                                    stats.errors += 1
                                else:
                                    stats.replayed += 1
                                await redis_client.xadd(
                                    settings.diff_stream,
                                    {"payload": result.model_dump_json()},
                                    maxlen=100_000,
                                    approximate=True,
                                )
                        await redis_client.xack(
                            settings.capture_stream, settings.consumer_group, msg_id
                        )
    except asyncio.CancelledError:
        stats.worker_running = False
        raise
    except Exception as exc:
        stats.worker_running = False
        stats.last_error = str(exc)
    finally:
        await redis_client.aclose()


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    task = asyncio.create_task(run_worker())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(title="ShadowProd Replayer", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "worker_running": stats.worker_running,
        "last_error": stats.last_error,
    }


@app.get("/stats")
def get_stats() -> dict[str, Any]:
    return {
        "replayed": stats.replayed,
        "skipped": stats.skipped,
        "errors": stats.errors,
        "worker_running": stats.worker_running,
        "last_error": stats.last_error,
    }


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    uvicorn.run(app, host="0.0.0.0", port=port)
