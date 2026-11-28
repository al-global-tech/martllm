export declare const MARTLLM_BASE_URL: 'https://api.martllm.com/v1';
/** Old name, same value. */
export declare const UBERLLM_BASE_URL: 'https://api.martllm.com/v1';

export interface Message { role: 'system' | 'user' | 'assistant'; content: string }
export interface ChatOptions { temperature?: number; max_tokens?: number; stream?: false }

export declare class MartLLM {
  constructor(opts?: { apiKey?: string; baseUrl?: string });
  /** Full OpenAI-shaped chat completion. */
  completions(body: { model: string; messages: Message[] } & ChatOptions): Promise<any>;
  /** Convenience: one prompt → the assistant's text. */
  chat(model: string, prompt: string, opts?: ChatOptions): Promise<string>;
  /** List available models. */
  models(): Promise<any>;
}

/** Old name, kept so existing imports work. */
export declare const UberLLM: typeof MartLLM;
export type UberLLM = MartLLM;
