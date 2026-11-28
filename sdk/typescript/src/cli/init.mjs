// `martllm init` (also `uberllm init`): point the coding tools on this machine at MartLLM.
//
// It finds the tools that are installed, gets a key (browser approval, the same
// handshake as the Claude Code installer: api/internal/dashapi/clilink.go),
// saves it to a file only you can read, and writes each tool's own config.
// Every file is backed up first, a second run changes nothing, --dry-run only
// prints, and --undo puts things back. tools.mjs holds what is known per tool.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { TOOLS, findTool, Manual, keyPath, CODING, CHEAP_CODING, SITE } from './tools.mjs';
import { CLI } from './name.mjs';

export const summary = 'Set up Claude Code, Codex, OpenCode and other coding tools to use MartLLM';

const API = 'https://api.martllm.com';
// Hosts a key may be sent to: the API under its new name and its old one (same API).
const API_HOSTS = ['api.martllm.com', 'api.uberllm.dev'];

const HELP = `${CLI} init: set up your coding tools to use MartLLM

Usage
  ${CLI} init [options]

It finds the tools installed on this machine, connects your MartLLM account in
the browser, saves the key to ~/.uberllm (readable only by you) and writes each
tool's config. Files are backed up before any change.

Options
  --tool <names>     only these tools, comma separated (see the list below)
  --project [dir]    set up only this project (default: the current folder);
                     for tools that have a per-project config
  --model <id>       model to set as the default (default: the first coding
                     model taking requests now; ids on ${SITE}/models)
  --key <key>        use this ull_ key and skip the browser. Without it: the key
                     already saved, then MARTLLM_API_KEY or UBERLLM_API_KEY,
                     then the browser
  --relink           get a new key in the browser even if one is saved or set
  --dry-run          show what would change, change nothing
  --undo             put back everything init changed (add --tool or --project
                     to undo only part)
  -h, --help         this text

Tools
${TOOLS.map((t) => `  ${t.id.padEnd(12)} ${t.name}${t.steps ? ' (prints what to do; nothing to write)' : ''}`).join('\n')}
`;

// ── arguments ───────────────────────────────────────────────────────────────

export function parseArgs(argv) {
  const o = { tools: null, project: null, model: null, key: null, relink: false, dryRun: false, undo: false, help: false };
  const args = [...argv];
  const value = (flag, inline) => {
    if (inline != null) return inline;
    if (!args.length || args[0].startsWith('-')) throw new Error(`${flag} needs a value`);
    return args.shift();
  };
  while (args.length) {
    const raw = args.shift();
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eq > 0 ? raw.slice(0, eq) : raw;
    const inline = eq > 0 ? raw.slice(eq + 1) : null;
    switch (flag) {
      case '--tool':
      case '--tools':
        o.tools = [...(o.tools ?? []), ...value(flag, inline).split(',').map((s) => s.trim()).filter(Boolean)];
        break;
      case '--project':
        o.project = inline ?? (args.length && !args[0].startsWith('-') ? args.shift() : '.');
        break;
      case '--model': o.model = value(flag, inline); break;
      case '--key': o.key = value(flag, inline); break;
      case '--relink': o.relink = true; break;
      case '--dry-run': o.dryRun = true; break;
      case '--undo':
      case '--uninstall': o.undo = true; break;
      case '-h':
      case '--help': o.help = true; break;
      default: throw new Error(`Unknown option: ${raw}\nRun '${CLI} init --help' for the options.`);
    }
  }
  // These two are written into YAML, TOML and env files, so only the characters
  // a real id or key has are let through (keys: api/internal/auth/key.go, base62).
  if (o.model != null && !MODEL_ID.test(o.model)) throw new Error(`${JSON.stringify(o.model)} is not a model id. Ids look like deepseek/deepseek-v4.1-flash; see ${SITE}/models`);
  if (o.key != null && !KEY_SHAPE.test(o.key)) throw new Error(NOT_A_KEY);
  return o;
}
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\/-]*$/;
const KEY_SHAPE = /^ull_[A-Za-z0-9_-]+$/;
const NOT_A_KEY = 'That does not look like a MartLLM key (ull_ followed by letters and digits).';

