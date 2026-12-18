from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    prod_url: str = "http://localhost:8001"
    redis_url: str = "redis://localhost:6379/0"
    stream_name: str = "shadow:capture"
    stream_maxlen: int = 100_000
    release_candidate_id: str = "v2-local"

    sample_rate: float = 1.0
    mirror_queue_maxsize: int = 1000
    max_body_bytes: int = 1_048_576  # 1 MiB cap
    max_inline_body_bytes: int = 65_536  # 64 KiB inline threshold
    proxy_timeout_seconds: float = 10.0


@lru_cache
def get_settings() -> Settings:
    return Settings()
