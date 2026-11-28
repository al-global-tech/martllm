# martllm-haystack

A [Haystack](https://haystack.deepset.ai) chat generator for [MartLLM](https://martllm.com/docs/quickstart).

MartLLM is a marketplace where third-party providers serve models behind one OpenAI-compatible API
(`https://api.martllm.com/v1`). It is not the first-party API of any model maker. Model ids are
provider-prefixed, for example `openai/gpt-4.1-mini`; the full list is at
`GET https://api.martllm.com/v1/models`.

## Install

```bash
pip install martllm-haystack
```

## Use

Set `MARTLLM_API_KEY`.

```python
from haystack.dataclasses import ChatMessage
from haystack_integrations.components.generators.martllm import MartLLMChatGenerator

llm = MartLLMChatGenerator(model="openai/gpt-4.1-mini")
print(llm.run([ChatMessage.from_user("What is Haystack?")])["replies"][0].text)
```

`MartLLMChatGenerator` extends `OpenAIChatGenerator`, so streaming callbacks, tools and
`generation_kwargs` work the same way, and it can be saved and loaded inside a `Pipeline`.

## Test

```bash
pip install -e . pytest && pytest
```

The live test runs only when `MARTLLM_API_KEY` is set.
