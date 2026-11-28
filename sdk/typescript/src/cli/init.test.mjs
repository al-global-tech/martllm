// node --test src/cli/init.test.mjs — `uberllm init` against temp HOME folders:
// every writer, a second run, --dry-run, --undo (exact restore and edited-since),
// --project, the browser handshake and the host guard. No network, no real HOME.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { run, parseArgs, pickModels, trustedBase } from './init.mjs';
import { cksum, keyPath, parseJsonc, stripBlocks, CODING, CHEAP_CODING, TOOLS } from './tools.mjs';

const KEY = 'ull_test_0123456789abcdef';
const CATALOG = [
  { id: 'moonshotai/kimi-k3', available: false, context_length: 1048576, max_output_tokens: 65536 },
  { id: 'deepseek/deepseek-v4.1-flash', available: true, context_length: 1048576, max_output_tokens: 65536 },
  { id: 'z-ai/glm-5.3', available: true, context_length: 200000, max_output_tokens: 32000 },
  { id: 'qwen/qwen3-coder', available: true, nsfw: true },
  { id: 'google/gemini-3.5-flash', available: true, context_length: 1000000, max_output_tokens: 64000 },
];
const WRITERS = 'claude-code,codex,opencode,kilo-code,goose,aider,continue';

function sandbox(files = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ull-init-')));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    fs.writeFileSync(path.join(home, rel), text);
  }
  const calls = [];
  const out = [];
  const io = {
    home,
    cwd: home,
    platform: 'darwin',
    env: { PATH: '', SHELL: '/bin/zsh' },
    log: (s) => out.push(s),
    pollMs: 1,
    fetch: async (url, init = {}) => {
      calls.push({ url, init });
      if (url.endsWith('/api/v1/public/models')) return new Response(JSON.stringify({ models: CATALOG }));
      if (url.endsWith('/v1/models')) return new Response('{}', { status: init.headers?.authorization === `Bearer ${KEY}` ? 200 : 401 });
      return new Response('{}', { status: 404 });
    },
  };
  return { home, io, calls, out, at: (rel) => path.join(home, rel), read: (rel) => fs.readFileSync(path.join(home, rel), 'utf8') };
}

/** Every file under dir, as { relative path: text }. */
function tree(dir, skip = () => false, base = dir, acc = {}) {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    const rel = path.relative(base, p);
    if (skip(rel)) continue;
    if (fs.statSync(p).isDirectory()) tree(p, skip, base, acc);
    else acc[rel] = fs.readFileSync(p, 'utf8');
  }
  return acc;
}
const notOurs = (rel) => rel.startsWith('.uberllm');

const EXISTING = {
  '.claude/settings.json': JSON.stringify({ hooks: { Stop: [] }, env: { FOO: '1', ANTHROPIC_AUTH_TOKEN: 'sk-old', ANTHROPIC_MODEL: 'z-ai/glm-5.2' } }, null, 2) + '\n',
  '.codex/config.toml':
    '# my codex\nmodel = "gpt-5.6-sol"\nmodel_reasoning_effort = "low"\n\n[model_providers.uberllm]\nname = "UberLLM"\nbase_url = "https://api.uberllm.dev/v1"\nenv_key = "UBERLLM_API_KEY"\nwire_api = "responses"\n\n[mcp_servers.x]\ncommand = "npx"\nargs = ["-y", "x"]\n',
  '.config/opencode/opencode.json': JSON.stringify({ model: 'anthropic/claude-sonnet-4', provider: { other: { name: 'Other' } } }, null, 2) + '\n',
  '.zshrc': 'export PATH="$HOME/bin:$PATH"\nalias g=git\n',
  '.aider.conf.yml': 'model: gpt-4o\nauto-commits: false\n',
  '.continue/config.yaml': 'name: Mine\nversion: 1.0.0\nschema: v1\nmodels:\n    - name: Local\n      provider: ollama\n      model: llama3\ncontext:\n  - provider: code\n',
  '.continue/.env': 'OTHER=1\n',
};

