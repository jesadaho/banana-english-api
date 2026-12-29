"""English → Thai for finished caption lines (Gemini, REST).

Off when GEMINI_API_KEY is missing. Best effort: returns None on any error so
captions keep flowing without translations.
"""

from __future__ import annotations

import logging
import os

import aiohttp

logger = logging.getLogger("banana-captions.translate")

# Tried in order; a model Google retires (404) is skipped for the rest of the
# job. 3.1 first: known price ($0.25 in / $1.50 out per 1M). No thinking-by-
# default models (2.5-flash) here: their thinking tokens bill as output. Override with a comma-separated CAPTIONS_TRANSLATE_MODEL.
MODELS = [
    m.strip()
    for m in os.getenv(
        "CAPTIONS_TRANSLATE_MODEL",
        "gemini-3.1-flash-lite,gemini-3.5-flash-lite",
    ).split(",")
    if m.strip()
]
TIMEOUT_S = 5

_PROMPT = (
    "You translate live English speech captions for Thai learners of English. "
    "Translate the LAST LINE into natural, simple spoken Thai. "
    "Keep names and English proper nouns as is. "
    "Output only the Thai translation, nothing else.\n\n"
)


class Translator:
    def __init__(self) -> None:
        self._key = os.getenv("GEMINI_API_KEY", "").strip()
        self._session: aiohttp.ClientSession | None = None
        self._models = list(MODELS)

    @property
    def model(self) -> str:
        return self._models[0] if self._models else "none"

    @property
    def enabled(self) -> bool:
        return bool(self._key)

    async def to_thai(self, line: str, context: list[str]) -> str | None:
        while self._key and self._models and line.strip():
            result = await self._call(self._models[0], line, context)
            if result == "retired":
                gone = self._models.pop(0)
                logger.warning("model %s unavailable, trying %s", gone, self.model)
                continue
            return result
        return None

    async def _call(self, model: str, line: str, context: list[str]) -> str | None:
        if self._session is None:
            self._session = aiohttp.ClientSession(
                timeout=aiohttp.ClientTimeout(total=TIMEOUT_S)
            )
        earlier = "\n".join(f"(earlier) {c}" for c in context[-2:])
        prompt = f"{_PROMPT}{earlier}\nLAST LINE: {line}"
        body = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.2, "maxOutputTokens": 256},
        }
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{model}:generateContent"
        )
        try:
            async with self._session.post(
                url, json=body, headers={"x-goog-api-key": self._key}
            ) as res:
                if res.status == 404:
                    logger.warning("translate 404 (%s): %s", model, (await res.text())[:160])
                    return "retired"
                if res.status != 200:
                    logger.warning("translate %s (%s): %s", res.status, model, (await res.text())[:200])
                    return None
                data = await res.json()
            parts = data["candidates"][0]["content"]["parts"]
            text = "".join(p.get("text", "") for p in parts).strip()
            return text[:500] or None
        except Exception as e:  # noqa: BLE001
            logger.warning("translate failed: %s", e)
            return None

    async def aclose(self) -> None:
        if self._session is not None:
            await self._session.close()
            self._session = None
