#!/usr/bin/env node
// `uberllm <command>`: the old name of `martllm <command>`. Help and messages keep saying
// "uberllm" (name.mjs in the martllm package reads this), then the martllm CLI runs.
globalThis.__martllmCli ??= 'uberllm';
await import('martllm/cli');
