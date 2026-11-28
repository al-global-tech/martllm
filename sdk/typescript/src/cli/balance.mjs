// Remaining balance of a seller's provider key, read from the provider's own
// official API. Only providers whose docs publish such an endpoint are here;
// for every other provider `uberllm sell` checks the key with the provider's
// model list and tells the seller where the balance is not readable.
//
// Each parser takes the documented JSON and answers
//   { lines: [{ label, value, unit }], usable?: boolean, notes: string[] }
// and throws when the answer is not in the documented form (we never guess a
// number). Sample responses from each doc page are in balance.test.mjs.

const num = (v) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const need = (ok) => {
  if (!ok) throw new Error('unexpected_balance_response');
};

export const BALANCE_READERS = {
  // https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key
  // GET /api/v1/key works with the key that serves requests. The account's
  // credit (GET /api/v1/credits) needs a management key, which cannot serve
  // requests, so it is not read here:
  // https://openrouter.ai/docs/api/api-reference/credits/get-remaining-credits
  openrouter: {
    url: 'https://openrouter.ai/api/v1/key',
    docs: 'https://openrouter.ai/docs/api/api-reference/api-keys/get-current-key',
    parse(j) {
      const d = j?.data;
      need(d && typeof d === 'object');
      const lines = [];
      const notes = [];
      let usable;
      if (d.is_management_key || d.is_provisioning_key) {
        usable = false;
        notes.push('This is a management key. It cannot serve requests, so it cannot be listed. Create a normal API key.');
      }
      // effective_budget is the budget that blocks requests first; limit_remaining is the key's own limit.
      const eff = num(d.effective_budget?.remaining_usd);
      const own = num(d.limit_remaining);
      const left = eff ?? own;
      if (left !== null) {
        lines.push({ label: 'Left before this key is refused', value: left, unit: 'USD' });
        if (left <= 0) usable = false;
      } else {
        notes.push('This key has no spending limit. OpenRouter shows the account credit only to a management key, so check it on your OpenRouter credits page. Set a limit on the key before you list it.');
      }
      const limit = num(d.effective_budget?.limit_usd) ?? num(d.limit);
      if (limit !== null) lines.push({ label: 'Limit', value: limit, unit: 'USD' });
      const used = num(d.usage);
      if (used !== null) lines.push({ label: 'Used by this key so far', value: used, unit: 'USD' });
      if (d.is_free_tier === true) {
        usable = false;
        notes.push('OpenRouter marks this as a free-tier key. Free and trial keys cannot be listed.');
      }
      if (d.expires_at) notes.push(`This key expires on ${String(d.expires_at).slice(0, 10)}.`);
      need(left !== null || used !== null); // an answer with neither is not the documented one
      return { lines, usable, notes };
    },
  },

  // https://api-docs.deepseek.com/api/get-user-balance
  deepseek: {
    url: 'https://api.deepseek.com/user/balance',
    docs: 'https://api-docs.deepseek.com/api/get-user-balance',
    parse(j) {
      need(j && Array.isArray(j.balance_infos));
      const lines = [];
      for (const b of j.balance_infos) {
        const total = num(b?.total_balance);
        need(total !== null && typeof b.currency === 'string');
        lines.push({ label: 'Balance', value: total, unit: b.currency });
        const topped = num(b.topped_up_balance);
        if (topped !== null) lines.push({ label: 'of which paid in', value: topped, unit: b.currency });
        const granted = num(b.granted_balance);
        if (granted) lines.push({ label: 'of which granted (free) credit', value: granted, unit: b.currency });
      }
      const notes = [];
      if (lines.some((l) => l.label.startsWith('of which granted'))) notes.push('Granted (free) credit cannot be sold. List only what you paid for.');
      return { lines, usable: typeof j.is_available === 'boolean' ? j.is_available : undefined, notes };
    },
  },

  // https://platform.kimi.ai/docs/api/balance (platform.moonshot.ai redirects there)
  'moonshot-ai-kimi': {
    url: 'https://api.moonshot.ai/v1/users/me/balance',
    docs: 'https://platform.kimi.ai/docs/api/balance',
    parse(j) {
      const d = j?.data;
      const available = num(d?.available_balance);
      need(d && available !== null);
      const lines = [{ label: 'Available balance', value: available, unit: 'USD' }];
      const cash = num(d.cash_balance);
      if (cash !== null) lines.push({ label: 'of which cash', value: cash, unit: 'USD' });
      const voucher = num(d.voucher_balance);
      const notes = [];
      if (voucher) {
        lines.push({ label: 'of which vouchers', value: voucher, unit: 'USD' });
        notes.push('Voucher credit is free credit and cannot be sold. List only what you paid for.');
      }
      return { lines, usable: available > 0, notes };
    },
  },

  // https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits
  'venice-ai': {
    url: 'https://api.venice.ai/api/v1/api_keys/rate_limits',
    docs: 'https://docs.venice.ai/api-reference/endpoint/api_keys/rate_limits',
    parse(j) {
      const d = j?.data;
      need(d && d.balances && typeof d.balances === 'object');
      const lines = [];
      const usd = num(d.balances.USD);
      if (usd !== null) lines.push({ label: 'USD balance', value: usd, unit: 'USD' });
      const bundled = num(d.balances.BUNDLED_CREDITS);
      if (bundled) lines.push({ label: 'Credits bundled with your plan', value: bundled, unit: 'USD' });
      const diem = num(d.balances.DIEM);
      if (diem !== null) lines.push({ label: 'Diem balance', value: diem, unit: 'DIEM' });
      need(lines.length > 0);
      const notes = [];
      if (d.keyExpiration) notes.push(`This key expires on ${String(d.keyExpiration).slice(0, 10)}.`);
      return { lines, usable: typeof d.accessPermitted === 'boolean' ? d.accessPermitted : undefined, notes };
    },
  },

  // https://docs.ollama.com/api/balance
  'ollama-cloud': {
    url: 'https://ollama.com/api/balance',
    docs: 'https://docs.ollama.com/api/balance',
    parse(j) {
      need(j && typeof j === 'object' && (j.included || j.purchased));
      const lines = [];
      const notes = [];
      const bought = num(j.purchased?.balance_usd);
      if (bought !== null) lines.push({ label: 'Purchased credit', value: bought, unit: 'USD' });
      const inc = j.included ?? {};
      const incLeft = num(inc.balance_usd);
      if (incLeft !== null) {
        lines.push({ label: 'Left in your plan this period', value: incLeft, unit: 'USD' });
        if (inc.period?.until) notes.push(`Your plan's credit resets on ${String(inc.period.until).slice(0, 10)}.`);
      }
      // Older plans report a share left, not dollars.
      for (const [k, label] of [['session', 'Left in this session'], ['weekly', 'Left this week']]) {
        const pct = num(inc[k]?.remaining_percent);
        if (pct !== null) lines.push({ label, value: pct, unit: '%' });
      }
      need(lines.length > 0);
      return { lines, notes };
    },
  },

  // https://apidocs.mor.org/api-reference/billing/balance
  morpheus: {
    url: 'https://api.mor.org/api/v1/billing/balance',
    docs: 'https://apidocs.mor.org/api-reference/billing/balance',
    parse(j) {
      const total = num(j?.total_available);
      need(total !== null);
      const unit = typeof j.currency === 'string' ? j.currency : 'USD';
      const lines = [{ label: 'Available now', value: total, unit }];
      const paid = num(j.paid?.available);
      if (paid !== null) lines.push({ label: 'of which paid credit', value: paid, unit });
      const stake = num(j.staking?.available);
      if (stake !== null) lines.push({ label: "of which today's staking credit", value: stake, unit });
      return { lines, usable: total > 0, notes: [] };
    },
  },
};

/** "74.50 USD", "12 %". */
export function formatLine(l) {
  const v = l.unit === '%' ? String(l.value) : l.value.toFixed(2);
  return `${l.label}: ${v} ${l.unit}`;
}

/** The address a key may be sent to: https, and the same host as `allowed`.
 * Throws otherwise, so a typo or a redirect can never carry a key elsewhere. */
export function sameHostOrThrow(url, allowed) {
  const u = new URL(url);
  const a = new URL(allowed);
  if (u.protocol !== 'https:' || u.host !== a.host) throw new Error(`refused: ${u.host} is not ${a.host}`);
  return u.toString();
}
