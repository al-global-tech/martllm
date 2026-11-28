// node sdk/typescript/src/cli/mcp.test.mjs
// The stdio bridge of `martllm mcp`: what it sends to the hosted server and what
// it writes back for a JSON answer, an event stream, a notification and a
// broken answer. No network.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { forward, messagesOf, readKey } from './mcp.mjs';

const answer = (status, type, body, extra = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers({ ...(type ? { 'content-type': type } : {}), ...extra }),
  text: async () => body,
});

// A JSON answer, and what was sent: the key, the Accept the server requires.
{
  const state = { url: 'https://api.martllm.com/mcp', key: 'ull_test' };
  let sent;
  const init = { jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: {} } };
  const out = await forward('{"jsonrpc":"2.0","id":1,"method":"initialize"}', state, async (url, req) => {
    sent = { url, ...req };
    return answer(200, 'application/json', JSON.stringify(init), { 'mcp-session-id': 's1' });
  });
  assert.deepEqual(out, [init]);
  assert.equal(sent.url, 'https://api.martllm.com/mcp');
  assert.equal(sent.headers.authorization, 'Bearer ull_test');
  assert.match(sent.headers.accept, /application\/json/);
  assert.match(sent.headers.accept, /text\/event-stream/);
  assert.equal(sent.body, '{"jsonrpc":"2.0","id":1,"method":"initialize"}');
  // The session and protocol the server gave ride on the next request.
  await forward('{"jsonrpc":"2.0","id":2,"method":"tools/list"}', state, async (_u, req) => {
    sent = req;
    return answer(200, 'application/json', '{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}');
  });
  assert.equal(sent.headers['mcp-session-id'], 's1');
  assert.equal(sent.headers['mcp-protocol-version'], '2025-06-18');
}

// An event stream: every data event is one message, in order.
assert.deepEqual(
  messagesOf('text/event-stream', 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/message","params":{}}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":3,"result":{}}\n\n'),
  [{ jsonrpc: '2.0', method: 'notifications/message', params: {} }, { jsonrpc: '2.0', id: 3, result: {} }],
);

// A notification is accepted with no body: nothing is written back.
assert.deepEqual(await forward('{"jsonrpc":"2.0","method":"notifications/initialized"}', { url: 'u' }, async () => answer(202, null, '')), []);

// No key: nothing is sent as one, and the server's own refusal is passed on as is.
{
  let sent;
  const refusal = { jsonrpc: '2.0', id: 4, error: { code: -32001, message: 'Missing API key.' } };
  const out = await forward('{"jsonrpc":"2.0","id":4,"method":"tools/call"}', { url: 'u', key: '' }, async (_u, req) => {
    sent = req;
    return answer(401, 'application/json', JSON.stringify(refusal));
  });
  assert.equal(sent.headers.authorization, undefined);
  assert.deepEqual(out, [refusal]);
}

// A broken answer or no connection still answers a request (same id), and stays silent for a notification.
{
  const html = async () => answer(502, 'text/html', '<html>Bad gateway</html>');
  const [e] = await forward('{"jsonrpc":"2.0","id":5,"method":"tools/call"}', { url: 'u' }, html);
  assert.equal(e.id, 5);
  assert.match(e.error.message, /HTTP 502/);
  assert.deepEqual(await forward('{"jsonrpc":"2.0","method":"notifications/x"}', { url: 'u' }, html), []);
  const [d] = await forward('{"jsonrpc":"2.0","id":6,"method":"ping"}', { url: 'u' }, async () => {
    throw new Error('offline');
  });
  assert.equal(d.id, 6);
  assert.match(d.error.message, /offline/);
  const [p] = await forward('not json', { url: 'u' }, html);
  assert.equal(p.error.code, -32700);
}

// The key: the variable first, else the one `martllm init` saved.
{
  const home = mkdtempSync(path.join(tmpdir(), 'martllm-mcp-'));
  assert.equal(readKey({}, home), '');
  mkdirSync(path.join(home, '.uberllm'));
  writeFileSync(path.join(home, '.uberllm', 'key'), 'ull_saved\n');
  assert.equal(readKey({}, home), 'ull_saved');
  assert.equal(readKey({ UBERLLM_API_KEY: 'ull_old' }, home), 'ull_old');
  assert.equal(readKey({ MARTLLM_API_KEY: ' ull_env ', UBERLLM_API_KEY: 'ull_old' }, home), 'ull_env');
}

console.log('mcp.test.mjs: ok');
