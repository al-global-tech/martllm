// `uberllm sell`: list unused provider credit on UberLLM from the terminal.
//
// Where the provider key goes:
//   1. to the provider itself (its documented balance endpoint, or its model
//      list), to check the key works. Nothing else is sent anywhere.
//   2. to https://api.martllm.com (formerly api.uberllm.dev), only after the seller answers "yes" (or
//      passes --yes), through the same seller API the website uses
//      (/v1/seller: docs https://martllm.com/docs/sellers).
// The key is never taken from a command-line flag (shell history), never
// printed, never written to disk and never put in a URL.
import { CLI } from './name.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { BALANCE_READERS, formatLine, sameHostOrThrow } from './balance.mjs';
import { keyPath } from './tools.mjs';

export const summary = 'List unused provider credit for sale';

const API = 'https://api.martllm.com';
const SITE = 'https://martllm.com';
const PRECISIONS = ['full', '8bit', 'below8'];

/** Providers a seller may list from: a copy of api/internal/seller/providers.json
 * (balance.test.mjs fails when the two differ). The server is the authority and
 * refuses anything else. */
export function loadProviders() {
  return JSON.parse(readFileSync(new URL('./providers.json', import.meta.url), 'utf8'));
}

const HELP = `${CLI} sell: list unused provider credit for sale on MartLLM

Usage
  ${CLI} sell [options]

It asks for your provider and key, checks the key with the provider, shows the
balance where the provider has an API for it, then (only if you say yes) lists
the models you choose on MartLLM.

Options
  --provider <id>        provider to sell from (see: ${CLI} sell --providers)
  --providers            print the providers you can sell from, then stop
  --key-env <NAME>       read the provider key from this environment variable
                         (default: you are asked, and typing is hidden)
  --models <a,b>         model ids to list (default: every model we can list)
  --discount <percent>   price as this % below list price (more than 0, under 100)
                         (default: match the lowest price buyers get now)
  --precision <p>        for open-weight models: full | 8bit | below8
  --daily-cap <usd>      stop sending buyers once this much is spent in a day
  --check-only           check the key and balance, send nothing to MartLLM
  --yes                  do not ask before sending the key to MartLLM and listing
  -h, --help             this text

Your MartLLM key is read from MARTLLM_API_KEY (or UBERLLM_API_KEY), or from the one "${CLI} init"
saved. Without either, the seller form opens in your browser with the provider
chosen, and you paste the key there.

Only list a key your provider's terms let you resell. Guides: ${SITE}/guides/sell-unused-ai-credits`;

/** Flags into an object. Unknown flags and a provider key passed as a flag are refused. */
export function parseArgs(argv) {
  const bool = new Set(['providers', 'check-only', 'yes', 'help']);
  const val = new Set(['provider', 'key-env', 'models', 'discount', 'precision', 'daily-cap']);
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if (a === '-h') a = '--help';
    if (!a.startsWith('--')) throw new Error(`Unknown argument: ${a}`);
    let [name, v] = a.slice(2).split(/=(.*)/s, 2);
    if (name === 'key' || name === 'api-key') {
      throw new Error('Do not pass the key as a flag: it would be saved in your shell history. Use --key-env <NAME>, or leave it out and you will be asked.');
    }
    if (bool.has(name)) out[name] = true;
    else if (val.has(name)) {
      if (v === undefined) v = argv[++i];
      if (v === undefined || v === '') throw new Error(`--${name} needs a value`);
      out[name] = v;
    } else throw new Error(`Unknown option: --${name}`);
  }
  if (out.discount !== undefined) {
    const d = Number(out.discount);
    if (!Number.isFinite(d) || d <= 0 || d >= 100) throw new Error('--discount must be more than 0 and under 100.');
  }
  if (out['daily-cap'] !== undefined) {
    const c = Number(out['daily-cap']);
    if (!Number.isFinite(c) || c <= 0) throw new Error('--daily-cap must be an amount above 0.');
  }
  if (out.precision !== undefined && !PRECISIONS.includes(out.precision)) {
    throw new Error(`--precision must be one of: ${PRECISIONS.join(', ')}`);
  }
  return out;
}

