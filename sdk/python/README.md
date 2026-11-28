# martllm

A tiny Python client for [MartLLM](https://martllm.com) (formerly UberLLM): one OpenAI-compatible
API key for text, image, video, music and speech models. No dependencies, Python 3.8 or later.

```bash
pip install martllm
```

```python
from martllm import MartLLM

client = MartLLM()  # reads MARTLLM_API_KEY (or the old UBERLLM_API_KEY), or pass api_key="ull_..."
print(client.chat("deepseek/deepseek-v4-flash", "Hi!"))

res = client.completions("deepseek/deepseek-v4-flash", [{"role": "user", "content": "Hi!"}], max_tokens=64)
print(res["usage"])
print(len(client.models()["data"]), "models")
```

An error from the API raises `martllm.MartLLMError` with `.status` and `.body`.

You don't need this package to use MartLLM: the OpenAI and Anthropic SDKs work with
`base_url="https://api.martllm.com/v1"`. Get a key at https://martllm.com/dashboard/keys.

- Models: https://martllm.com/models
- Docs: https://martllm.com/docs/quickstart
- License: MIT
