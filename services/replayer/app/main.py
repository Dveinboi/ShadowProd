import asyncio

import httpx
import redis.asyncio as aioredis
from redis.exceptions import ResponseError

from app.config import get_settings
from app.policy import PolicyEngine
from app.replayer import CaptureRecord, ShadowReplayer
from app.resilience import CircuitBreaker, TokenBucket


async def run_worker() -> None:
    settings = get_settings()
    redis_client = aioredis.from_url(settings.redis_url, decode_responses=True)  # type: ignore[no-untyped-call]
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
        base_url=settings.shadow_url,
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
                        if result is not None:
                            await redis_client.xadd(
                                settings.diff_stream,
                                {"payload": result.model_dump_json()},
                                maxlen=100_000,
                                approximate=True,
                            )
                    await redis_client.xack(
                        settings.capture_stream, settings.consumer_group, msg_id
                    )


if __name__ == "__main__":
    asyncio.run(run_worker())
