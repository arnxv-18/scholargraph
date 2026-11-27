"""Central configuration, loaded from environment variables / .env."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = Path(__file__).resolve().parents[1] / "data"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_DIR / ".env", ".env"), env_file_encoding="utf-8", extra="ignore"
    )

    neo4j_uri: str = "bolt://localhost:7687"
    neo4j_user: str = "neo4j"
    neo4j_password: str = "scholargraph"

    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.8-flash"
    # Used in order when a model's free-tier quota is exhausted (comma-separated).
    gemini_fallback_models: str = "gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite"

    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    embedding_dim: int = 384

    openalex_api_key: str | None = None

    # Safety limits for AI-generated Cypher
    max_query_rows: int = 200
    query_timeout_s: float = 15.0

    cors_origins: str = "http://localhost:5173,http://localhost:3000"

    @property
    def ai_enabled(self) -> bool:
        return bool(self.gemini_api_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
