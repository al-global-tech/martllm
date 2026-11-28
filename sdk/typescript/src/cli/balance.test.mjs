// node sdk/typescript/src/cli/balance.test.mjs
// Balance parsers against the sample responses printed on each provider's own
// doc page (URL above each sample, copied 2026-11-13), the key's host guard,
// and the `uberllm sell` request bodies. No network.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { BALANCE_READERS, formatLine, sameHostOrThrow } from './balance.mjs';
import { BULK_CHUNK, bestDiscount, bulkBody, checkKey, chunks, findProvider, keyShapeError, loadProviders, parseArgs, pickModels } from './sell.mjs';

const providers = loadProviders();
const byId = Object.fromEntries(providers.map((p) => [p.id, p]));
const text = (b) => b.lines.map(formatLine);

// The copy shipped in the package is the server's list, byte for byte.
const goList = new URL('../../../../api/internal/seller/providers.json', import.meta.url);
if (existsSync(goList)) {
  assert.equal(readFileSync(new URL('./providers.json', import.meta.url), 'utf8'), readFileSync(goList, 'utf8'), 'providers.json differs from api/internal/seller/providers.json: copy it again');
}

// Every reader belongs to a listed provider and calls that provider's own host over https.
for (const [id, r] of Object.entries(BALANCE_READERS)) {
  assert.ok(byId[id], `${id}: not a listed provider`);
  assert.doesNotThrow(() => sameHostOrThrow(r.url, byId[id].base_url), `${id}: balance address is on another host`);
  assert.match(r.docs, /^https:\/\//);
  for (const bad of [null, {}, { data: {} }, { data: null }, [], 'x']) assert.throws(() => r.parse(bad), /unexpected_balance_response/, `${id}: accepts ${JSON.stringify(bad)}`);
}

// https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key (200 example)
const openrouter = {
  data: {
    allowed_data_regions: ['global', 'europe', 'us'],
    budgets: [{ budget_id: null, guardrail_id: '0df9e665-d932-5740-b2c7-b52af166bc11', include_byok: false, limit_usd: 50, remaining_usd: 17.5, reset_interval: 'weekly', resets_at: '2026-10-12T00:00:00.000Z', scope: 'member', spend_usd: 32.5 }],
    byok_usage: 17.38,
    byok_usage_daily: 17.38,
    byok_usage_monthly: 17.38,
    byok_usage_weekly: 17.38,
    creator_user_id: 'user_2dHFtVWx2n56w6HkM0000000000',
    effective_budget: { budget_id: null, guardrail_id: '0df9e665-d932-5740-b2c7-b52af166bc11', include_byok: false, limit_usd: 50, remaining_usd: 17.5, reset_interval: 'weekly', resets_at: '2026-10-12T00:00:00.000Z', scope: 'member', spend_usd: 32.5 },
    expires_at: '2027-12-31T23:59:59Z',
    free_model_daily_requests: { limit: 50, remaining: 38, used: 12 },
    include_byok_in_limit: false,
    is_free_tier: false,
    is_management_key: false,
    is_provisioning_key: false,
    label: 'sk-or-v1-au7...890',
    limit: 100,
    limit_remaining: 74.5,
    limit_reset: 'monthly',
    organization_id: null,
    rate_limit: { interval: '1h', note: 'This field is deprecated and safe to ignore.', requests: 1000 },
    usage: 25.5,
    usage_daily: 25.5,
    usage_monthly: 25.5,
    usage_weekly: 25.5,
    workspace_id: '0df9e665-d932-5740-b2c7-b52af166bc11',
  },
};
{
  const b = BALANCE_READERS.openrouter.parse(openrouter);
  // The budget that blocks first (17.50 of 50), not the key's own looser limit (74.50 of 100).
  assert.deepEqual(text(b), ['Left before this key is refused: 17.50 USD', 'Limit: 50.00 USD', 'Used by this key so far: 25.50 USD']);
  assert.equal(b.usable, undefined);
  assert.deepEqual(b.notes, ['This key expires on 2027-12-31.']);
  // No budget: the key's own limit.
  const own = BALANCE_READERS.openrouter.parse({ data: { ...openrouter.data, budgets: [], effective_budget: null, expires_at: null } });
  assert.deepEqual(text(own).slice(0, 2), ['Left before this key is refused: 74.50 USD', 'Limit: 100.00 USD']);
  // No limit at all: no number is invented; the seller is told where to look.
  const open = BALANCE_READERS.openrouter.parse({ data: { ...openrouter.data, effective_budget: null, limit: null, limit_remaining: null } });
  assert.ok(!open.lines.some((l) => l.label.startsWith('Left')));
  assert.match(open.notes[0], /no spending limit/);
  // Spent, management and free-tier keys.
  assert.equal(BALANCE_READERS.openrouter.parse({ data: { ...openrouter.data, effective_budget: { limit_usd: 50, remaining_usd: 0 } } }).usable, false);
  assert.equal(BALANCE_READERS.openrouter.parse({ data: { ...openrouter.data, is_management_key: true } }).usable, false);
  const free = BALANCE_READERS.openrouter.parse({ data: { ...openrouter.data, is_free_tier: true } });
  assert.match(free.notes.join(' '), /free-tier/);
  assert.equal(free.usable, false, 'a free-tier key stops before UberLLM');
}

// https://api-docs.deepseek.com/api/get-user-balance (200 example)
const deepseek = { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] };
{
  const b = BALANCE_READERS.deepseek.parse(deepseek);
  assert.deepEqual(text(b), ['Balance: 110.00 CNY', 'of which paid in: 100.00 CNY', 'of which granted (free) credit: 10.00 CNY']);
  assert.equal(b.usable, true);
  assert.match(b.notes[0], /cannot be sold/);
  const usd = BALANCE_READERS.deepseek.parse({ is_available: false, balance_infos: [{ currency: 'USD', total_balance: '0.00', granted_balance: '0.00', topped_up_balance: '0.00' }] });
  assert.deepEqual(text(usd), ['Balance: 0.00 USD', 'of which paid in: 0.00 USD']);
  assert.equal(usd.usable, false);
  assert.deepEqual(usd.notes, []);
}

