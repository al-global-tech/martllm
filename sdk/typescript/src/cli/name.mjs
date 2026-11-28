// The name this command was started as, for help and messages: "martllm" (the npm
// package "martllm", and the default) or "uberllm" (installs of the older "uberllm"
// package keep seeing the name they typed). The martllm package's bin sets
// globalThis.__martllmCli before loading this CLI.
import path from 'node:path';

export const CLI =
  globalThis.__martllmCli || (path.basename(process.argv[1] ?? '').replace(/\.(c|m)?js$/, '') === 'uberllm' ? 'uberllm' : 'martllm');
