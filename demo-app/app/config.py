from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_version: str = "v1"
    database_url: str = "postgresql+psycopg://shadow:shadow@localhost:5432/demo_prod"
    seeded_bugs: str = ""

    @property
    def active_bugs(self) -> set[str]:
        if self.app_version != "v2" or not self.seeded_bugs:
            return set()
        return {b.strip() for b in self.seeded_bugs.split(",") if b.strip() and b.strip() != "none"}


@lru_cache
def get_settings() -> Settings:
    return Settings()