// ── small I/O helpers ───────────────────────────────────────────────────────

const read = (p) => {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
};
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** Write through a temp file, so a run that is cut off leaves the old file whole.
 * A symlinked dotfile is written at its target, keeping the link. */
function writeAtomic(p, text, mode) {
  let target = p;
  try {
    target = fs.realpathSync(p);
  } catch {}
  fs.mkdirSync(path.dirname(target), { recursive: true, ...(mode === 0o600 ? { mode: 0o700 } : {}) });
  let keep = mode;
  try {
    keep = mode ?? fs.statSync(target).mode & 0o777;
  } catch {}
  const tmp = `${target}.uberllm.tmp`;
  fs.writeFileSync(tmp, text, { mode: keep ?? 0o644 });
  if (keep != null) fs.chmodSync(tmp, keep);
  fs.renameSync(tmp, target);
}

/** Where p really is, following links, for a file that may not exist yet. */
function realOf(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    // A link that points nowhere has no real path; its target is not ours to create.
    try {
      if (fs.lstatSync(p).isSymbolicLink()) return null;
    } catch {}
    const up = path.dirname(p);
    if (up === p) return p;
    const dir = realOf(up);
    return dir && path.join(dir, path.basename(p));
  }
}
/** A project file that is really a link to somewhere outside the project (a
 * cloned repo could ship one) is never written. Home dotfiles may be links. */
function leavesProject(project, p) {
  if (!project || !(p + path.sep).startsWith(project + path.sep)) return false;
  const real = realOf(p);
  const root = realOf(project);
  return !real || !root || !(real + path.sep).startsWith(root + path.sep);
}
const OUTSIDE = 'is a link to a file outside the project, so it was left alone.';

/** The API host is the only place a key is ever sent. An override (local
 * development) may only be this machine. */
export function trustedBase(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Not a URL: ${url}`);
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (!((u.protocol === 'https:' && API_HOSTS.includes(u.hostname)) || local)) {
    throw new Error(`Refusing to use ${u.host}: the key is only sent to ${API_HOSTS.join(' or ')}.`);
  }
  return u.origin;
}

// ── the model to configure ──────────────────────────────────────────────────

/** Pick from the public catalog: the first listed coding model taking requests
 * now. Adult models are never picked. */
export function pickModels(catalog, wanted) {
  const byId = new Map((catalog ?? []).map((m) => [m.id, m]));
  const ok = (id) => {
    const m = byId.get(id);
    return !!m && m.available !== false && !m.nsfw;
  };
  const meta = {};
  for (const m of catalog ?? []) meta[m.id] = { context: m.context_length, output: m.max_output_tokens };
  if (wanted && catalog && !byId.has(wanted)) throw new Error(`${wanted} is not a model id on ${SITE}/models.`);
  const live = catalog ? CODING.filter(ok) : [];
  const code = wanted ?? live[0];
  if (!code) throw new Error(`Could not read the model list from ${API}. Check your connection, or pass --model <id>.`);
  const code2 = live.find((id) => id !== code);
  const cheap = (catalog ? CHEAP_CODING.filter(ok) : []).find((id) => id !== code);
  return { code, code2, cheap, meta };
}

async function loadCatalog(apiBase, fetchFn) {
  try {
    const r = await fetchFn(`${apiBase}/api/v1/public/models`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const d = await r.json();
    return Array.isArray(d?.models) ? d.models : null;
  } catch {
    return null;
  }
}

// ── the key ─────────────────────────────────────────────────────────────────

function openBrowser(url, platform) {
  const [cmd, args] = platform === 'darwin' ? ['open', [url]] : platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {}
}

/** Browser approval. Returns { key, apiBase }. */
async function deviceLink(io) {
  const post = (p, body) =>
    io.fetch(`${io.apiBase}/api/v1/cli/link/${p}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  let start;
  try {
    // The prefix is what names the key "martllm init (…)" on the keys page
    // (cliLinkInitClient in api/internal/dashapi/clilink.go).
    const r = await post('start', { client_name: `${CLI} init (${os.hostname()})`.slice(0, 64), client_platform: io.platform });
    start = r.ok ? await r.json() : null;
  } catch {}
  if (!start?.device_code) throw new Error(`Could not reach ${io.apiBase}. Check your connection and try again, or pass --key.`);

  io.log('');
  io.log('  Connect this machine to your MartLLM account: open this link, sign in, press Connect:');
  io.log('');
  io.log(`    ${start.verification_url}`);
  io.log('');
  io.log(`    Your code: ${start.link_code}`);
  io.log('');
  io.log('  Opening your browser… (waiting for you to connect, Ctrl-C to cancel)');
  openBrowser(start.verification_url, io.platform);

  const wait = io.pollMs ?? Math.max(1, Number(start.interval) || 3) * 1000;
  const until = Date.now() + (Number(start.expires_in) || 900) * 1000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, wait));
    let poll;
    try {
      const r = await post('poll', { device_code: start.device_code });
      if (!r.ok) continue; // 429 slow_down: the approval is untouched, try again
      poll = await r.json();
    } catch {
      continue;
    }
    if (poll.status === 'approved') {
      if (!poll.api_key) throw new Error('Approval succeeded but no key was returned. Please try again.');
      let apiBase = io.apiBase;
      try {
        if (poll.base_url) apiBase = trustedBase(poll.base_url);
      } catch {}
      return { key: poll.api_key, apiBase };
    }
    if (poll.status === 'denied') throw new Error('The request was denied in the browser. Nothing was changed.');
    if (poll.status === 'expired') throw new Error(`The link expired. Run '${CLI} init' again for a fresh code.`);
  }
  throw new Error('Timed out waiting for approval. Nothing was changed.');
}