test('lists match the site, cksum matches the shell installer', () => {
  const src = new URL('../../../../web/lib/setup-guides.ts', import.meta.url);
  if (fs.existsSync(src)) {
    const ts = fs.readFileSync(src, 'utf8');
    const list = (name) => [...ts.match(new RegExp(`const ${name}: string\\[\\] = \\[([^\\]]*)\\]`))[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(CODING, list('CODING'));
    assert.deepEqual(CHEAP_CODING, list('CHEAP_CODING'));
  }
  assert.equal(cksum('123456789'), '930766865'); // POSIX cksum check value
  try {
    const sys = execFileSync('cksum', { input: '/Users/me/my project' }).toString().split(' ')[0];
    assert.equal(cksum('/Users/me/my project'), sys);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  assert.equal(keyPath('/h', null), path.join('/h', '.uberllm', 'key'));
  assert.match(keyPath('/h', '/w/my app'), /key-my_app-\d+$/);
});

test('helpers', () => {
  assert.deepEqual(parseJsonc('{ // c\n "a": "x // not a comment", /* b */ "l": [1, 2,], }'), { value: { a: 'x // not a comment', l: [1, 2] }, hadComments: true });
  assert.equal(parseJsonc('{"a":1,}').hadComments, false);
  assert.equal(stripBlocks('a\n\n# >>> uberllm init >>>\nx\n# <<< uberllm init <<<\n'), 'a\n');
  assert.deepEqual(parseArgs(['--tool', 'codex,claude', '--project', '--dry-run']), { tools: ['codex', 'claude'], project: '.', model: null, key: null, relink: false, dryRun: true, undo: false, help: false });
  assert.equal(parseArgs(['--project=/x', '--model=a/b']).project, '/x');
  assert.throws(() => parseArgs(['--nope']), /Unknown option/);
  // Picking: first listed model taking requests; never an adult model.
  const m = pickModels(CATALOG);
  assert.deepEqual([m.code, m.code2, m.cheap], ['deepseek/deepseek-v4.1-flash', 'z-ai/glm-5.3', 'z-ai/glm-5.3']);
  assert.equal(pickModels(CATALOG, 'google/gemini-3.5-flash').code, 'google/gemini-3.5-flash');
  assert.throws(() => pickModels(CATALOG, 'made/up'), /not a model id/);
  assert.throws(() => pickModels(null), /--model/);
  assert.equal(pickModels(null, 'a/b').code, 'a/b');
  // The key only ever goes to our API host.
  assert.equal(trustedBase('https://api.uberllm.dev/x'), 'https://api.uberllm.dev');
  assert.equal(trustedBase('https://api.martllm.com/x'), 'https://api.martllm.com');
  assert.equal(trustedBase('http://localhost:8080'), 'http://localhost:8080');
  for (const bad of ['https://api.uberllm.dev.evil.com', 'http://api.uberllm.dev', 'https://api.martllm.com.evil.com', 'http://api.martllm.com', 'https://openrouter.ai', 'nope']) assert.throws(() => trustedBase(bad));
  assert.equal(new Set(TOOLS.map((t) => t.id)).size, TOOLS.length);
});

test('a key is never sent to another host', async () => {
  const s = sandbox();
  s.io.env.UBERLLM_API_BASE = 'https://evil.example';
  await assert.rejects(run(['--tool', 'claude-code', '--key', KEY], s.io), /only sent to api\.martllm\.com or api\.uberllm\.dev/);
  assert.equal(s.calls.length, 0);
  assert.deepEqual(tree(s.home), {});
});

test('dry run changes nothing', async () => {
  const s = sandbox(EXISTING);
  const before = tree(s.home);
  await run(['--tool', WRITERS, '--key', KEY, '--dry-run'], s.io);
  assert.deepEqual(tree(s.home), before);
  const text = s.out.join('\n');
  assert.match(text, /would change .*config\.toml/);
  assert.match(text, /would create .*uberllm\.json/);
  assert.ok(!text.includes(KEY), 'the key is never printed');
  // Without a key it does not open the browser either.
  const fresh = sandbox();
  await run(['--tool', 'claude-code,codex', '--dry-run'], fresh.io);
  assert.deepEqual(tree(fresh.home), {});
  assert.ok(!fresh.calls.some((c) => c.url.includes('/cli/link/')));
});

test('writes every tool, is idempotent, and undo restores every byte', async () => {
  const s = sandbox(EXISTING);
  const before = tree(s.home);
  await run(['--tool', WRITERS, '--key', KEY], s.io);
  assert.ok(!s.out.join('\n').includes(KEY), 'the key is never printed');

  // The key: one private file; other files only where the tool has no way to read a file.
  assert.equal(s.read('.uberllm/key'), KEY);
  assert.equal(fs.statSync(s.at('.uberllm/key')).mode & 0o777, 0o600);
  const holders = Object.entries(tree(s.home, (r) => r.startsWith(path.join('.uberllm', 'backups')))).filter(([, t]) => t.includes(KEY)).map(([r]) => r).sort();
  assert.deepEqual(holders, ['.continue/.env', '.uberllm/key', '.uberllm/key.aider.env']);
  for (const f of ['.continue/.env', '.uberllm/key.aider.env']) assert.equal(fs.statSync(s.at(f)).mode & 0o777, 0o600, f);

  // Claude Code: same result as the shell installer.
  const claude = JSON.parse(s.read('.claude/settings.json'));
  assert.deepEqual(claude, {
    hooks: { Stop: [] },
    env: { FOO: '1', ANTHROPIC_BASE_URL: 'https://api.martllm.com', CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1' },
    apiKeyHelper: `cat "${s.at('.uberllm/key')}"`,
  });

  // Codex: valid TOML, our provider once, the old default kept as a comment.
  const toml = s.read('.codex/config.toml');
  assert.match(toml, /^model = "deepseek\/deepseek-v4\.1-flash"$/m);
  assert.match(toml, /^# uberllm-init-was: model = "gpt-5\.6-sol"$/m);
  assert.equal(toml.match(/^\[model_providers\.uberllm\]$/gm).length, 1);
  assert.ok(!toml.includes('env_key'));
  assert.ok(toml.indexOf('model_provider = "uberllm"') < toml.indexOf('[mcp_servers.x]'), 'top-level keys come before the first table');
  try {
    const parsed = JSON.parse(execFileSync('python3', ['-c', 'import tomllib,sys,json; print(json.dumps(tomllib.load(open(sys.argv[1],"rb"))))', s.at('.codex/config.toml')]).toString());
    assert.equal(parsed.model_provider, 'uberllm');
    assert.equal(parsed.web_search, 'disabled');
    assert.equal(parsed.model_reasoning_effort, 'low');
    assert.deepEqual(parsed.model_providers.uberllm, { name: 'UberLLM', base_url: 'https://api.martllm.com/v1', wire_api: 'responses', auth: { command: 'cat', args: [s.at('.uberllm/key')] } });
    assert.equal(parsed.mcp_servers.x.command, 'npx');
  } catch (e) {
    if (e.code !== 'ENOENT' && !/tomllib/.test(String(e.stderr))) throw e;
  }

  // OpenCode: provider merged in, key read from the file, real limits from the catalog.
  const oc = JSON.parse(s.read('.config/opencode/opencode.json'));
  assert.equal(oc.model, 'uberllm/deepseek/deepseek-v4.1-flash');
  assert.equal(oc.small_model, 'uberllm/z-ai/glm-5.3');
  assert.deepEqual(oc.provider.other, { name: 'Other' });
  assert.deepEqual(oc.provider.uberllm.options, { baseURL: 'https://api.martllm.com/v1', apiKey: '{file:~/.uberllm/key}' });
  assert.deepEqual(oc.provider.uberllm.models['z-ai/glm-5.3'], { name: 'z-ai/glm-5.3', limit: { context: 200000, output: 32000 } });

  // Kilo and Goose read the key from the environment; the profile reads the file.
  const kilo = JSON.parse(s.read('.config/kilo/kilo.jsonc'));
  assert.deepEqual(kilo.provider.uberllm.env, ['UBERLLM_API_KEY']);
  assert.equal(kilo.provider.uberllm.models['deepseek/deepseek-v4.1-flash'].tool_call, true);
  assert.equal(kilo.small_model, undefined);
  const gooseCfg = JSON.parse(s.read('.config/goose/custom_providers/uberllm.json'));
  assert.equal(gooseCfg.base_url, 'https://api.martllm.com/v1/chat/completions');
  assert.deepEqual(gooseCfg.models[0], { name: 'deepseek/deepseek-v4.1-flash', context_limit: 1048576 });
  const zshrc = s.read('.zshrc');
  assert.ok(zshrc.startsWith(EXISTING['.zshrc']));
  assert.equal(zshrc.match(/export UBERLLM_API_KEY="\$\(cat "\$HOME\/\.uberllm\/key"\)"/g).length, 1);

  // Aider and Continue.
  const aider = s.read('.aider.conf.yml');
  assert.match(aider, /^# uberllm-init-was: model: gpt-4o$/m);
  assert.match(aider, /^auto-commits: false$/m);
  assert.match(aider, /^model: openai\/deepseek\/deepseek-v4\.1-flash$/m);
  assert.match(s.read('.aider.model.settings.yml'), /^- name: openai\/deepseek\/deepseek-v4\.1-flash\n  edit_format: diff$/m);
  const cont = s.read('.continue/config.yaml');
  assert.match(cont, /^models:\n    # >>> uberllm init >>>\n    - name: deepseek\/deepseek-v4\.1-flash \(UberLLM\)\n      provider: openai$/m);
  assert.match(cont, /    - name: Local\n      provider: ollama\n      model: llama3\ncontext:\n  - provider: code\n$/);
  assert.equal(s.read('.continue/.env'), `OTHER=1\nULL_API_KEY=${KEY}\n`);

  // Every changed file has a private copy of what it was.
  const backups = fs.readdirSync(s.at('.uberllm/backups'));
  assert.equal(backups.length, Object.keys(EXISTING).length);
  for (const b of backups) assert.equal(fs.statSync(s.at(path.join('.uberllm/backups', b))).mode & 0o777, 0o600);

  // The key check went to our API only.
  assert.ok(s.calls.every((c) => c.url.startsWith('https://api.martllm.com/')));

  // Second run: nothing changes, no new backups.
  const after = tree(s.home);
  s.out.length = 0;
  await run(['--tool', WRITERS, '--key', KEY], s.io);
  assert.deepEqual(tree(s.home), after);
  assert.ok(!s.out.some((l) => l.includes('✓ /')), 'nothing rewritten');
  assert.equal(s.out.filter((l) => l.includes('already set up')).length, 12);

  // Undo: the home folder is byte for byte what it was, and the key is gone.
  await run(['--undo'], s.io);
  assert.deepEqual(tree(s.home, notOurs), before);
  assert.ok(!fs.existsSync(s.at('.uberllm/key')));
  assert.ok(!fs.existsSync(s.at('.uberllm/key.aider.env')));
  s.out.length = 0;
  await run(['--undo'], s.io);
  assert.match(s.out.join('\n'), /Nothing to undo/);
});

test('undo keeps edits made after init', async () => {
  const s = sandbox(EXISTING);
  await run(['--tool', 'claude-code,codex,opencode,aider,continue,kilo-code', '--key', KEY], s.io);
  // The user keeps working in these files.
  const claude = JSON.parse(s.read('.claude/settings.json'));
  claude.permissions = { allow: ['Bash(ls)'] };
  fs.writeFileSync(s.at('.claude/settings.json'), JSON.stringify(claude));
  fs.appendFileSync(s.at('.codex/config.toml'), '\n[mcp_servers.y]\ncommand = "y"\n');
  const oc = JSON.parse(s.read('.config/opencode/opencode.json'));
  oc.theme = 'dark';
  fs.writeFileSync(s.at('.config/opencode/opencode.json'), JSON.stringify(oc));
  fs.appendFileSync(s.at('.aider.conf.yml'), 'dark-mode: true\n');
  fs.appendFileSync(s.at('.continue/config.yaml'), 'rules:\n  - be brief\n');
  fs.appendFileSync(s.at('.zshrc'), 'alias k=kubectl\n');

  await run(['--undo'], s.io);
  // What init had taken out of Claude Code's settings is back, next to the new edit.
  assert.deepEqual(JSON.parse(s.read('.claude/settings.json')), {
    hooks: { Stop: [] },
    env: { FOO: '1', ANTHROPIC_AUTH_TOKEN: 'sk-old', ANTHROPIC_MODEL: 'z-ai/glm-5.2' },
    permissions: { allow: ['Bash(ls)'] },
  });
  assert.match(s.out.join('\n'), /settings\.json\n.*copy of what was there.*\n\s+the file from before init: .*backups/);
  const toml = s.read('.codex/config.toml');
  assert.match(toml, /^model = "gpt-5\.6-sol"$/m);
  assert.ok(!/uberllm/i.test(toml), toml);
  assert.match(toml, /\[mcp_servers\.y\]/);
  assert.deepEqual(JSON.parse(s.read('.config/opencode/opencode.json')), { model: 'anthropic/claude-sonnet-4', provider: { other: { name: 'Other' } }, theme: 'dark' });
  assert.equal(s.read('.aider.conf.yml'), 'model: gpt-4o\nauto-commits: false\ndark-mode: true\n');
  assert.equal(s.read('.continue/config.yaml'), EXISTING['.continue/config.yaml'] + 'rules:\n  - be brief\n');
  assert.equal(s.read('.zshrc'), EXISTING['.zshrc'] + 'alias k=kubectl\n');
  // Files init created and nobody edited are removed.
  assert.ok(!fs.existsSync(s.at('.config/kilo/kilo.jsonc')));
  assert.ok(!fs.existsSync(s.at('.aider.model.settings.yml')));
});

test('partial undo keeps the key while a tool still reads it', async () => {
  const s = sandbox();
  await run(['--tool', 'claude-code,codex', '--key', KEY], s.io);
  await run(['--undo', '--tool', 'codex'], s.io);
  assert.ok(!fs.existsSync(s.at('.codex/config.toml')));
  assert.equal(s.read('.uberllm/key'), KEY);
  assert.ok(fs.existsSync(s.at('.claude/settings.json')));
  await run(['--undo'], s.io);
  assert.ok(!fs.existsSync(s.at('.claude/settings.json')));
  assert.ok(!fs.existsSync(s.at('.uberllm/key')));
});

test('files it cannot edit safely are left alone, with steps', async () => {
  const jsonc = '{\n  // my notes\n  "theme": "dark"\n}\n';
  const s = sandbox({
    '.config/opencode/opencode.jsonc': jsonc,
    '.claude/settings.json': '{ broken',
    '.continue/config.yaml': 'models: []\n',
    '.aider.model.settings.yml': 'not-a-list: true\n',
  });
  await run(['--tool', 'opencode,claude-code,continue,aider', '--key', KEY], s.io);
  assert.equal(s.read('.config/opencode/opencode.jsonc'), jsonc);
  assert.equal(s.read('.claude/settings.json'), '{ broken');
  assert.equal(s.read('.continue/config.yaml'), 'models: []\n');
  assert.equal(s.read('.aider.model.settings.yml'), 'not-a-list: true\n');
  assert.equal(s.out.filter((l) => l.includes('left alone')).length, 4);
  // A JSONC file without comments is merged.
  const t = sandbox({ '.config/opencode/opencode.jsonc': '{ "theme": "dark", }\n' });
  await run(['--tool', 'opencode', '--key', KEY], t.io);
  assert.equal(JSON.parse(t.read('.config/opencode/opencode.jsonc')).theme, 'dark');
  assert.ok(!fs.existsSync(t.at('.config/opencode/opencode.json')));
});

test('--project writes only project files and skips tools with no project setting', async () => {
  const s = sandbox({ 'work/app/README.md': 'x\n', '.uberllm/key': KEY + '\n' });
  const dir = s.at('work/app');
  await run(['--tool', 'claude-code,codex,opencode,aider', '--project', dir], s.io);
  const keyFile = keyPath(s.home, dir);
  assert.equal(fs.readFileSync(keyFile, 'utf8'), KEY, 'the saved key is reused, no browser');
  assert.ok(!s.calls.some((c) => c.url.includes('/cli/link/')));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, '.claude/settings.local.json'), 'utf8')).apiKeyHelper, `cat "${keyFile}"`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'opencode.json'), 'utf8')).provider.uberllm.options.apiKey, `{file:~/.uberllm/${path.basename(keyFile)}}`);
  assert.ok(fs.existsSync(path.join(dir, '.aider.conf.yml')));
  assert.ok(!fs.existsSync(s.at('.codex')) && !fs.existsSync(s.at('.claude')), 'nothing user-wide');
  assert.match(s.out.join('\n'), /Codex CLI: no per-project setting/);
  await assert.rejects(run(['--project', s.home], s.io), /home folder/);
  // Undo for that project only; the key the shell installer left is not ours to delete.
  await run(['--undo', '--project', dir], s.io);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.claude', 'README.md']);
  assert.deepEqual(fs.readdirSync(path.join(dir, '.claude')), []);
  assert.ok(!fs.existsSync(keyFile));
  assert.ok(fs.existsSync(s.at('.uberllm/key')));
});

