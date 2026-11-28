// The library half of the package: `import { UberLLM } from 'uberllm'` must work as
// plain JavaScript, and the key must only ever go to the base URL it was given.
// Run: node --test src/index.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MartLLM, UberLLM, MARTLLM_BASE_URL, UBERLLM_BASE_URL } from './index.js';

test('package entry points at JavaScript that exists', () => {
  // ../../martllm publishes this src/ (copied on pack); its paths resolve here the same way.
  const pkg = JSON.parse(readFileSync(new URL('../../martllm/package.json', import.meta.url), 'utf8'));
  for (const rel of [pkg.exports['.'].default, pkg.exports['.'].types, pkg.exports['./cli'], pkg.types, pkg.bin.uberllm, pkg.bin.martllm]) {
    assert.ok(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').length > 0, rel);
  }
  assert.match(pkg.exports['.'].default, /\.js$/);
});

test('the old npm name "uberllm" is a shim over martllm with the same entry points', () => {
  const dir = new URL('../../uberllm/', import.meta.url);
  const pkg = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8'));
  const mart = JSON.parse(readFileSync(new URL('../../martllm/package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.dependencies.martllm, `^${mart.version}`);
  // web/scripts/check-npm-cli.mjs refuses to ship the site unless uberllm's bin is this path.
  assert.equal(pkg.bin.uberllm, 'src/cli/index.mjs');
  for (const rel of [pkg.exports['.'].default, pkg.exports['.'].types, pkg.exports['./cli'], pkg.bin.uberllm]) {
    assert.match(readFileSync(new URL(rel, dir), 'utf8'), /martllm/, rel);
  }
});

test('no key is an error, not a silent anonymous client', () => {
  const saved = process.env.UBERLLM_API_KEY;
  delete process.env.UBERLLM_API_KEY;
  try { assert.throws(() => new UberLLM(), /UBERLLM_API_KEY/); }
  finally { if (saved !== undefined) process.env.UBERLLM_API_KEY = saved; }
});

test('chat posts to the UberLLM base URL with the key and returns the text', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'hi' } }] }), { status: 200 });
  };
  try {
    const out = await new UberLLM({ apiKey: 'k' }).chat('m', 'hello');
    assert.equal(out, 'hi');
    assert.equal(calls[0].url, `${UBERLLM_BASE_URL}/chat/completions`);
    assert.equal(calls[0].init.headers.authorization, 'Bearer k');
    assert.deepEqual(JSON.parse(calls[0].init.body), { model: 'm', messages: [{ role: 'user', content: 'hello' }] });
  } finally { globalThis.fetch = realFetch; }
});

test('an error status throws with the status code', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('no', { status: 401 });
  try {
    await assert.rejects(() => new UberLLM({ apiKey: 'k' }).chat('m', 'x'), /401/);
    await assert.rejects(() => new UberLLM({ apiKey: 'k' }).models(), /401/);
  } finally { globalThis.fetch = realFetch; }
});

test('the new name is the default and the old names keep working', () => {
  assert.equal(MARTLLM_BASE_URL, 'https://api.martllm.com/v1');
  assert.equal(UBERLLM_BASE_URL, MARTLLM_BASE_URL);
  assert.equal(UberLLM, MartLLM);
  const saved = [process.env.MARTLLM_API_KEY, process.env.UBERLLM_API_KEY];
  delete process.env.MARTLLM_API_KEY;
  process.env.UBERLLM_API_KEY = 'old';
  try { assert.ok(new MartLLM()); }
  finally {
    if (saved[0] !== undefined) process.env.MARTLLM_API_KEY = saved[0];
    if (saved[1] !== undefined) process.env.UBERLLM_API_KEY = saved[1]; else delete process.env.UBERLLM_API_KEY;
  }
});
