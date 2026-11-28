# MartLLM SDKs

[MartLLM](https://martllm.com) (formerly UberLLM): one OpenAI- and Anthropic-compatible API key
for text, image, video, music and speech models.

You don't need an SDK: any OpenAI or Anthropic SDK works by changing the base URL.

```python
from openai import OpenAI

client = OpenAI(base_url="https://api.martllm.com/v1", api_key="ull_your_key_here")
resp = client.chat.completions.create(
    model="deepseek/deepseek-v4-flash",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(resp.choices[0].message.content)
```

Anthropic SDKs: point them at `https://api.martllm.com` (`/v1/messages`).
Get a key at https://martllm.com/dashboard/keys.

## Packages in this folder

| Folder | Package | What it is |
|---|---|---|
| `typescript/` + `martllm/` | npm `martllm` | `npx martllm init` sets up Claude Code, Codex, OpenCode and other coding tools; also a tiny JS client (`import { MartLLM } from 'martllm'`). Source and tests live in `typescript/`; `martllm/` is what gets published. |
| `uberllm/` | npm `uberllm` | Old name. Installs `martllm` and passes everything to it, so `npx uberllm init` keeps working. |
| `python/` | PyPI `martllm` | Tiny Python client, no dependencies (`from martllm import MartLLM`). |
| `python-uberllm/` | PyPI `uberllm` | Old name. Installs `martllm`; `import uberllm` keeps working. |

Every client reads `MARTLLM_API_KEY`, then the old `UBERLLM_API_KEY`.

Framework integrations: `../integrations/llama-index-llms-martllm` (LlamaIndex) and
`../integrations/martllm-haystack` (Haystack).

## Tests

```bash
cd typescript && npm test
cd python && python -m unittest discover -s tests   # live test runs when MARTLLM_API_KEY is set
```

Docs: https://martllm.com/docs/quickstart · MIT licensed.