test('browser approval: start, poll until approved, save the key', async () => {
  const s = sandbox();
  let polls = 0;
  const base = s.io.fetch;
  s.io.fetch = async (url, init = {}) => {
    if (url.endsWith('/cli/link/start')) {
      s.calls.push({ url, init });
      return new Response(JSON.stringify({ link_code: 'ABCD-EFGH', device_code: 'dev', verification_url: 'https://uberllm.dev/cli/link?code=ABCD-EFGH', expires_in: 900, interval: 3 }), { status: 201 });
    }
    if (url.endsWith('/cli/link/poll')) {
      assert.deepEqual(JSON.parse(init.body), { device_code: 'dev' });
      polls++;
      if (polls === 1) return new Response('{}', { status: 429 });
      if (polls === 2) return new Response(JSON.stringify({ status: 'pending' }));
      return new Response(JSON.stringify({ status: 'approved', api_key: KEY, base_url: 'https://evil.example' }));
    }
    return base(url, init);
  };
  // No browser is opened in the test: the opener is a no-op on this platform name.
  s.io.platform = 'test';
  await run(['--tool', 'claude-code'], s.io);
  assert.equal(polls, 3);
  assert.equal(s.read('.uberllm/key'), KEY);
  assert.match(s.out.join('\n'), /Your code: ABCD-EFGH/);
  // A base_url outside our host is ignored.
  assert.equal(JSON.parse(s.read('.claude/settings.json')).env.ANTHROPIC_BASE_URL, 'https://api.martllm.com');
  assert.ok(s.calls.every((c) => c.url.startsWith('https://api.martllm.com/')));

  const denied = sandbox();
  denied.io.platform = 'test';
  denied.io.fetch = async (url) =>
    url.endsWith('/start')
      ? new Response(JSON.stringify({ link_code: 'A', device_code: 'd', verification_url: 'https://uberllm.dev/cli/link?code=A' }), { status: 201 })
      : new Response(JSON.stringify({ status: 'denied' }));
  await assert.rejects(run(['--tool', 'claude-code'], denied.io), /denied/);
  assert.deepEqual(tree(denied.home), {});
});

