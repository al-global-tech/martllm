# martllm

The command line and a tiny JavaScript client for [MartLLM](https://martllm.com) (formerly UberLLM):
one OpenAI- and Anthropic-compatible API key for text, image, video, music and speech models,
usually below list price. Needs Node.js 18 or later. No dependencies.

## Set up your coding tools

```bash
npx martllm init
```

`martllm init` finds the coding tools on your machine (Claude Code, Codex CLI, OpenCode, Kilo Code,
Goose, Aider, Continue) and sets each one up to use MartLLM. Your browser opens so you can sign in
and press **Connect**. Every file is backed up first, `--dry-run` shows the changes without making
them, and `--undo` puts everything back.

```bash
npx martllm init --dry-run
npx martllm init --undo
npx martllm sell --help
```

The key is saved to `~/.uberllm/key`, a file only you can read (the same place earlier versions
used, so an existing setup keeps working). The `uberllm` command is installed too, so older docs
that say `uberllm init` still work.

Docs: https://martllm.com/docs/init

## Use it from code

```js
import { MartLLM } from 'martllm';
const client = new MartLLM();          // reads MARTLLM_API_KEY (or UBERLLM_API_KEY)
console.log(await client.chat('deepseek/deepseek-v4-flash', 'Hi!'));
```

The OpenAI and Anthropic SDKs work too: set the base URL to `https://api.martllm.com/v1`
(the old `https://api.uberllm.dev/v1` serves the same API).

## MCP server over stdio

```bash
npx -y martllm mcp
```

For apps that start an MCP server as a command (Claude Desktop, Windsurf). It passes every message to
MartLLM's hosted MCP server at `https://api.martllm.com/mcp` with your key, so the tools (list models,
quote, make and edit images, start videos and music, wait for jobs, balance) and prices are the same.
The key is read from `MARTLLM_API_KEY`, else from the one `martllm init` saved. Apps that can open a
link do not need it.

Docs: https://martllm.com/docs/mcp

## Links

- Models: https://martllm.com/models
- Prices: https://martllm.com/llm-api-pricing
- Docs: https://martllm.com/docs/quickstart
- License: MIT
