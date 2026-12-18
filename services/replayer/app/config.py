from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    shadow_url: str = "http://localhost:8002"
    redis_url: str = "redis://localhost:6379/0"
    capture_stream: str = "shadow:capture"
    diff_stream: str = "shadow:diff"
    consumer_group: str = "replayer-group"
    consumer_name: str = "replayer-1"
    policies_path: str = "policies.yaml"

    max_concurrency: int = 20
    rate_limit_rps: float = 100.0
    request_timeout_seconds: float = 5.0
    max_retries: int = 2
    circuit_breaker_threshold: int = 5
    circuit_breaker_reset_seconds: float = 15.0


@lru_cache
def get_settings() -> Settings:
    return Settings()
