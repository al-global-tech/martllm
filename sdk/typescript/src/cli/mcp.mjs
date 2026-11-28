// `martllm mcp`: MartLLM's MCP server over stdio, for apps that start a command
// instead of opening a link (Claude Desktop, Windsurf, older clients).
//
// It holds no tools of its own. Each JSON-RPC message read from stdin is sent to
// the hosted server (https://api.martllm.com/mcp, Streamable HTTP) with the
// user's key, and the answer is written to stdout, one JSON message per line. So
// the tools, prices, limits and refusals are exactly the hosted server's.
// stdout carries protocol messages only; anything for a person goes to stderr.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { CLI } from './name.mjs';
import { keyPath, SITE } from './tools.mjs';

export const summary = 'Run the MartLLM MCP server over stdio (images, video, music, prices)';

const URL_DEFAULT = 'https://api.martllm.com/mcp';

const HELP = `${CLI} mcp: the MartLLM MCP server over stdio.

Add it to an app that starts MCP servers as a command:

  { "mcpServers": { "martllm": { "command": "npx", "args": ["-y", "martllm", "mcp"],
                                 "env": { "MARTLLM_API_KEY": "ull_..." } } } }

The key is read from MARTLLM_API_KEY (or UBERLLM_API_KEY), else from the one
"${CLI} init" saved. Create a key at ${SITE}/dashboard/keys.
Apps that can open a link do not need this: point them at ${URL_DEFAULT}
with the header "Authorization: Bearer <your key>". Guide: ${SITE}/docs/mcp`;

// The JSON-RPC messages in one HTTP answer: a JSON body holds one (or a batch),
// a text/event-stream body holds one per `data:` event.
export function messagesOf(contentType, body) {
  if (!body.trim()) return [];
  if (!/text\/event-stream/i.test(contentType || '')) return [JSON.parse(body)].flat();
  return body
    .split(/\r?\n\r?\n/)
    .map((ev) => ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n'))
    .filter((d) => d.trim())
    .map((d) => JSON.parse(d));
}

// Sends one message from the app to the hosted server and returns the messages
// to write back. A request the server could not answer in protocol terms (a
// proxy's HTML error page, a dropped connection) gets a JSON-RPC error with the
// same id, so the app is never left waiting.
export async function forward(line, state, fetchFn = fetch) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return [{ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: not JSON.' } }];
  }
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  if (state.key) headers.authorization = `Bearer ${state.key}`;
  if (state.session) headers['mcp-session-id'] = state.session;
  if (state.protocol) headers['mcp-protocol-version'] = state.protocol;
  const fail = (message) => (msg && msg.id != null ? [{ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message } }] : []);
  let res, body;
  try {
    res = await fetchFn(state.url, { method: 'POST', headers, body: line });
    body = await res.text();
  } catch (err) {
    return fail(`Could not reach ${state.url}: ${err?.message || err}`);
  }
  state.session = res.headers.get('mcp-session-id') || state.session;
  let out;
  try {
    out = messagesOf(res.headers.get('content-type'), body);
  } catch {
    return fail(`${state.url} answered HTTP ${res.status} with something that is not an MCP message.`);
  }
  if (!out.length && !res.ok) return fail(`${state.url} answered HTTP ${res.status}.`);
  const init = out.find((m) => m?.result?.protocolVersion);
  if (init) state.protocol = init.result.protocolVersion;
  return out;
}

export function readKey(env = process.env, home = homedir()) {
  const saved = keyPath(home, null);
  return (env.MARTLLM_API_KEY || env.UBERLLM_API_KEY || '').trim() || (existsSync(saved) ? readFileSync(saved, 'utf8').trim() : '');
}

export async function run(argv) {
  if (argv.includes('--help') || argv.includes('-h')) return console.log(HELP);
  const state = { url: process.env.MARTLLM_MCP_URL || URL_DEFAULT, key: readKey() };
  if (!state.key) console.error(`${CLI} mcp: no key found. The tool list works, but every tool call is refused until MARTLLM_API_KEY is set (${SITE}/dashboard/keys).`);
  const pending = new Set();
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    // Not awaited: a slow tool call (wait_job holds up to 50 s) must not block a ping.
    const p = forward(line, state).then((msgs) => {
      for (const m of msgs) process.stdout.write(JSON.stringify(m) + '\n');
    });
    pending.add(p);
    p.finally(() => pending.delete(p));
  }
  await Promise.all(pending); // stdin closed: let the calls in flight answer
}
