"""MartLLM (formerly UberLLM): one key, every AI model. Tiny OpenAI-compatible client.

For full features use the openai SDK with base_url="https://api.martllm.com/v1".
This wrapper is a small convenience with no third-party dependencies.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.request

__version__ = "0.2.0"

MARTLLM_BASE_URL = "https://api.martllm.com/v1"
BASE_URL = MARTLLM_BASE_URL  # old name, same value
_UA = f"martllm-python/{__version__}"


class MartLLMError(Exception):
    """The API answered with an error. ``status`` is the HTTP status, ``body`` its text."""

    def __init__(self, status: int, body: str):
        super().__init__(f"MartLLM {status}: {body}")
        self.status = status
        self.body = body


class MartLLM:
    def __init__(self, api_key: str | None = None, base_url: str = MARTLLM_BASE_URL, timeout: float = 120):
        self.api_key = api_key or os.environ.get("MARTLLM_API_KEY") or os.environ.get("UBERLLM_API_KEY", "")
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        if not self.api_key:
            raise ValueError("MartLLM: set MARTLLM_API_KEY (or UBERLLM_API_KEY) or pass api_key")

    def _request(self, path: str, body: dict | None = None) -> dict:
        headers = {"authorization": f"Bearer {self.api_key}", "user-agent": _UA}
        data = None
        if body is not None:
            headers["content-type"] = "application/json"
            data = json.dumps(body).encode()
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            raise MartLLMError(e.code, e.read().decode("utf-8", "replace")) from None

    def completions(self, model: str, messages: list, **kwargs) -> dict:
        """Full OpenAI-shaped chat completion."""
        return self._request("/chat/completions", {"model": model, "messages": messages, **kwargs})

    def chat(self, model: str, prompt: str, **kwargs) -> str:
        """One prompt in, the assistant's text out."""
        res = self.completions(model, [{"role": "user", "content": prompt}], **kwargs)
        return ((res.get("choices") or [{}])[0].get("message") or {}).get("content") or ""

    def models(self) -> dict:
        """List the models."""
        return self._request("/models")


UberLLM = MartLLM  # old name, kept so existing code works
UBERLLM_BASE_URL = MARTLLM_BASE_URL

__all__ = ["MartLLM", "MartLLMError", "UberLLM", "MARTLLM_BASE_URL", "UBERLLM_BASE_URL", "BASE_URL", "__version__"]
