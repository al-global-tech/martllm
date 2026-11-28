// Minimal, dependency-free MartLLM client (formerly UberLLM). For full features use
// the OpenAI SDK with baseURL "https://api.martllm.com/v1"; this wrapper is a tiny
// convenience. Plain JavaScript on purpose: Node refuses to run TypeScript from
// node_modules, so the published package ships this file plus index.d.ts and needs no build.
export const MARTLLM_BASE_URL = 'https://api.martllm.com/v1';
/** Old name, kept so existing imports work. api.uberllm.dev serves the same API. */
export const UBERLLM_BASE_URL = MARTLLM_BASE_URL;

export class MartLLM {
  #apiKey;
  #baseUrl;
  constructor(opts = {}) {
    this.#apiKey = opts.apiKey ?? process.env.MARTLLM_API_KEY ?? process.env.UBERLLM_API_KEY ?? '';
    this.#baseUrl = opts.baseUrl ?? MARTLLM_BASE_URL;
    if (!this.#apiKey) throw new Error('MartLLM: set MARTLLM_API_KEY (or UBERLLM_API_KEY) or pass apiKey');
  }

  /** Full OpenAI-shaped chat completion. */
  async completions(body) {
    const r = await fetch(`${this.#baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.#apiKey}`, 'user-agent': 'martllm-js/0.2.1' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`MartLLM ${r.status}: ${await r.text()}`);
    return r.json();
  }

  /** Convenience: one prompt → the assistant's text. */
  async chat(model, prompt, opts = {}) {
    const res = await this.completions({ model, messages: [{ role: 'user', content: prompt }], ...opts });
    return res.choices?.[0]?.message?.content ?? '';
  }

  /** List available models. */
  async models() {
    const r = await fetch(`${this.#baseUrl}/models`, { headers: { authorization: `Bearer ${this.#apiKey}`, 'user-agent': 'martllm-js/0.2.1' } });
    if (!r.ok) throw new Error(`MartLLM ${r.status}: ${await r.text()}`);
    return r.json();
  }
}

/** Old name, kept so existing imports work. */
export const UberLLM = MartLLM;
