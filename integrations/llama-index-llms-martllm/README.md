# LlamaIndex LLMs integration: MartLLM

[MartLLM](https://martllm.com/docs/quickstart) is a marketplace where third-party providers serve
models behind one OpenAI-compatible API (`https://api.martllm.com/v1`). It is not the first-party
API of any model maker. Model ids are provider-prefixed, for example `openai/gpt-4.1-mini`; the
full list is at `GET https://api.martllm.com/v1/models`.

## Install

```bash
pip install llama-index-llms-martllm
```

## Use

Set `MARTLLM_API_KEY`, or pass `api_key`.

```python
from llama_index.core.llms import ChatMessage
from llama_index.llms.martllm import MartLLM

llm = MartLLM(model="openai/gpt-4.1-mini")

print(llm.complete("Hello World!"))

for chunk in llm.stream_chat([ChatMessage(role="user", content="Tell me a short joke")]):
    print(chunk.delta, end="")
```

`MartLLM` subclasses `OpenAILike`, so every `OpenAILike` option works (`context_window`,
`is_function_calling_model`, `additional_kwargs`, ...).

## Test

```bash
pip install -e . pytest && pytest
```

The live test runs only when `MARTLLM_API_KEY` is set.