/** A provider by id, or by a name typed loosely ("Open Router", "deepseek"). */
export function findProvider(providers, text) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = norm(text);
  if (!want) return null;
  return (
    providers.find((p) => p.id === text.trim().toLowerCase()) ??
    providers.find((p) => norm(p.id) === want || norm(p.name) === want) ??
    (() => {
      const hits = providers.filter((p) => norm(p.name).startsWith(want) || norm(p.id).startsWith(want));
      return hits.length === 1 ? hits[0] : null;
    })()
  );
}

/** Same rule as the server (seller.checkKeyShape): null when the key can be this provider's. */
export function keyShapeError(p, key) {
  if (!p.key_prefix || key.startsWith(p.key_prefix)) return null;
  return `That key is not from ${p.name}: ${p.name} keys start with ${p.key_prefix}. Copy the key from your ${p.name} account.`;
}

/** The body of POST /v1/seller/offers/bulk for the chosen models. */
export function bulkBody(provider, key, chosen, opts) {
  return {
    endpoint_url: provider.base_url,
    api_key: key,
    ...(opts['daily-cap'] ? { daily_cap_usd: String(opts['daily-cap']) } : {}),
    ...(opts.precision && chosen.some((m) => m.open_weights) ? { precision: opts.precision } : {}),
    offers: chosen.map((m) =>
      opts.discount !== undefined
        ? { model_id: m.model_id, upstream_model: m.server_model, discount_pct: String(opts.discount) }
        : { model_id: m.model_id, upstream_model: m.server_model, match_best: true },
    ),
  };
}

/** How many models go in one listing request. The server takes at most 50
 * (seller.maxBulkOffers) and tests them one after another, up to 10 s each
 * (seller.probeTimeout), so 10 stays well inside our 180 s wait. */
export const BULK_CHUNK = 10;

/** `list` cut into runs of `size`. */
export function chunks(list, size = BULK_CHUNK) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Models from /v1/seller/discover that can be listed now, narrowed to `ids` when given. */
export function pickModels(discovered, ids) {
  const can = discovered.filter((m) => m.model_id && !m.already_listed);
  if (!ids?.length) return { chosen: can, unknown: [] };
  const want = new Set(ids);
  const chosen = can.filter((m) => want.has(m.model_id) || want.has(m.server_model));
  const got = new Set(chosen.flatMap((m) => [m.model_id, m.server_model]));
  return { chosen, unknown: ids.filter((id) => !got.has(id)) };
}

/** How far the lowest price buyers get now is below list price, in whole percent; null = no live offer. */
export function bestDiscount(m) {
  // Same blend as the seller form (web/app/seller/_lib.ts discountOf): input + 3 x output.
  const blended = (p) => Number(p.input_usd_per_mtok) + 3 * Number(p.output_usd_per_mtok);
  if (!m.reference_price || !m.cheapest_now) return null;
  const ref = blended(m.reference_price);
  const now = blended(m.cheapest_now);
  if (!(ref > 0) || !Number.isFinite(now)) return null;
  return Math.max(0, Math.floor((1 - now / ref) * 100));
}

// ---- network (the only two places a key is sent) ----

/** GET on the provider's own host with the seller's key. Redirects are refused,
 * so the key cannot follow one to another host. */
async function providerGet(provider, url, key, fetchImpl) {
  const r = await fetchImpl(sameHostOrThrow(url, provider.base_url), {
    headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  });
  let json = null;
  try {
    json = await r.json();
  } catch {
    /* not JSON */
  }
  return { status: r.status, json };
}