// https://platform.kimi.ai/docs/api/balance (Response Example)
const moonshot = { code: 0, data: { available_balance: 49.58894, voucher_balance: 46.58893, cash_balance: 3.00001 }, scode: '0x0', status: true };
{
  const b = BALANCE_READERS['moonshot-ai-kimi'].parse(moonshot);
  assert.deepEqual(text(b), ['Available balance: 49.59 USD', 'of which cash: 3.00 USD', 'of which vouchers: 46.59 USD']);
  assert.equal(b.usable, true);
  // "When it is less than or equal to 0, the user cannot call the inference API."
  assert.equal(BALANCE_READERS['moonshot-ai-kimi'].parse({ code: 0, data: { available_balance: 0, voucher_balance: 0, cash_balance: -1.2 } }).usable, false);
}

// https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits (per-field examples of the 200 schema)
const venice = {
  data: {
    accessPermitted: true,
    apiTier: { id: 'paid', isCharged: true },
    balances: { USD: 50.23, DIEM: 100.023, BUNDLED_CREDITS: 25 },
    keyExpiration: '2025-06-01T00:00:00.000Z',
    nextEpochBegins: '2025-05-07T00:00:00.000Z',
    rateLimits: [{ apiModelId: 'zai-org-glm-5-1', rateLimits: [{ amount: 100, type: 'RPM' }] }],
  },
};
{
  const b = BALANCE_READERS['venice-ai'].parse(venice);
  assert.deepEqual(text(b), ['USD balance: 50.23 USD', 'Credits bundled with your plan: 25.00 USD', 'Diem balance: 100.02 DIEM']);
  assert.equal(b.usable, true);
  assert.deepEqual(b.notes, ['This key expires on 2025-06-01.']);
  assert.equal(BALANCE_READERS['venice-ai'].parse({ data: { accessPermitted: false, balances: { USD: 0, DIEM: 0, BUNDLED_CREDITS: 0 }, keyExpiration: null } }).usable, false);
}

