from typing import Protocol

import redis.asyncio as aioredis
from pydantic import BaseModel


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


class QueuePublisher(Protocol):
    async def publish(self, record: CaptureRecord) -> None: ...
    async def close(self) -> None: ...


class RedisStreamPublisher:
    def __init__(self, redis_url: str, stream_name: str, maxlen: int = 100_000) -> None:
        self._client = aioredis.from_url(redis_url, decode_responses=True)  # type: ignore[no-untyped-call]
        self._stream_name = stream_name
        self._maxlen = maxlen

    async def publish(self, record: CaptureRecord) -> None:
        await self._client.xadd(
            self._stream_name,
            {"payload": record.model_dump_json()},
            maxlen=self._maxlen,
            approximate=True,
        )

    async def close(self) -> None:
        await self._client.aclose()


class InMemoryQueuePublisher:
    def __init__(self) -> None:
        self.records: list[CaptureRecord] = []

    async def publish(self, record: CaptureRecord) -> None:
        self.records.append(record)

    async def close(self) -> None:
        return None
