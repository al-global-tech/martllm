#!/usr/bin/env node
// `martllm <command>` (or `uberllm <command>`): the bin of the npm packages (package.json "bin").
// One line per command: the name, and the module that exports
// `run(argv)` (async) and `summary` (one line for the help text).
import { CLI } from './name.mjs';

const COMMANDS = {
  init: () => import('./init.mjs'),
  sell: () => import('./sell.mjs'),
  mcp: () => import('./mcp.mjs'),
};

async function main(argv) {
  const [name, ...rest] = argv;
  const load = COMMANDS[name];
  if (!load) {
    const lines = await Promise.all(
      Object.entries(COMMANDS).map(async ([n, l]) => `  ${CLI} ${n.padEnd(8)} ${(await l()).summary ?? ''}`),
    );
    console.log(`MartLLM command line\n\n${lines.join('\n')}\n\nHelp for a command: ${CLI} <command> --help`);
    process.exitCode = name && name !== 'help' && name !== '--help' && name !== '-h' ? 1 : 0;
    return;
  }
  await (await load()).run(rest);
}

// `martllm sell --providers | head`: the reader closing early is not an error.
process.stdout.on('error', (e) => process.exit(e?.code === 'EPIPE' ? 0 : 1));

main(process.argv.slice(2)).catch((err) => {
  console.error(err?.message || String(err));
  process.exitCode = 1;
});
