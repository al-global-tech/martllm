---
layout: integration
name: MartLLM
description: Call MartLLM's OpenAI-compatible chat models from Haystack pipelines and agents with one key.
authors:
    - name: MartLLM
      socials:
        github: al-global-tech
pypi: https://pypi.org/project/martllm-haystack
repo: https://github.com/al-global-tech/martllm/tree/main/integrations/martllm-haystack
report_issue: https://github.com/al-global-tech/martllm/issues
type: Model Provider
version: Haystack 2.0
toc: true
---

### Table of Contents

- [Overview](#overview)
- [Installation](#installation)
- [Usage](#usage)
- [License](#license)

## Overview

[MartLLM](https://martllm.com) is a marketplace where third-party providers serve chat models behind one OpenAI-compatible API (`https://api.martllm.com/v1`). It is not the first-party API of any model maker. Model ids are provider-prefixed, for example `deepseek/deepseek-v4.1-flash` or `anthropic/claude-haiku-4.5`. The full list, with context windows and which models take tools or pictures, is at `GET https://api.martllm.com/v1/models`.

`MartLLMChatGenerator` extends Haystack's `OpenAIChatGenerator`. It sets the MartLLM endpoint and reads the key from `MARTLLM_API_KEY`, so streaming callbacks, tools and `generation_kwargs` work the same way, and the component can be saved and loaded inside a `Pipeline`. Tool schemas are sent non-strict by default, because a model can be served by several providers and not all of them accept strict schemas.

## Installation

```bash
pip install martllm-haystack
```

## Usage

Make a key at [martllm.com/dashboard/keys](https://martllm.com/dashboard/keys) and set it as `MARTLLM_API_KEY`. Calls are prepaid, so add credit to the account first.

```python
from haystack.dataclasses import ChatMessage
from haystack_integrations.components.generators.martllm import MartLLMChatGenerator

llm = MartLLMChatGenerator(model="deepseek/deepseek-v4.1-flash")
print(llm.run([ChatMessage.from_user("What is Haystack?")])["replies"][0].text)
```

In a pipeline with streaming:

```python
from haystack import Pipeline
from haystack.components.builders import ChatPromptBuilder
from haystack.components.generators.utils import print_streaming_chunk
from haystack.dataclasses import ChatMessage
from haystack_integrations.components.generators.martllm import MartLLMChatGenerator

pipe = Pipeline()
pipe.add_component("prompt", ChatPromptBuilder())
pipe.add_component("llm", MartLLMChatGenerator(model="anthropic/claude-haiku-4.5", streaming_callback=print_streaming_chunk))
pipe.connect("prompt.prompt", "llm.messages")

pipe.run({"prompt": {"template": [ChatMessage.from_user("Explain {{topic}} in two sentences.")], "template_variables": {"topic": "RAG"}}})
```

## License

`martllm-haystack` is distributed under the terms of the [MIT](https://spdx.org/licenses/MIT.html) license.