async function uberllm(method, path, ullKey, body, fetchImpl) {
  const r = await fetchImpl(sameHostOrThrow(`${API}/v1/seller${path}`, API), {
    method,
    headers: { authorization: `Bearer ${ullKey}`, 'content-type': 'application/json', 'user-agent': 'uberllm-cli-sell' },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(180000), // listing tests each model once
  });
  let json = null;
  try {
    json = await r.json();
  } catch {
    /* not JSON */
  }
  if (!r.ok) {
    const e = new Error(json?.error?.message || `MartLLM answered ${r.status}.`);
    e.status = r.status;
    e.code = json?.error?.code;
    throw e;
  }
  return json;
}

/** Check the key with the provider: balance where documented, else the model list
 * (the same free call the server makes, seller.ListServerModels). */
export async function checkKey(provider, key, fetchImpl = fetch) {
  const reader = BALANCE_READERS[provider.id];
  const refused = (s) => s === 401 || s === 403;
  if (reader) {
    const r = await providerGet(provider, reader.url, key, fetchImpl);
    if (refused(r.status)) return { ok: false, reason: `${provider.name} refused this key (${r.status}). Check you copied all of it.` };
    if (r.status >= 200 && r.status < 300) {
      try {
        return { ok: true, balance: reader.parse(r.json), docs: reader.docs };
      } catch {
        /* fall through to the model list: the key may still be fine */
      }
    }
  }
  const r = await providerGet(provider, `${provider.base_url.replace(/\/+$/, '')}/models`, key, fetchImpl);
  if (refused(r.status)) return { ok: false, reason: `${provider.name} refused this key (${r.status}). Check you copied all of it.` };
  if (r.status < 200 || r.status >= 300) return { ok: false, reason: `${provider.name} answered ${r.status} to the model list, so the key could not be checked. Try again in a minute.` };
  const n = Array.isArray(r.json?.data) ? r.json.data.length : null;
  return { ok: true, models: n, balanceUnreadable: reader ? 'failed' : 'no_api' };
}

// ---- terminal ----

