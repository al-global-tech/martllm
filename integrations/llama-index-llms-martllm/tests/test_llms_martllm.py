import os

import pytest
from llama_index.core.base.llms.base import BaseLLM
from llama_index.llms.martllm import MartLLM


def test_llm_class():
    assert BaseLLM.__name__ in [b.__name__ for b in MartLLM.__mro__]


def test_initialization(monkeypatch):
    monkeypatch.delenv("MARTLLM_API_BASE", raising=False)
    llm = MartLLM(model="anthropic/claude-haiku-4.5", api_key="test_key")
    assert llm.model == "anthropic/claude-haiku-4.5"
    assert llm.api_key == "test_key"
    assert llm.api_base == "https://api.martllm.com/v1"
    assert llm.metadata.is_chat_model


def test_key_from_env(monkeypatch):
    monkeypatch.setenv("MARTLLM_API_KEY", "env_key")
    assert MartLLM().api_key == "env_key"
    assert MartLLM().model == "openai/gpt-4.1-mini"


def test_missing_key_raises(monkeypatch):
    monkeypatch.delenv("MARTLLM_API_KEY", raising=False)
    with pytest.raises(ValueError):
        MartLLM()


@pytest.mark.skipif(not os.environ.get("MARTLLM_API_KEY"), reason="MARTLLM_API_KEY not set")
def test_live_complete():
    assert str(MartLLM(max_tokens=16).complete("Reply with the word: ok")).strip()