/** A free check that the key is accepted (the model list, no tokens used). */
async function keyWorks(io, key) {
  try {
    const r = await io.fetch(`${trustedBase(io.apiBase)}/v1/models`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(15000),
    });
    return r.status === 401 || r.status === 403 ? false : r.ok ? true : null;
  } catch {
    return null;
  }
}

// ── what init changed, for --undo ───────────────────────────────────────────

const manifestPath = (home) => path.join(home, '.uberllm', 'init.json');
function loadManifest(home) {
  try {
    const m = JSON.parse(fs.readFileSync(manifestPath(home), 'utf8'));
    return { files: Array.isArray(m.files) ? m.files : [], keys: Array.isArray(m.keys) ? m.keys : [] };
  } catch {
    return { files: [], keys: [] };
  }
}
/** The tools that rely on a file init wrote (older entries name just one). */
const owners = (e) => (Array.isArray(e.tools) && e.tools.length ? e.tools : [e.tool]);
const saveManifest = (home, m) => writeAtomic(manifestPath(home), JSON.stringify({ version: 1, ...m }, null, 2) + '\n', 0o600);

function backup(home, file, text, stamp) {
  const dir = path.join(home, '.uberllm', 'backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dest = path.join(dir, `${stamp}-${sha(file).slice(0, 8)}-${path.basename(file)}`);
  fs.writeFileSync(dest, text, { mode: 0o600 });
  return dest;
}

// ── run ─────────────────────────────────────────────────────────────────────

export async function run(argv, overrides = {}) {
  const io = {
    home: os.homedir(),
    env: process.env,
    platform: process.platform,
    cwd: process.cwd(),
    fetch: globalThis.fetch,
    log: (s) => console.log(s),
    ...overrides,
  };
  const o = parseArgs(argv);
  if (o.help) return io.log(HELP);
  io.apiBase = trustedBase(io.env.MARTLLM_API_BASE || io.env.UBERLLM_API_BASE || API);

  let project = null;
  if (o.project != null) {
    project = path.resolve(io.cwd, o.project);
    if (!fs.existsSync(project) || !fs.statSync(project).isDirectory()) throw new Error(`No folder at ${project}.`);
    if (project === io.home) throw new Error('That is your home folder. Run this inside a project, or drop --project to set up every project.');
  }
  const ctx = { home: io.home, env: io.env, platform: io.platform, project, apiBase: io.apiBase, keyFile: keyPath(io.home, project) };

  const named = (o.tools ?? []).map((n) => {
    const t = findTool(n);
    if (!t) throw new Error(`Unknown tool: ${n}\nTools: ${TOOLS.map((x) => x.id).join(', ')}`);
    return t;
  });

  if (o.undo) return undo(io, o, ctx, named);

  const tools = named.length ? named : TOOLS.filter((t) => t.detect(ctx));
  io.log('');
  io.log(`  MartLLM init${o.dryRun ? ' (dry run: nothing will be changed)' : ''}`);
  if (!tools.length) {
    io.log('');
    io.log('  No supported coding tool was found on this machine.');
    io.log(`  Name one to set it up anyway: ${CLI} init --tool <name>   (${TOOLS.map((t) => t.id).join(', ')})`);
    io.log('');
    return;
  }
  io.log(`  Found: ${tools.map((t) => t.name).join(', ')}`);

  // Tools with no per-project setting are left out of a --project run.
  const skipped = project ? tools.filter((t) => !t.project) : [];
  const active = tools.filter((t) => !skipped.includes(t));
  const writers = active.filter((t) => !t.steps);

  let models = null;
  if (active.some((t) => t.needsModels || t.steps)) {
    const catalog = await loadCatalog(io.apiBase, io.fetch);
    try {
      models = pickModels(catalog, o.model);
    } catch (e) {
      if (writers.some((t) => t.needsModels)) throw e;
    }
  }

  // The key: --key, the saved file, the environment, then the browser. The
  // file comes before the variable because init's own shell line exports the
  // variable from the file, so an open terminal can hold an older key.
  // --relink skips both and asks the browser.
  const manifest = loadManifest(io.home);
  let key = o.key || '';
  let fromFile = false;
  if (!key && !o.relink) {
    key = (read(ctx.keyFile) ?? (project ? read(keyPath(io.home, null)) : null) ?? '').trim();
    fromFile = !!key;
    if (!key) key = (io.env.MARTLLM_API_KEY || io.env.UBERLLM_API_KEY || '').trim();
  }
  if (writers.some((t) => t.needsKey)) {
    if (!key && !o.dryRun) {
      const linked = await deviceLink(io);
      key = linked.key;
      ctx.apiBase = io.apiBase = linked.apiBase;
      io.log('  Connected.');
    }
    if (key && !KEY_SHAPE.test(key)) throw new Error(NOT_A_KEY);
    if (key && !o.dryRun) {
      const had = read(ctx.keyFile);
      if (had !== key) {
        writeAtomic(ctx.keyFile, key, 0o600);
        // A key file that was already there (the shell installer's) is not ours to remove on --undo.
        if (had == null && !manifest.keys.includes(ctx.keyFile)) manifest.keys.push(ctx.keyFile);
        saveManifest(io.home, manifest);
      }
      io.log(`  Key: ${ctx.keyFile} (only you can read it)${fromFile ? ', already saved' : ''}`);
    } else if (o.dryRun) {
      io.log(key ? `  Key: would be kept in ${ctx.keyFile}` : `  Key: you would be asked to connect in the browser; it would be saved to ${ctx.keyFile}`);
    }
  }
  Object.assign(ctx, { key: key || 'ull_your_key', keyHint: key ? `saved in ${ctx.keyFile}` : `from ${SITE}/dashboard/keys`, models });
  const mask = (s) => (key ? s.split(key).join('ull_…') : s);
  if (models && writers.some((t) => t.needsModels)) io.log(`  Model: ${models.code}`);

  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  let changed = 0;
  const leftAlone = [];
  for (const tool of active) {
    io.log('');
    io.log(`  ${tool.name}`);
    if (tool.steps) {
      io.log(`    ${tool.why ?? 'Its settings live inside the app, so here are the steps:'}`);
      tool.steps(ctx).forEach((s, i) => io.log(`    ${i + 1}. ${s}`));
      continue;
    }
    let wrote = false;
    let manual = false;
    for (const f of tool.files(ctx)) {
      let before;
      let after;
      try {
        if (leavesProject(project, f.path)) throw new Manual(`${f.path} ${OUTSIDE}`, []);
        before = read(f.path);
        after = f.apply(before);
      } catch (e) {
        if (!(e instanceof Manual)) throw e;
        manual = true;
        io.log(`    ! ${e.message}`);
        e.steps.forEach((s, i) => io.log(`      ${i + 1}. ${s}`));
        continue;
      }
      if (after === before) {
        // A file two tools share (the shell profile line of Kilo Code and Goose)
        // is kept until --undo has been run for both.
        const shared = manifest.files.find((e) => e.path === f.path);
        if (shared && !o.dryRun && !owners(shared).includes(tool.id)) {
          shared.tools = [...owners(shared), tool.id];
          saveManifest(io.home, manifest);
        }
        io.log(`    = ${f.path} (already set up)`);
        continue;
      }
      changed++;
      if (o.dryRun) {
        io.log(`    ~ would ${before == null ? 'create' : 'change'} ${f.path}`);
        const old = new Set((before ?? '').split('\n'));
        for (const l of after.split('\n')) if (l.trim() && !old.has(l)) io.log(`        + ${f.secret ? l.replace(/=.*/, '=…') : mask(l)}`);
        continue;
      }
      // Keep the first backup (the file as it was before UberLLM) while nobody
      // else has edited the file since; otherwise --undo edits our part out.
      const entry = manifest.files.find((e) => e.path === f.path);
      const saved = before != null ? backup(io.home, f.path, before, stamp) : null;
      const prev = entry ? entry.prev : (f.prev?.(before) ?? null);
      writeAtomic(f.path, after, f.secret ? 0o600 : undefined);
      const next =
        entry && sha(before ?? '') === entry.sha
          ? { ...entry, sha: sha(after) }
          : { tool: tool.id, id: f.id, path: f.path, project, existed: entry ? entry.existed : before != null, backup: saved, prev, sha: sha(after), pristine: !entry };
      next.tools = [...new Set([...(entry ? owners(entry) : []), tool.id])];
      manifest.files = [...manifest.files.filter((e) => e.path !== f.path), next];
      saveManifest(io.home, manifest);
      wrote = true;
      io.log(`    ✓ ${f.path}${saved ? `\n      backup: ${saved}` : ''}`);
    }
    if (manual) {
      leftAlone.push(tool.name);
      if (!o.dryRun) io.log(`    Not set up yet: follow the steps above, then restart ${tool.name}.`);
    } else if (wrote || !o.dryRun) io.log(`    ${tool.done(ctx)}`);
  }
  for (const t of skipped) {
    io.log('');
    io.log(`  ${t.name}: no per-project setting. Run '${CLI} init --tool ${t.id}' without --project to set it up for every project.`);
  }

  if (!o.dryRun && key && writers.length) {
    io.log('');
    const ok = await keyWorks(io, key);
    if (ok === true) io.log('  ✓ The key works.');
    else if (ok === false) io.log(`  ! The gateway did not accept the key. Make a new one with '${CLI} init --relink', or check ${SITE}/dashboard/keys`);
    else io.log(`  ! Could not check the key right now. If a tool reports an error, see ${SITE}/dashboard/keys`);
    if (active.some((t) => t.id === 'claude-code')) {
      // Claude Code reads these before apiKeyHelper, so a shell export wins.
      for (const v of ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL']) {
        if (io.env[v]) io.log(`  ! ${v} is set in your shell. Remove it (and from your shell profile) so Claude Code uses these settings.`);
      }
    }
  }
  io.log('');
  if (o.dryRun) io.log(changed ? `  ${changed} file${changed === 1 ? '' : 's'} would change. Run again without --dry-run to apply.` : '  Nothing to change.');
  else if (writers.length) {
    if (leftAlone.length) io.log(`  Done, except: ${leftAlone.join(', ')}. Follow the steps printed above for ${leftAlone.length === 1 ? 'it' : 'those'}.`);
    io.log(`  ${leftAlone.length ? 'Usage' : 'Done. Usage'} and balance: ${SITE}/dashboard/activity`);
    io.log(`  Undo any time: ${CLI} init --undo`);
  }
  io.log('');
}

// ── undo ────────────────────────────────────────────────────────────────────

async function undo(io, o, ctx, named) {
  const manifest = loadManifest(io.home);
  const asked = (id) => !named.length || named.some((t) => t.id === id);
  const mine = (e) => owners(e).some(asked) && (o.project == null || e.project === ctx.project);
  // A file another tool still relies on stays; only this tool's claim on it goes.
  const stillUsedBy = (e) => owners(e).filter((id) => !asked(id));
  const todo = manifest.files.filter((e) => mine(e) && !stillUsedBy(e).length);
  io.log('');
  io.log(`  MartLLM init --undo${o.dryRun ? ' (dry run: nothing will be changed)' : ''}`);
  if (!manifest.files.some(mine)) {
    io.log('  Nothing to undo: init has not changed any file here.');
    io.log('');
    return;
  }
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const failed = [];
  for (const e of todo) {
    const now = read(e.path);
    if (now == null) {
      io.log(`  = ${e.path} (already gone)`);
      continue;
    }
    // Untouched since init wrote it: put the original back exactly. Edited
    // since: keep the edits and take out only what init added.
    const original = e.pristine !== false && e.backup ? read(e.backup) : null;
    let text = null;
    let remove = false;
    let edited = false;
    if (leavesProject(e.project, e.path)) {
      io.log(`  ! ${e.path} ${OUTSIDE}`);
      failed.push(e);
      continue;
    }
    if (sha(now) === e.sha && (!e.existed || original != null)) {
      if (e.existed) text = original;
      else remove = true;
    } else {
      edited = true;
      const tool = findTool(e.tool);
      const file = tool?.files({ ...ctx, project: e.project, keyFile: keyPath(io.home, e.project), key: '', models: null }).find((f) => f.id === e.id);
      try {
        const r = file.remove(now, e.prev ?? {});
        if (r.empty && !e.existed) remove = true;
        else text = r.text;
      } catch (err) {
        io.log(`  ! ${e.path}: ${err.message}${e.backup ? `\n    The file from before init is at ${e.backup}` : ''}`);
        failed.push(e);
        continue;
      }
    }
    if (o.dryRun) {
      io.log(`  ~ would ${remove ? 'remove' : 'restore'} ${e.path}`);
      continue;
    }
    const saved = backup(io.home, e.path, now, stamp + '-undo');
    if (remove) fs.rmSync(e.path, { force: true });
    else writeAtomic(e.path, text);
    io.log(`  ✓ ${remove ? 'removed' : 'restored'} ${e.path}\n    copy of what was there: ${saved}`);
    // Edited since init: your edits were kept and init's part taken out. The
    // untouched original is still there to compare against.
    if (edited && e.backup && fs.existsSync(e.backup)) io.log(`    the file from before init: ${e.backup}`);
  }
  for (const e of manifest.files.filter((e) => mine(e) && stillUsedBy(e).length)) {
    io.log(`  = ${e.path} (kept: ${stillUsedBy(e).map((id) => findTool(id)?.name ?? id).join(', ')} still reads it)`);
  }
  if (o.dryRun) return io.log('');

  manifest.files = manifest.files
    .filter((e) => !todo.includes(e) || failed.includes(e))
    .map((e) => {
      const rest = stillUsedBy(e);
      return mine(e) && rest.length ? { ...e, tool: rest[0], tools: rest } : e;
    });
  // A key file goes once nothing init set up still reads it.
  const inUse = new Set(manifest.files.map((e) => keyPath(io.home, e.project)));
  for (const k of manifest.keys.filter((k) => !inUse.has(k))) {
    fs.rmSync(k, { force: true });
    io.log(`  ✓ removed the saved key ${k}`);
  }
  manifest.keys = manifest.keys.filter((k) => inUse.has(k));
  saveManifest(io.home, manifest);
  io.log('');
  io.log(`  Your tools use their own settings again on next start. To switch the key off too: ${SITE}/dashboard/keys`);
  io.log('');
}
