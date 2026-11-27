"""Gemini client wrapper (google-genai SDK)."""
from __future__ import annotations

import json
import logging
import time
from contextvars import ContextVar
from functools import lru_cache

import httpx
from pydantic import BaseModel, ValidationError

from ..config import get_settings

log = logging.getLogger(__name__)
_RETRIES = 3
_TIMEOUT_MS = 45_000
# The model that produced the most recent answer in *this* request. A ContextVar
# rather than a global, because requests are served concurrently in a thread pool.
_last_model: ContextVar[str | None] = ContextVar("last_model", default=None)


def model_chain() -> list[str]:
    """Primary model followed by the configured fallbacks, without duplicates."""
    s = get_settings()
    chain = [s.gemini_model] + [m.strip() for m in s.gemini_fallback_models.split(",") if m.strip()]
    return list(dict.fromkeys(chain))


def last_model() -> str | None:
    return _last_model.get()


class LLMError(RuntimeError):
    status_code = 502


class LLMNotConfigured(LLMError):
    status_code = 503

    def __init__(self):
        super().__init__("AI features are disabled: set GEMINI_API_KEY in .env "
                         "(free key: https://aistudio.google.com/apikey)")


class LLMRateLimited(LLMError):
    status_code = 429


@lru_cache
def _client():
    from google import genai

    key = get_settings().gemini_api_key
    if not key:
        raise LLMNotConfigured()
    from google.genai import types

    # Without a timeout a stuck request would hang the API (and the UI) indefinitely.
    return genai.Client(api_key=key, http_options=types.HttpOptions(timeout=_TIMEOUT_MS))


def _call(system: str, prompt: str, *, schema: type[BaseModel] | None = None,
          temperature: float = 0.0) -> str:
    from google.genai import errors, types

    config = types.GenerateContentConfig(system_instruction=system, temperature=temperature)
    if schema is not None:
        config.response_mime_type = "application/json"
        config.response_schema = schema
    models = model_chain()
    resp = None
    failure: LLMError | None = None
    for model in models:
        # Retry temporary server errors (503 "high demand", 500) with backoff, then try
        # the next model. Free-tier quotas (429) and timeouts also move to the next model.
        for attempt in range(_RETRIES + 1):
            try:
                resp = _client().models.generate_content(model=model, contents=prompt, config=config)
                break
            except httpx.TimeoutException:
                log.warning("Gemini timed out on %s", model)
                failure = LLMError("Gemini did not respond in time. Please try again.")
                break
            except errors.APIError as e:
                if e.code in (500, 502, 503, 504):
                    if attempt < _RETRIES:
                        log.warning("Gemini %s on %s, retrying (%d/%d)", e.code, model, attempt + 1, _RETRIES)
                        time.sleep(2 * 2 ** attempt)
                        continue
                    failure = LLMError("Gemini is temporarily overloaded. Please try again in a moment.")
                    break
                if e.code == 429:
                    log.warning("Gemini quota reached for %s", model)
                    failure = LLMRateLimited("The Gemini free-tier limit has been reached for every configured "
                                             "model. Wait a minute (or until tomorrow for daily limits) and retry.")
                    break
                raise LLMError(f"Gemini API error {e.code}: {e.message}") from e
        if resp is not None:
            _last_model.set(model)
            break
    if resp is None:
        raise failure or LLMError("No Gemini model is configured")
    text = resp.text
    if not text:
        raise LLMError("Gemini returned an empty response (possibly blocked by safety filters)")
    return text


def generate_text(system: str, prompt: str, temperature: float = 0.2) -> str:
    return _call(system, prompt, temperature=temperature).strip()


def generate_json[T: BaseModel](system: str, prompt: str, schema: type[T]) -> T:
    text = _call(system, prompt, schema=schema)
    try:
        return schema.model_validate_json(text)
    except ValidationError:
        # tolerate a fenced block if the model ignores the mime type
        cleaned = text.strip().removeprefix("```json").removesuffix("```").strip()
        try:
            return schema.model_validate(json.loads(cleaned))
        except (ValueError, ValidationError) as e:
            raise LLMError(f"Gemini returned malformed JSON: {e}") from e


if __name__ == "__main__":  # python -m app.ai.llm --list
    import sys

    if "--list" in sys.argv:
        for m in _client().models.list():
            if "generateContent" in (getattr(m, "supported_actions", None) or []):
                print(m.name.removeprefix("models/"))