// https://docs.ollama.com/api/balance (Response, then "Legacy plans")
const ollama = { included: { balance_usd: 72.5, allowance_usd: 100, period: { from: '2026-09-15T09:30:00Z', until: '2026-10-15T09:30:00Z' } }, purchased: { balance_usd: 25 } };
const ollamaLegacy = { included: { session: { remaining_percent: 75, resets_at: '2026-10-01T07:00:00Z' }, weekly: { remaining_percent: 40, resets_at: '2026-10-05T00:00:00Z' } }, purchased: { balance_usd: 25 } };
{
  const b = BALANCE_READERS['ollama-cloud'].parse(ollama);
  assert.deepEqual(text(b), ['Purchased credit: 25.00 USD', 'Left in your plan this period: 72.50 USD']);
  assert.deepEqual(b.notes, ["Your plan's credit resets on 2026-10-15."]);
  assert.deepEqual(text(BALANCE_READERS['ollama-cloud'].parse(ollamaLegacy)), ['Purchased credit: 25.00 USD', 'Left in this session: 75 %', 'Left this week: 40 %']);
}

// https://apidocs.mor.org/api-reference/billing/balance (Success)
const morpheus = { paid: { posted_balance: '25.00', pending_holds: '-0.12', available: '24.88' }, staking: { daily_amount: '5.00', refresh_date: '2026-05-22', available: '3.47' }, total_available: '28.35', is_staker: true, allow_overage: false, currency: 'USD' };
{
  const b = BALANCE_READERS.morpheus.parse(morpheus);
  assert.deepEqual(text(b), ['Available now: 28.35 USD', 'of which paid credit: 24.88 USD', "of which today's staking credit: 3.47 USD"]);
  assert.equal(b.usable, true);
}

// A key goes only to the provider's own host, over https.
assert.throws(() => sameHostOrThrow('https://openrouter.ai.evil.example/api/v1/key', byId.openrouter.base_url), /refused/);
assert.throws(() => sameHostOrThrow('http://openrouter.ai/api/v1/key', byId.openrouter.base_url), /refused/);
assert.throws(() => sameHostOrThrow('https://api.uberllm.dev.evil.example/v1/seller/discover', 'https://api.uberllm.dev'), /refused/);

// checkKey: one call, to the provider, with the key in the header only; redirects refused.
{
  const KEY = 'sk-or-v1-test-not-a-real-key';
  const calls = [];
  const fake = (status, json) => async (url, init) => {
    calls.push({ url, init });
    return { status, ok: status < 300, json: async () => json };
  };
  const ok = await checkKey(byId.openrouter, KEY, fake(200, openrouter));
  assert.equal(ok.ok, true);
  assert.equal(ok.balance.lines[0].value, 17.5);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).host, 'openrouter.ai');
  assert.ok(!calls[0].url.includes(KEY), 'key in a URL');
  assert.equal(calls[0].init.headers.authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.method, undefined, 'only GET');

  const refused = await checkKey(byId.openrouter, KEY, fake(401, { error: { message: 'no' } }));
  assert.equal(refused.ok, false);
  assert.ok(!refused.reason.includes(KEY));

  // No balance API (Together AI): the model list, on the provider's base URL.
  calls.length = 0;
  const tg = await checkKey(byId['together-ai'], 'tg-test', fake(200, { data: [{ id: 'a' }, { id: 'b' }] }));
  assert.deepEqual({ ok: tg.ok, models: tg.models, why: tg.balanceUnreadable }, { ok: true, models: 2, why: 'no_api' });
  assert.equal(calls[0].url, 'https://api.together.xyz/v1/models');

  // A balance answer in another form: no number is shown, the model list decides.
  calls.length = 0;
  const odd = await checkKey(byId.deepseek, 'sk-test', fake(200, { data: [{ id: 'deepseek-chat' }] }));
  assert.deepEqual({ ok: odd.ok, balance: odd.balance, why: odd.balanceUnreadable }, { ok: true, balance: undefined, why: 'failed' });
  assert.deepEqual(calls.map((c) => c.url), ['https://api.deepseek.com/user/balance', 'https://api.deepseek.com/v1/models']);
}