/** One line typed without being shown (TTY), or the first line of piped input. */
function readSecret(prompt) {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) {
    return new Promise((resolve) => {
      let buf = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (c) => (buf += c));
      stdin.on('end', () => resolve(buf.split(/\r?\n/)[0].trim()));
    });
  }
  return new Promise((resolve, reject) => {
    stderr.write(prompt);
    let buf = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const done = (fn, v) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      stderr.write('\n');
      fn(v);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(resolve, buf.trim());
        if (ch === '\u0003') return done(reject, new Error('Stopped.'));
        if (ch === '\u007f' || ch === '\b') buf = buf.slice(0, -1);
        else if (ch >= ' ') buf += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

/** Open a page in the default browser. https://nodejs.org/api/child_process.html#child_processspawncommand-args-options */
function openBrowser(url) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try {
    const c = spawn(cmd, args, { stdio: 'ignore', detached: true });
    c.on('error', () => {});
    c.unref();
  } catch {
    /* the address is printed too */
  }
}

const say = (s = '') => process.stdout.write(`${s}\n`);
const usd = (v) => (Number.isFinite(Number(v)) ? `$${Number(v)}` : '');

export async function run(argv) {
  const opts = parseArgs(argv);
  if (opts.help) return say(HELP);
  const providers = loadProviders();
  if (opts.providers) {
    for (const p of providers) {
      say(`${p.id.padEnd(26)} ${p.name}${p.trusted ? '  (verified)' : ''}${BALANCE_READERS[p.id] ? '  [balance check]' : ''}`);
    }
    return;
  }
  const tty = process.stdin.isTTY && process.stderr.isTTY;

  // 1. Provider
  let provider = opts.provider ? findProvider(providers, opts.provider) : null;
  if (opts.provider && !provider) throw new Error(`"${opts.provider}" is not a provider you can sell from. See: ${CLI} sell --providers`);
  while (!provider) {
    if (!tty) throw new Error(`Say which provider: --provider <id> (see: ${CLI} sell --providers)`);
    const a = await ask('Which provider is your key from? (name, or "list"): ');
    if (a === 'list' || a === '') {
      say(providers.map((p) => p.name).join(', '));
      continue;
    }
    provider = findProvider(providers, a);
    if (!provider) say(`We do not list "${a}". Type "list" to see the providers, or ask us to add one: contact@martllm.com`);
  }
  say(`Provider: ${provider.name}${provider.trusted ? '' : '  (not verified yet: only buyers who allow unverified providers are sent to it)'}`);
  say(`Before you list, check that ${provider.name}'s terms let you resell your access or give others access. Many providers' terms do not.`);

  // 2. Key (never a flag, never echoed)
  let key;
  if (opts['key-env']) {
    key = (process.env[opts['key-env']] ?? '').trim();
    if (!key) throw new Error(`The environment variable ${opts['key-env']} is empty.`);
  } else {
    key = await readSecret(`Paste your ${provider.name} key (hidden; it is sent only to ${new URL(provider.base_url).host}): `);
    if (!key) throw new Error('No key was entered.');
  }
  const shape = keyShapeError(provider, key);
  if (shape) throw new Error(shape);

  // 3. Check with the provider
  const check = await checkKey(provider, key);
  if (!check.ok) throw new Error(check.reason);
  say(`\n${provider.name} accepted the key.`);
  if (check.balance) {
    for (const l of check.balance.lines) say(`  ${formatLine(l)}`);
    for (const n of check.balance.notes) say(`  Note: ${n}`);
    if (check.balance.usable === false) throw new Error(`${provider.name} says this key cannot be used for requests now (no credit, or not allowed), so it cannot be listed.`);
  } else {
    if (check.models !== null) say(`  It can call ${check.models} models.`);
    say(
      check.balanceUnreadable === 'no_api'
        ? `  This command has no balance check for ${provider.name} yet, so check what is left in your ${provider.name} account.`
        : `  The balance could not be read just now. Check what is left in your ${provider.name} account.`,
    );
  }
  if (opts['check-only']) return;

  // 4. UberLLM account
  const formUrl = `${SITE}/seller/new?provider=${encodeURIComponent(provider.id)}`;
  // The key `uberllm init` saved (~/.uberllm/key) is used when the variable is not set.
  const saved = keyPath(homedir(), null);
  const ullKey = (process.env.MARTLLM_API_KEY || process.env.UBERLLM_API_KEY || '').trim() || (existsSync(saved) ? readFileSync(saved, 'utf8').trim() : '');
  if (!ullKey) {
    say(`\nTo finish, the seller form opens in your browser with ${provider.name} chosen. Paste the key there.`);
    say(`  ${formUrl}`);
    say(`To list from the terminal next time, set MARTLLM_API_KEY (your key: ${SITE}/dashboard/keys) or run: ${CLI} init`);
    if (tty) openBrowser(formUrl);
    return;
  }

  // 5. Explicit yes before the key leaves for UberLLM
  if (!opts.yes) {
    if (!tty) throw new Error('Nothing was sent to MartLLM. To list without being asked, add --yes.');
    say(`\nTo list it, your ${provider.name} key is sent to MartLLM (${new URL(API).host}) over HTTPS. It is stored encrypted, used only to serve buyers sent to your offers, and erased when you remove the offers.`);
    if ((await ask('Send the key to MartLLM and look up what you can list? (yes/no): ')).toLowerCase() !== 'yes') {
      say('Nothing was sent to MartLLM.');
      return;
    }
  }
  await uberllm('POST', '/register', ullKey, {}, fetch); // answers the existing seller when there is one
  const src = { base_url: provider.base_url, api_key: key };
  const { models: discovered } = await uberllm('POST', '/discover', ullKey, src, fetch);
  const ids = opts.models ? opts.models.split(',').map((s) => s.trim()).filter(Boolean) : null;
  let { chosen, unknown } = pickModels(discovered, ids);
  if (unknown.length) throw new Error(`Not on this key, already listed, or not a model we list: ${unknown.join(', ')}`);
  if (!chosen.length) {
    const listed = discovered.filter((m) => m.already_listed).length;
    say(listed ? `All ${listed} models we can list from this key are already listed. Manage them: ${SITE}/seller` : `This key serves no model we list, so there is nothing to sell from it.`);
    return;
  }

  say(`\nModels you can list (${chosen.length}):`);
  for (const m of chosen) {
    const ref = m.reference_price ? `list price ${usd(m.reference_price.input_usd_per_mtok)} in / ${usd(m.reference_price.output_usd_per_mtok)} out per 1M tokens` : 'no list price';
    const best = bestDiscount(m);
    say(`  ${m.model_id}  (${ref}${best === null ? '; no seller yet' : `; buyers now get ${best}% below list`})`);
  }
  if (!ids && !opts.yes) {
    const a = await ask('List all of them? Press Enter for all, or type the model ids to list, separated by commas: ');
    if (a) {
      const picked = pickModels(chosen, a.split(',').map((s) => s.trim()).filter(Boolean));
      if (picked.unknown.length) throw new Error(`Not in the list above: ${picked.unknown.join(', ')}`);
      chosen = picked.chosen;
    }
  }
  if (opts.discount === undefined && !opts.yes) {
    const a = await ask('Your price: press Enter to match the lowest price buyers get now, or type a % below list price (for example 30): ');
    if (a) opts.discount = parseArgs(['--discount', a.replace(/%$/, '')]).discount;
  }
  if (chosen.some((m) => m.open_weights) && !opts.precision) {
    if (opts.yes || !tty) throw new Error(`Some of these are open-weight models: say how your provider runs them with --precision ${PRECISIONS.join(' | ')}`);
    const a = await ask('Some are open-weight models. How does your provider run them? full (16-bit), 8bit, or below8: ');
    opts.precision = parseArgs(['--precision', a]).precision;
  }
  const price = opts.discount !== undefined ? `${Number(opts.discount)}% below list price` : 'matching the lowest price buyers get now';
  if (!opts.yes) {
    say(`\nAbout to list ${chosen.length} model${chosen.length === 1 ? '' : 's'} from ${provider.name}, ${price}. Each is tested with one small request on your key.`);
    if ((await ask('List them? (yes/no): ')).toLowerCase() !== 'yes') {
      say('Nothing was listed. MartLLM kept no copy of the key.');
      return;
    }
  }

  // 6. List through the same API the seller form uses
  // A few models per request: what was listed before a failure is still reported.
  const results = [];
  let failed = null;
  const parts = chunks(chosen);
  for (const part of parts) {
    try {
      const r = await uberllm('POST', '/offers/bulk', ullKey, bulkBody(provider, key, part, opts), fetch);
      results.push(...r.results);
    } catch (e) {
      failed = e;
      break;
    }
    if (parts.length > 1) say(`  checked ${results.length} of ${chosen.length}`);
  }
  const ok = results.filter((r) => r.offer);
  say(`\nListed ${ok.length} of ${chosen.length}.`);
  for (const r of results) say(`  ${r.offer ? 'listed  ' : 'left out'} ${r.model_id}${r.error ? `: ${r.error}` : ''}`);
  if (failed) {
    const slow = failed.name === 'TimeoutError' || failed.name === 'AbortError';
    say(`\nStopped after ${results.length} of ${chosen.length}: ${slow ? 'MartLLM took too long to answer' : failed.message}`);
    if (slow) say(`Some of the models in that request may have been listed anyway. See your offers: ${SITE}/seller`);
    say('Run the command again to list the rest. Models already listed are skipped.');
    process.exitCode = 1;
  }
  if (ok.length) {
    say('\nWhat happens next: we check each offer serves the model it lists, and a person on our team approves it. We email you when it is live.');
    say(`Say where your earnings go: ${SITE}/seller/payouts`);
    say(`Your offers: ${SITE}/seller`);
  } else process.exitCode = 1;
}
