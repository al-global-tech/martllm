# uberllm

**UberLLM is now MartLLM.** This package is the old name of [`martllm`](https://www.npmjs.com/package/martllm).
It installs `martllm` and passes everything to it, so existing setups keep working:

- `npx uberllm init` and `npx uberllm sell` run the same commands as `npx martllm init` / `npx martllm sell`.
- `import { UberLLM } from 'uberllm'` (and `MartLLM`) gives the same client as `martllm`.
- Keys saved by earlier versions in `~/.uberllm/key` are still used.

New installs:

```bash
npm i martllm
npx martllm init
```

```js
import { MartLLM } from 'martllm';
const client = new MartLLM();          // reads MARTLLM_API_KEY, then UBERLLM_API_KEY
console.log(await client.chat('deepseek/deepseek-v4-flash', 'Hi!'));
```

The API is `https://api.martllm.com/v1` (the old `https://api.uberllm.dev/v1` serves the same API).

- Docs: https://martllm.com/docs/init
- License: MIT
