import os

import pytest
from haystack import Pipeline
from haystack.dataclasses import ChatMessage
from haystack.utils import Secret
from haystack_integrations.components.generators.martllm import MartLLMChatGenerator


def test_init_defaults(monkeypatch):
    monkeypatch.setenv("MARTLLM_API_KEY", "test-key")
    gen = MartLLMChatGenerator()
    assert gen.model == "openai/gpt-4.1-mini"
    assert gen.api_base_url == "https://api.martllm.com/v1"
    assert gen.api_key == Secret.from_env_var("MARTLLM_API_KEY")
    assert gen.tools_strict is False


def test_missing_key_fails(monkeypatch):
    monkeypatch.delenv("MARTLLM_API_KEY", raising=False)
    # haystack-ai 3.x resolves the Secret lazily, on warm_up; 2.x raises in the constructor
    with pytest.raises(ValueError):
        gen = MartLLMChatGenerator()
        if hasattr(gen, "warm_up"):
            gen.warm_up()
        gen.api_key.resolve_value()


def test_round_trips_in_a_pipeline(monkeypatch):
    monkeypatch.setenv("MARTLLM_API_KEY", "test-key")
    gen = MartLLMChatGenerator(model="anthropic/claude-haiku-4.5", generation_kwargs={"max_tokens": 8}, timeout=10)
    data = gen.to_dict()
    assert data["type"].endswith("MartLLMChatGenerator")
    assert "api_base_url" not in data["init_parameters"]
    assert data["init_parameters"]["api_key"] == {"type": "env_var", "env_vars": ["MARTLLM_API_KEY"], "strict": True}

    pipe = Pipeline()
    pipe.add_component("llm", gen)
    restored = Pipeline.loads(pipe.dumps()).get_component("llm")
    assert isinstance(restored, MartLLMChatGenerator)
    assert restored.model == "anthropic/claude-haiku-4.5"
    assert restored.api_base_url == "https://api.martllm.com/v1"
    assert restored.generation_kwargs == {"max_tokens": 8}


@pytest.mark.integration
@pytest.mark.skipif(not os.environ.get("MARTLLM_API_KEY"), reason="MARTLLM_API_KEY not set")
def test_live_run():
    result = MartLLMChatGenerator(generation_kwargs={"max_tokens": 16}).run([ChatMessage.from_user("Reply with: ok")])
    assert result["replies"][0].text