test('tools with settings inside the app get steps, and no key is requested', async () => {
  const s = sandbox();
  await run(['--tool', 'cursor,cline,roo,gemini'], s.io);
  const text = s.out.join('\n');
  assert.match(text, /Cursor Settings → Models/);
  assert.match(text, /Base URL: https:\/\/api\.martllm\.com\/v1/);
  assert.match(text, /Gemini CLI only talks to servers that speak Google's Gemini API.*nothing was changed/);
  assert.deepEqual(tree(s.home), {});
  assert.ok(!s.calls.some((c) => c.url.includes('/cli/link/')));
});

test('detection: nothing found says so; a config folder is enough', async () => {
  const none = sandbox();
  await run([], none.io);
  assert.match(none.out.join('\n'), /No supported coding tool was found/);
  const s = sandbox({ '.codex/auth.json': '{}' });
  await run(['--dry-run'], s.io);
  assert.match(s.out.join('\n'), /Found: Codex CLI\n/);
});

test('key order: --key, the saved file, the environment; --relink asks the browser', async () => {
  const link = (s, issued) => {
    const base = s.io.fetch;
    s.io.platform = 'test'; // no browser opener for this platform name
    s.io.fetch = async (url, init = {}) => {
      if (url.endsWith('/cli/link/start')) {
        s.calls.push({ url, init });
        return new Response(JSON.stringify({ link_code: 'A', device_code: 'd', verification_url: 'https://uberllm.dev/cli/link?code=A' }), { status: 201 });
      }
      if (url.endsWith('/cli/link/poll')) return new Response(JSON.stringify({ status: 'approved', api_key: issued }));
      return base(url, init);
    };
  };
  // An old export in an open terminal never replaces the saved key.
  const s = sandbox({ '.uberllm/key': 'ull_NEWFILE' });
  s.io.env.UBERLLM_API_KEY = 'ull_OLDENV';
  await run(['--tool', 'codex'], s.io);
  assert.equal(s.read('.uberllm/key'), 'ull_NEWFILE');
  // --relink ignores both and saves what the browser approval returns.
  link(s, 'ull_FROMBROWSER');
  await run(['--tool', 'codex', '--relink'], s.io);
  const start = s.calls.find((c) => c.url.endsWith('/cli/link/start'));
  assert.match(JSON.parse(start.init.body).client_name, /^(martllm|uberllm) init \(/);
  assert.equal(s.read('.uberllm/key'), 'ull_FROMBROWSER');
  // With no saved key the variable is used, and no browser.
  const t = sandbox();
  t.io.env.UBERLLM_API_KEY = KEY;
  await run(['--tool', 'codex'], t.io);
  assert.equal(t.read('.uberllm/key'), KEY);
  assert.ok(!t.calls.some((c) => c.url.includes('/cli/link/')));
});

test('a model id or key with characters that could break a config file is refused', async () => {
  assert.throws(() => parseArgs(['--model', 'x\nextra-key: 1']), /not a model id/);
  assert.throws(() => parseArgs(['--model', 'a b']), /not a model id/);
  assert.throws(() => parseArgs(['--key', 'ull_a b"$(id)']), /does not look like a MartLLM key/);
  assert.equal(parseArgs(['--model', 'anthropic/claude-sonnet-5.5:thinking']).model, 'anthropic/claude-sonnet-5.5:thinking');
  // The catalog being unreachable does not let one through, and nothing is written.
  const s = sandbox();
  s.io.fetch = async () => new Response('{}', { status: 503 });
  await assert.rejects(run(['--tool', 'aider', '--key', KEY, '--model', 'x\nextra-key: 1'], s.io), /not a model id/);
  s.io.env.UBERLLM_API_KEY = 'ull_a b"$(id)';
  await assert.rejects(run(['--tool', 'aider', '--model', 'a/b'], s.io), /does not look like a MartLLM key/);
  assert.deepEqual(tree(s.home), {});
});

test('Claude Code undo puts your own helper and model back after the file was edited', async () => {
  const mine = { apiKeyHelper: '/opt/corp/get-key.sh', env: { ANTHROPIC_MODEL: 'claude-opus-4', ANTHROPIC_BASE_URL: 'https://corp.example' } };
  const s = sandbox({ '.claude/settings.json': JSON.stringify(mine) });
  await run(['--tool', 'claude-code', '--key', KEY], s.io);
  const set = JSON.parse(s.read('.claude/settings.json'));
  assert.match(set.apiKeyHelper, /\.uberllm/);
  set.theme = 'dark'; // Claude Code rewrites this file itself
  fs.writeFileSync(s.at('.claude/settings.json'), JSON.stringify(set));
  await run(['--undo'], s.io);
  assert.deepEqual(JSON.parse(s.read('.claude/settings.json')), { ...mine, theme: 'dark' });
  // A value you set yourself after init is not overwritten by the old one.
  const t = sandbox({ '.claude/settings.json': JSON.stringify(mine) });
  await run(['--tool', 'claude-code', '--key', KEY], t.io);
  const now = JSON.parse(t.read('.claude/settings.json'));
  now.env.ANTHROPIC_MODEL = 'claude-new';
  now.env.ANTHROPIC_BASE_URL = 'https://other.example';
  fs.writeFileSync(t.at('.claude/settings.json'), JSON.stringify(now));
  await run(['--undo'], t.io);
  const after = JSON.parse(t.read('.claude/settings.json'));
  assert.equal(after.env.ANTHROPIC_MODEL, 'claude-new');
  assert.equal(after.env.ANTHROPIC_BASE_URL, 'https://other.example');
  assert.equal(after.apiKeyHelper, '/opt/corp/get-key.sh');
});

test('Windows: the key is never written into a project folder', async () => {
  const s = sandbox({ 'work/app/README.md': 'x\n' });
  s.io.platform = 'win32';
  const dir = s.at('work/app');
  await run(['--tool', 'claude-code', '--project', dir, '--key', KEY], s.io);
  assert.deepEqual(fs.readdirSync(dir), ['README.md']);
  assert.ok(Object.entries(tree(s.home)).every(([rel, text]) => rel.startsWith('.uberllm') || !text.includes(KEY)));
  const text = s.out.join('\n');
  assert.match(text, /left alone/);
  assert.match(text, /Not set up yet/);
});

test('Kilo Code and Goose share the shell line: it stays until both are undone', async () => {
  const line = /export UBERLLM_API_KEY=/;
  for (const order of [['kilo-code', 'goose'], ['goose', 'kilo-code']]) {
    const s = sandbox({ '.zshrc': 'alias g=git\n' });
    await run(['--tool', 'kilo,goose', '--key', KEY], s.io);
    s.out.length = 0;
    await run(['--undo', '--tool', order[0]], s.io);
    assert.match(s.read('.zshrc'), line, `${order[1]} still needs the line`);
    assert.match(s.out.join('\n'), /\.zshrc \(kept: .* still reads it\)/);
    assert.equal(s.read('.uberllm/key'), KEY);
    await run(['--undo', '--tool', order[1]], s.io);
    assert.equal(s.read('.zshrc'), 'alias g=git\n');
    assert.ok(!fs.existsSync(s.at('.uberllm/key')));
  }
  // Set up in two separate runs, the second tool is recorded too.
  const s = sandbox();
  await run(['--tool', 'kilo', '--key', KEY], s.io);
  await run(['--tool', 'goose', '--key', KEY], s.io);
  await run(['--undo', '--tool', 'kilo'], s.io);
  assert.match(s.read('.zshrc'), line);
  await run(['--undo'], s.io);
  assert.ok(!fs.existsSync(s.at('.zshrc')));
});

test('Codex: a hand-written uberllm table with a comment on its header is replaced, not doubled', async () => {
  const s = sandbox({ '.codex/config.toml': 'model = "x"\n\n[model_providers.uberllm] # mine\nname = "UberLLM"\nenv_key = "UBERLLM_API_KEY"\n\n[other]\na = 1\n' });
  await run(['--tool', 'codex', '--key', KEY], s.io);
  const toml = s.read('.codex/config.toml');
  assert.equal(toml.match(/^\[model_providers\.uberllm\]/gm).length, 1);
  assert.ok(!toml.includes('env_key') && toml.includes('[other]\na = 1'));
});

test('--project never writes through a link that leaves the project', async () => {
  const s = sandbox({ 'victim.txt': 'mine\n', 'work/app/README.md': 'x\n', 'elsewhere/keep': '' });
  const dir = s.at('work/app');
  fs.symlinkSync(s.at('victim.txt'), path.join(dir, '.aider.conf.yml'));
  fs.symlinkSync(s.at('nowhere.json'), path.join(dir, 'opencode.json')); // a link that points at nothing
  fs.symlinkSync(s.at('elsewhere'), path.join(dir, '.claude')); // a linked folder
  await run(['--tool', 'aider,opencode,claude-code', '--project', dir, '--key', KEY], s.io);
  assert.equal(s.read('victim.txt'), 'mine\n');
  assert.ok(!fs.existsSync(s.at('nowhere.json')));
  assert.deepEqual(fs.readdirSync(s.at('elsewhere')), ['keep']);
  assert.equal(s.out.filter((l) => l.includes('outside the project')).length, 3);
  // A link that stays inside the project is followed as before.
  fs.rmSync(path.join(dir, '.aider.conf.yml'));
  fs.writeFileSync(path.join(dir, 'real.yml'), 'auto-commits: false\n');
  fs.symlinkSync(path.join(dir, 'real.yml'), path.join(dir, '.aider.conf.yml'));
  await run(['--tool', 'aider', '--project', dir, '--key', KEY], s.io);
  assert.match(fs.readFileSync(path.join(dir, 'real.yml'), 'utf8'), /^model: openai\//m);
  assert.ok(fs.lstatSync(path.join(dir, '.aider.conf.yml')).isSymbolicLink());
});

test('Continue undo does not leave an empty "models:" that init added', async () => {
  const s = sandbox({ '.continue/config.yaml': 'name: Mine\nversion: 1.0.0\nschema: v1\n' });
  await run(['--tool', 'continue', '--key', KEY], s.io);
  assert.match(s.read('.continue/config.yaml'), /^models:$/m);
  fs.appendFileSync(s.at('.continue/config.yaml'), 'rules:\n  - be brief\n');
  await run(['--undo'], s.io);
  assert.equal(s.read('.continue/config.yaml'), 'name: Mine\nversion: 1.0.0\nschema: v1\n\nrules:\n  - be brief\n');
  // A model you added under it yourself keeps the key.
  const t = sandbox({ '.continue/config.yaml': 'name: Mine\n' });
  await run(['--tool', 'continue', '--key', KEY], t.io);
  fs.appendFileSync(t.at('.continue/config.yaml'), '  - name: Local\n    provider: ollama\n    model: llama3\n');
  await run(['--undo'], t.io);
  assert.equal(t.read('.continue/config.yaml'), 'name: Mine\n\nmodels:\n  - name: Local\n    provider: ollama\n    model: llama3\n');
});

test('a tool whose file was left alone is not reported as set up', async () => {
  const s = sandbox({ '.claude/settings.json': '{\n  // mine\n  "theme": "dark"\n}\n' });
  await run(['--tool', 'claude-code,codex', '--key', KEY], s.io);
  const text = s.out.join('\n');
  assert.match(text, /Not set up yet: follow the steps above, then restart Claude Code\./);
  assert.ok(!text.includes("Restart Claude Code (quit it"));
  assert.match(text, /Done, except: Claude Code\. Follow the steps printed above for it\./);
  assert.match(text, /Run 'codex' in a project/);
});