// Flags: a key is never accepted as a flag; pricing is checked like the seller form.
assert.throws(() => parseArgs(['--key', 'sk-x']), /shell history/);
assert.throws(() => parseArgs(['--api-key=sk-x']), /shell history/);
assert.throws(() => parseArgs(['--discount', '100']), /under 100/);
assert.throws(() => parseArgs(['--discount', '0']), /more than 0/);
assert.throws(() => parseArgs(['--precision', '4bit']), /one of/);
assert.throws(() => parseArgs(['--nope']), /Unknown option/);
assert.deepEqual(parseArgs(['--provider=deepseek', '--discount', '30', '--yes']), { provider: 'deepseek', discount: '30', yes: true });

assert.equal(findProvider(providers, 'Open Router').id, 'openrouter');
assert.equal(findProvider(providers, 'deepseek').id, 'deepseek');
assert.equal(findProvider(providers, 'z-ai').id, 'z-ai'); // exact id wins over "Z.ai Coding"
assert.equal(findProvider(providers, 'openai'), null); // frontier labs are not on the list
assert.equal(findProvider(providers, 'jatevo').id, 'jatevo');
assert.equal(keyShapeError(byId.openrouter, 'sk-or-v1-abc'), null);
assert.match(keyShapeError(byId.groq, 'sk-abc'), /start with gsk_/);
assert.equal(keyShapeError(byId.deepseek, 'anything'), null);

// Discover → what gets listed.
const discovered = [
  { server_model: 'deepseek-chat', model_id: 'deepseek/deepseek-v3.2', reference_price: { input_usd_per_mtok: '1', output_usd_per_mtok: '2' }, cheapest_now: { input_usd_per_mtok: '0.5', output_usd_per_mtok: '1' }, already_listed: false },
  { server_model: 'open-model', model_id: 'meta-llama/llama-3.3-70b-instruct', already_listed: false, open_weights: true },
  { server_model: 'mine-already', model_id: 'x/already', already_listed: true },
  { server_model: 'not-in-catalog', already_listed: false },
];
assert.deepEqual(pickModels(discovered).chosen.map((m) => m.server_model), ['deepseek-chat', 'open-model']);
assert.deepEqual(pickModels(discovered, ['deepseek/deepseek-v3.2', 'x/already', 'nope']), { chosen: [discovered[0]], unknown: ['x/already', 'nope'] });
assert.equal(bestDiscount(discovered[0]), 50);
assert.equal(bestDiscount(discovered[1]), null);

const match = bulkBody(byId.deepseek, 'sk-test', [discovered[0]], {});
assert.deepEqual(match, { endpoint_url: 'https://api.deepseek.com/v1', api_key: 'sk-test', offers: [{ model_id: 'deepseek/deepseek-v3.2', upstream_model: 'deepseek-chat', match_best: true }] });
const flat = bulkBody(byId.deepseek, 'sk-test', discovered.slice(0, 2), { discount: '30', precision: 'full', 'daily-cap': '20' });
assert.deepEqual(flat.offers[1], { model_id: 'meta-llama/llama-3.3-70b-instruct', upstream_model: 'open-model', discount_pct: '30' });
assert.equal(flat.precision, 'full');
assert.equal(flat.daily_cap_usd, '20');
assert.equal(bulkBody(byId.deepseek, 'k', [discovered[0]], { precision: 'full' }).precision, undefined); // no open-weight model chosen

// A big key is listed a few models per request: the server refuses more than 50
// in one (seller.maxBulkOffers) and tests them one at a time.
{
  const many = Array.from({ length: 120 }, (_, i) => ({ model_id: `x/m${i}`, server_model: `m${i}`, open_weights: i === 119 }));
  const bodies = chunks(many).map((part) => bulkBody(byId.openrouter, 'k', part, { precision: 'full' }));
  assert.ok(BULK_CHUNK <= 10 && bodies.every((b) => b.offers.length <= BULK_CHUNK));
  assert.deepEqual(bodies.flatMap((b) => b.offers.map((o) => o.model_id)), many.map((m) => m.model_id));
  assert.deepEqual(bodies.map((b) => b.precision), [...Array(11).fill(undefined), 'full']); // only where an open-weight model is
  assert.deepEqual(chunks([]), []);
}

console.log(`balance ok (${Object.keys(BALANCE_READERS).length} providers with a balance API, ${providers.length} listed)`);
