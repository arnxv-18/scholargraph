"""Local sentence embeddings (no API key needed)."""
from __future__ import annotations

from functools import lru_cache

from ..config import get_settings


@lru_cache
def _model():
    from sentence_transformers import SentenceTransformer

    return SentenceTransformer(get_settings().embedding_model)


def embed(text: str) -> list[float]:
    return _model().encode(text, normalize_embeddings=True).tolist()
