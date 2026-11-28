# uberllm

**UberLLM is now MartLLM.** This package is the old name of [`martllm`](https://pypi.org/project/martllm/):
it installs `martllm` and `import uberllm` gives the same client (`UberLLM` and `MartLLM`), so old code keeps working.

New installs:

```bash
pip install martllm
```

```python
from martllm import MartLLM

client = MartLLM()  # reads MARTLLM_API_KEY (or the old UBERLLM_API_KEY)
print(client.chat("deepseek/deepseek-v4-flash", "Hi!"))
```

Docs: https://martllm.com/docs/quickstart
