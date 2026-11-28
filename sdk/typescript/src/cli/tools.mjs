// What `martllm init` knows about each coding tool: how to spot it, which file
// it reads, and a pure text -> text function that adds (or removes) UberLLM.
// Nothing here touches the disk except detect(); init.mjs does the I/O, so the
// writers are tested as plain functions and against temp HOME folders.
//
// Every config fact was read from the tool's own docs (URL on each tool) or, for
// tools that already have a page on uberllm.dev, from that page's verified notes
// (docs/<tool>.md, web/lib/setup-guides.ts). A tool with no documented config
// file gets printed steps, never a guessed write.
import { CLI } from './name.mjs';
import fs from 'node:fs';
import path from 'node:path';

export const SITE = 'https://martllm.com';

// Coding models, best first. Same lists as CODING / CHEAP_CODING in
// web/lib/setup-guides.ts (init.test.mjs fails if they drift). init picks the
// first one the live catalog says is taking requests.
export const CODING = [
  'moonshotai/kimi-k3',
  'deepseek/deepseek-v4.1-flash',
  'z-ai/glm-5.3',
  'anthropic/claude-sonnet-5.5',
  'qwen/qwen3-coder',
  'openai/gpt-5.5',
  'anthropic/claude-opus-5.5',
  'deepseek/deepseek-v4-pro',
  'minimax/minimax-m3',
];
export const CHEAP_CODING = [
  'deepseek/deepseek-v4.1-flash',
  'z-ai/glm-5.3',
  'qwen/qwen3-coder',
  'deepseek/deepseek-v3.2',
  'openai/gpt-oss-120b',
  'moonshotai/kimi-k2-thinking',
];

/** Thrown by a writer that will not touch a file; init prints the steps. */
export class Manual extends Error {
  constructor(reason, steps) {
    super(reason);
    this.steps = steps;
  }
}

// ── text helpers ────────────────────────────────────────────────────────────

const BEGIN = '# >>> uberllm init >>>';
const END = '# <<< uberllm init <<<';
const WAS = '# uberllm-init-was: ';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const obj = (v) => (isObj(v) ? v : {});
const lines = (text) => (text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []);

/** Trim blank lines at both ends and finish with exactly one newline. */
function tidy(ls) {
  const out = [...ls];
  while (out.length && out[0].trim() === '') out.shift();
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out.length ? out.join('\n') + '\n' : '';
}

/** Drop every marked block (markers may be indented). */
export function stripBlocks(text) {
  const out = [];
  let inside = false;
  for (const l of lines(text)) {
    const t = l.trim();
    if (t === BEGIN) inside = true;
    else if (t === END) inside = false;
    else if (!inside) out.push(l);
  }
  return tidy(out);
}

const block = (body, indent = '') => [BEGIN, ...body, END].map((l) => indent + l);

/** Comment out the lines `match` hits inside `region` so undo can put them back. */
function setAside(ls, match, end = ls.length) {
  return ls.map((l, i) => (i < end && match.test(l) ? WAS + l : l));
}
const putBack = (text) => lines(text).map((l) => (l.startsWith(WAS) ? l.slice(WAS.length) : l)).join('\n');

/** JSON with comments and trailing commas (opencode.jsonc, kilo.jsonc). */
export function parseJsonc(text) {
  let out = '';
  let hadComments = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      hadComments = true;
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      hadComments = true;
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i++;
    } else if (c === ',') {
      // A comma followed only by white space and a closer is a trailing comma.
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] !== '}' && text[j] !== ']') out += c;
    } else out += c;
  }
  return { value: JSON.parse(out), hadComments };
}

const json = (v) => JSON.stringify(v, null, 2) + '\n';

/** Read a JSON(C) config we are about to merge into; refuse what we would damage. */
function readConfig(text, file, steps) {
  if (text == null || text.trim() === '') return {};
  let parsed;
  try {
    parsed = parseJsonc(text);
  } catch {
    throw new Manual(`${file} is not valid JSON, so it was left alone.`, steps);
  }
  if (parsed.hadComments) throw new Manual(`${file} has comments that a rewrite would lose, so it was left alone.`, steps);
  if (!isObj(parsed.value)) throw new Manual(`${file} is not a JSON object, so it was left alone.`, steps);
  return parsed.value;
}

// ── where things live ───────────────────────────────────────────────────────

/** POSIX cksum, so a project key file gets the same name the shell installer
 * (web/lib/install-script.ts key_path) gives it. */
export function cksum(str) {
  const buf = Buffer.from(str);
  const step = (crc, b) => {
    let c = (((crc >>> 24) ^ b) & 0xff) << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1;
    return ((crc << 8) ^ c) >>> 0;
  };
  let crc = 0;
  for (const b of buf) crc = step(crc, b);
  for (let n = buf.length; n > 0; n = Math.floor(n / 256)) crc = step(crc, n & 0xff);
  return (~crc >>> 0).toString();
}

/** ~/.uberllm/key, or one file per project named after the folder. */
export function keyPath(home, project) {
  if (!project) return path.join(home, '.uberllm', 'key');
  const name = path.basename(project).replace(/[^A-Za-z0-9._-]/g, '_');
  return path.join(home, '.uberllm', `key-${name}-${cksum(project)}`);
}

function onPath(env, platform, bin) {
  const exts = platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : [''];
  return (env.PATH || '').split(path.delimiter).some((d) => d && exts.some((e) => fs.existsSync(path.join(d, bin + e))));
}
const has = (...p) => fs.existsSync(path.join(...p));
const vscodeExt = (home, prefix) =>
  ['.vscode', '.vscode-insiders', '.cursor', '.windsurf'].some((d) => {
    try {
      return fs.readdirSync(path.join(home, d, 'extensions')).some((n) => n.toLowerCase().startsWith(prefix));
    } catch {
      return false;
    }
  });

/** "~/.uberllm/key" when the file is under home, for configs that expand ~. */
const tilde = (home, p) => (p.startsWith(home + path.sep) ? '~/' + p.slice(home.length + 1).split(path.sep).join('/') : p);

const keySteps = (c) => [`Make a key at ${SITE}/dashboard/keys (init saved yours to ${c.keyFile}).`];

// ── writers ─────────────────────────────────────────────────────────────────

// Claude Code — same result as the shell installer (web/lib/install-script.ts):
// the settings file gets the gateway address and an apiKeyHelper that reads the
// mode-600 key file. https://code.claude.com/docs/en/llm-gateway-connect
const CLAUDE_ENV = [
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL',
  'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY',
];
const CLAUDE_OWNED = [...CLAUDE_ENV, 'ANTHROPIC_AUTH_TOKEN'];
const claudeCode = {
  id: 'claude-code',
  name: 'Claude Code',
  aliases: ['claude'],
  detect: (c) => onPath(c.env, c.platform, 'claude') || has(c.home, '.claude'),
  project: true,
  needsKey: true,
  files(c) {
    const file = c.project
      ? path.join(c.project, '.claude', 'settings.local.json')
      : path.join(c.env.CLAUDE_CONFIG_DIR || path.join(c.home, '.claude'), 'settings.json');
    const steps = [
      ...keySteps(c),
      `Open ${file}.`,
      `Add "apiKeyHelper": "cat ${c.keyFile}" and, under "env", "ANTHROPIC_BASE_URL": "${c.apiBase}".`,
    ];
    return [
      {
        id: 'settings',
        path: file,
        // What init is about to overwrite or delete, so --undo can put it back
        // even after Claude Code has rewritten the file.
        prev(text) {
          const cfg = readConfig(text, file, steps);
          const env = obj(cfg.env);
          const had = {};
          for (const k of CLAUDE_OWNED) if (typeof env[k] === 'string') had[k] = env[k];
          return { env: had, ...(typeof cfg.apiKeyHelper === 'string' ? { apiKeyHelper: cfg.apiKeyHelper } : {}) };
        },
        apply(text) {
          if (c.platform === 'win32' && c.project) {
            // Windows has no `cat` for apiKeyHelper, and a key must never sit in a
            // project folder (settings.local.json is only git-ignored when Claude
            // Code creates it). The PowerShell installer is user-level only too.
            throw new Manual(`On Windows, Claude Code cannot be set up for one project without putting the key in ${file}, so it was left alone.`, [
              `Set it up for every project instead: ${CLI} init --tool claude-code`,
              `Or add "ANTHROPIC_BASE_URL": "${c.apiBase}" under "env" in ${file} yourself,`,
              'and set ANTHROPIC_AUTH_TOKEN to your key in your user environment variables (not in the project).',
            ]);
          }
          const cfg = readConfig(text, file, steps);
          const env = obj(cfg.env);
          // The native profile pins no model: Claude Code keeps asking for its own
          // ids and the gateway maps them. Model pins from another profile go.
          for (const k of CLAUDE_ENV) delete env[k];
          env.ANTHROPIC_BASE_URL = c.apiBase;
          env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY = '1';
          if (c.platform === 'win32') {
            // Windows has no `cat`; the PowerShell installer keeps the key in the
            // settings file there, and so do we.
            env.ANTHROPIC_AUTH_TOKEN = c.key;
          } else {
            delete env.ANTHROPIC_AUTH_TOKEN;
            cfg.apiKeyHelper = `cat "${c.keyFile}"`;
          }
          cfg.env = env;
          return json(cfg);
        },
        remove(text, prev = {}) {
          const cfg = readConfig(text, file, steps);
          const env = obj(cfg.env);
          const was = obj(prev.env);
          const back = (k) => (typeof was[k] === 'string' ? (env[k] = was[k]) : delete env[k]);
          // The two values init set go back to what they were (an address you
          // have pointed somewhere else since is yours).
          if (env.ANTHROPIC_BASE_URL === c.apiBase) back('ANTHROPIC_BASE_URL');
          back('CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY');
          // The ones init took out come back unless you have set them again since.
          for (const k of CLAUDE_OWNED) {
            if (k in env && !(k === 'ANTHROPIC_AUTH_TOKEN' && String(env[k]).startsWith('ull_'))) continue;
            back(k);
          }
          if (Object.keys(env).length) cfg.env = env;
          else delete cfg.env;
          if (typeof cfg.apiKeyHelper === 'string' && cfg.apiKeyHelper.includes('.uberllm')) {
            if (typeof prev.apiKeyHelper === 'string' && !prev.apiKeyHelper.includes('.uberllm')) cfg.apiKeyHelper = prev.apiKeyHelper;
            else delete cfg.apiKeyHelper;
          }
          return { text: json(cfg), empty: Object.keys(cfg).length === 0 };
        },
      },
    ];
  },
  done: (c) =>
    c.project
      ? `Restart Claude Code in ${c.project}. That project now runs on MartLLM; others are unchanged.`
      : "Restart Claude Code (quit it, then run 'claude').",
};

// Codex CLI — a custom model provider in ~/.codex/config.toml. The key is read
// with a command (model_providers.<id>.auth), so nothing goes in a shell
// profile. Project files cannot set model_provider, so there is no --project.
// https://learn.chatgpt.com/docs/config-file/config-reference
const TOML_HEADER = /^\s*\[\[?[A-Za-z0-9_."' -]+\]\]?\s*(#.*)?$/;
const CODEX_TOP = /^\s*(model|model_provider|web_search)\s*=/;
const CODEX_OURS = /^\s*\[model_providers\.uberllm(\.[A-Za-z0-9_]+)?\]\s*(#.*)?$/;
// ponytail: line-based TOML edit, no parser. It assumes the three top-level
// keys are one-line values and that no multi-line array above the first table
// has a line that looks like a [table] header. Upgrade path: a TOML parser
// dependency, if a real config ever breaks this.
function codexClean(text) {
  const out = [];
  let skipping = false;
  for (const l of lines(putBack(stripBlocks(text)))) {
    if (TOML_HEADER.test(l)) skipping = CODEX_OURS.test(l);
    if (!skipping) out.push(l);
  }
  return out;
}
const codex = {
  id: 'codex',
  name: 'Codex CLI',
  aliases: [],
  detect: (c) => onPath(c.env, c.platform, 'codex') || has(c.home, '.codex'),
  project: false,
  needsKey: true,
  needsModels: true,
  files(c) {
    const file = path.join(c.env.CODEX_HOME || path.join(c.home, '.codex'), 'config.toml');
    return [
      {
        id: 'config',
        path: file,
        apply(text) {
          const ls = codexClean(text ?? '');
          const firstTable = ls.findIndex((l) => TOML_HEADER.test(l));
          const kept = setAside(ls, CODEX_TOP, firstTable < 0 ? ls.length : firstTable);
          const read = c.platform === 'win32' ? ['cmd', ['/c', 'type', c.keyFile]] : ['cat', [c.keyFile]];
          const top = block([
            `model = ${JSON.stringify(c.models.code)}`,
            'model_provider = "uberllm"',
            // Codex's web search runs on OpenAI's servers and cannot go through
            // another provider; off, the model is not offered a tool it cannot use.
            'web_search = "disabled"',
          ]);
          const provider = block([
            '[model_providers.uberllm]',
            'name = "UberLLM"',
            `base_url = ${JSON.stringify(c.apiBase + '/v1')}`,
            'wire_api = "responses"',
            '',
            '[model_providers.uberllm.auth]',
            `command = ${JSON.stringify(read[0])}`,
            `args = ${JSON.stringify(read[1])}`,
          ]);
          const rest = tidy(kept);
          return [...top, '', ...(rest ? [rest.trimEnd(), ''] : []), ...provider].join('\n') + '\n';
        },
        remove(text) {
          const out = tidy(codexClean(text));
          return { text: out, empty: out.trim() === '' };
        },
      },
    ];
  },
  done: () => "Run 'codex' in a project. Switch model for one session with 'codex -m <model id>'.",
};

// OpenCode and Kilo Code share one config shape: a custom provider on the
// @ai-sdk/openai-compatible package, and "model": "uberllm/<id>".
function providerFile({ file, steps, c, extra, smallModel }) {
  const model = (id) => {
    const m = c.models.meta[id];
    return {
      name: id,
      ...(extra.model ?? {}),
      ...(m?.context && m?.output ? { limit: { context: m.context, output: m.output } } : {}),
    };
  };
  return {
    id: 'config',
    path: file,
    prev(text) {
      const cfg = readConfig(text, file, steps);
      return { model: cfg.model, small_model: cfg.small_model };
    },
    apply(text) {
      const cfg = readConfig(text, file, steps);
      const old = obj(obj(cfg.provider).uberllm);
      const ids = [...new Set([c.models.code, c.models.code2, c.models.cheap].filter(Boolean))];
      cfg.provider = {
        ...obj(cfg.provider),
        uberllm: {
          ...old,
          npm: '@ai-sdk/openai-compatible',
          name: 'UberLLM',
          ...(extra.provider ?? {}),
          options: { ...obj(old.options), baseURL: c.apiBase + '/v1', ...(extra.options ?? {}) },
          models: { ...obj(old.models), ...Object.fromEntries(ids.map((id) => [id, { ...obj(obj(old.models)[id]), ...model(id) }])) },
        },
      };
      cfg.model = `uberllm/${c.models.code}`;
      if (smallModel && c.models.cheap) cfg.small_model = `uberllm/${c.models.cheap}`;
      return json(cfg);
    },
    remove(text, prev = {}) {
      const cfg = readConfig(text, file, steps);
      const provider = obj(cfg.provider);
      delete provider.uberllm;
      if (Object.keys(provider).length) cfg.provider = provider;
      else delete cfg.provider;
      for (const k of ['model', 'small_model']) {
        if (typeof cfg[k] !== 'string' || !cfg[k].startsWith('uberllm/')) continue;
        if (typeof prev[k] === 'string' && !prev[k].startsWith('uberllm/')) cfg[k] = prev[k];
        else delete cfg[k];
      }
      return { text: json(cfg), empty: Object.keys(cfg).every((k) => k === '$schema') };
    },
  };
}

// OpenCode — ~/.config/opencode/opencode.json(c), or opencode.json in a project.
// The key is read with {file:…}, which takes a path starting with ~/.
// https://opencode.ai/docs/config/
const opencode = {
  id: 'opencode',
  name: 'OpenCode',
  aliases: [],
  detect: (c) => onPath(c.env, c.platform, 'opencode') || has(c.home, '.config', 'opencode') || has(c.home, '.opencode'),
  project: true,
  needsKey: true,
  needsModels: true,
  files(c) {
    const dir = c.project || path.join(c.home, '.config', 'opencode');
    const file = has(dir, 'opencode.jsonc') ? path.join(dir, 'opencode.jsonc') : path.join(dir, 'opencode.json');
    const steps = [
      ...keySteps(c),
      `Open ${file} and add the "uberllm" provider from ${SITE}/guides/opencode-setup.`,
      `Set its key line to "apiKey": "{file:${tilde(c.home, c.keyFile)}}".`,
    ];
    const f = providerFile({
      file,
      steps,
      c,
      smallModel: true,
      extra: { options: { apiKey: `{file:${tilde(c.home, c.keyFile)}}` } },
    });
    const apply = f.apply;
    f.apply = (text) => {
      const out = JSON.parse(apply(text));
      // A new file gets the schema line (editor completion); an existing one is not restyled.
      return text == null || text.trim() === '' ? json({ $schema: 'https://opencode.ai/config.json', ...out }) : json(out);
    };
    return [f];
  },
  done: () => "Start 'opencode'. '/models' lists the MartLLM models.",
};

// The one line that puts the key in the environment for tools that only read
// an environment variable (Kilo Code, Goose). The key itself stays in the
// mode-600 file; the profile only reads it.
function shellFile(c) {
  const shell = path.basename(c.env.SHELL || '');
  const steps = [
    ...keySteps(c),
    `Set UBERLLM_API_KEY to that key in your environment${c.platform === 'win32' ? ' (System Properties → Environment Variables)' : ''}.`,
    'Open a new terminal (and restart your editor).',
  ];
  const key = tilde(c.home, c.keyFile).replace('~/', '$HOME/');
  if (c.platform === 'win32' || !['zsh', 'bash', 'fish'].includes(shell)) {
    return { id: 'shell', path: path.join(c.home, '.profile'), apply() { throw new Manual('Your shell profile was not changed.', steps); }, remove: (text) => ({ text, empty: false }) };
  }
  if (shell === 'fish') {
    const file = path.join(c.home, '.config', 'fish', 'conf.d', 'uberllm.fish');
    return {
      id: 'shell',
      path: file,
      apply: () => block([`test -r "${key}"; and set -gx UBERLLM_API_KEY (cat "${key}")`]).join('\n') + '\n',
      remove: () => ({ text: '', empty: true }),
    };
  }
  const file =
    shell === 'zsh'
      ? path.join(c.env.ZDOTDIR || c.home, '.zshrc')
      : has(c.home, '.bashrc') || c.platform !== 'darwin'
        ? path.join(c.home, '.bashrc')
        : path.join(c.home, '.bash_profile');
  return {
    id: 'shell',
    path: file,
    apply(text) {
      const rest = stripBlocks(text ?? '');
      return rest + block([`[ -r "${key}" ] && export UBERLLM_API_KEY="$(cat "${key}")"`]).join('\n') + '\n';
    },
    remove(text) {
      const out = stripBlocks(text);
      return { text: out, empty: out.trim() === '' };
    },
  };
}

// Kilo Code — ~/.config/kilo/kilo.jsonc. One file serves VS Code, JetBrains and
// the kilo CLI. Kilo's docs say to keep credentials in the environment, so the
// provider names UBERLLM_API_KEY; that variable is machine-wide, so there is
// no --project.
// https://kilo.ai/docs/getting-started/settings
const kiloCode = {
  id: 'kilo-code',
  name: 'Kilo Code',
  aliases: ['kilo'],
  detect: (c) => onPath(c.env, c.platform, 'kilo') || has(c.home, '.config', 'kilo') || vscodeExt(c.home, 'kilocode.kilo-code'),
  project: false,
  needsKey: true,
  needsModels: true,
  files(c) {
    const dir = path.join(c.home, '.config', 'kilo');
    const file = path.join(dir, has(dir, 'kilo.json') && !has(dir, 'kilo.jsonc') ? 'kilo.json' : 'kilo.jsonc');
    const steps = [
      ...keySteps(c),
      'In Kilo Code open the gear icon → Providers → Custom provider.',
      `Provider API "OpenAI Compatible", Base URL ${c.apiBase}/v1, paste the key, press Fetch models, Submit.`,
    ];
    return [
      providerFile({ file, steps, c, smallModel: false, extra: { provider: { env: ['UBERLLM_API_KEY'] }, model: { tool_call: true } } }),
      shellFile(c),
    ];
  },
  done: () => 'Open a new terminal, restart your editor, then pick the MartLLM model in Kilo.',
};

// Goose — one JSON file per custom provider; the key comes from the variable
// named in api_key_env. Verified notes: docs/goose.md (aaif-goose/goose
// documentation/docs/getting-started/providers.md, "Custom Providers").
const goose = {
  id: 'goose',
  name: 'Goose',
  aliases: [],
  detect: (c) => onPath(c.env, c.platform, 'goose') || has(c.home, '.config', 'goose'),
  project: false,
  needsKey: true,
  needsModels: true,
  files(c) {
    const dir =
      c.platform === 'win32'
        ? path.join(c.env.APPDATA || path.join(c.home, 'AppData', 'Roaming'), 'Block', 'goose', 'config', 'custom_providers')
        : path.join(c.home, '.config', 'goose', 'custom_providers');
    const file = path.join(dir, 'uberllm.json');
    const steps = [
      ...keySteps(c),
      "Run 'goose configure' → Custom Providers → Add A Custom Provider.",
      `API Type "OpenAI Compatible", API URL ${c.apiBase}/v1/chat/completions, paste the key, and list the model ids you want.`,
    ];
    return [
      {
        id: 'provider',
        path: file,
        apply() {
          const ids = [...new Set([c.models.code, c.models.code2, c.models.cheap].filter(Boolean))];
          const models = ids.filter((id) => c.models.meta[id]?.context).map((id) => ({ name: id, context_limit: c.models.meta[id].context }));
          // Goose needs each model's context size, and only the live catalog has it.
          if (!models.length) throw new Manual('The model list could not be read, so the Goose provider file was not written.', steps);
          return json({
            name: 'uberllm',
            engine: 'openai',
            display_name: 'UberLLM',
            description: 'Text models from many providers through one OpenAI-compatible API key.',
            api_key_env: 'UBERLLM_API_KEY',
            base_url: `${c.apiBase}/v1/chat/completions`,
            headers: { 'x-title': 'goose' },
            models,
            supports_streaming: true,
            requires_auth: true,
          });
        },
        remove: () => ({ text: '', empty: true }),
      },
      shellFile(c),
    ];
  },
  done: () => "Open a new terminal and run 'goose session start --provider uberllm'.",
};

// Aider — .aider.conf.yml in the home folder or the repo root. The key goes in
// a private env file that the config names with env-file (loaded last, so it
// wins over a project .env). https://aider.chat/docs/config/aider_conf.html
// https://aider.chat/docs/config/dotenv.html (and aider/main.py load_dotenv_files)
const AIDER_KEYS = /^(model|weak-model|openai-api-base|env-file)\s*:/;
const aider = {
  id: 'aider',
  name: 'Aider',
  aliases: [],
  detect: (c) => onPath(c.env, c.platform, 'aider') || has(c.home, '.aider.conf.yml'),
  project: true,
  needsKey: true,
  needsModels: true,
  files(c) {
    const dir = c.project || c.home;
    const envFile = c.keyFile + '.aider.env';
    return [
      {
        id: 'env',
        path: envFile,
        secret: true,
        apply: () => `OPENAI_API_KEY=${c.key}\n`,
        remove: () => ({ text: '', empty: true }),
      },
      {
        id: 'conf',
        path: path.join(dir, '.aider.conf.yml'),
        apply(text) {
          const kept = tidy(setAside(lines(putBack(stripBlocks(text ?? ''))), AIDER_KEYS));
          const body = [
            `openai-api-base: ${c.apiBase}/v1`,
            `env-file: ${JSON.stringify(envFile)}`,
            // "openai/" picks Aider's OpenAI-compatible route; only that part is removed.
            `model: openai/${c.models.code}`,
            ...(c.models.cheap ? [`weak-model: openai/${c.models.cheap}`] : []),
          ];
          return kept + block(body).join('\n') + '\n';
        },
        remove(text) {
          const out = tidy(lines(putBack(stripBlocks(text))));
          return { text: out, empty: out.trim() === '' };
        },
      },
      {
        // Aider does not know these model names, and without this it rewrites
        // whole files and turns the repo map off.
        id: 'model-settings',
        path: path.join(dir, '.aider.model.settings.yml'),
        apply(text) {
          const rest = stripBlocks(text ?? '');
          const first = lines(rest).find((l) => l.trim() && !l.trim().startsWith('#'));
          if (first && !first.startsWith('- ')) {
            throw new Manual(`${path.join(dir, '.aider.model.settings.yml')} is not a plain list, so it was left alone.`, [
              `Add an entry named openai/${c.models.code} with edit_format: diff and use_repo_map: true.`,
            ]);
          }
          return rest + block([`- name: openai/${c.models.code}`, '  edit_format: diff', '  use_repo_map: true']).join('\n') + '\n';
        },
        remove(text) {
          const out = stripBlocks(text);
          return { text: out, empty: out.trim() === '' };
        },
      },
    ];
  },
  done: () => "Run 'aider' in a repo.",
};

// Continue — ~/.continue/config.yaml, with the key as a local secret in
// ~/.continue/.env (the editor extensions do not see shell variables).
// https://docs.continue.dev/customize/deep-dives/configuration
// https://docs.continue.dev/reference — field notes in web/lib/setup-guides.ts.
const continueDev = {
  id: 'continue',
  name: 'Continue',
  aliases: [],
  detect: (c) => has(c.home, '.continue') || vscodeExt(c.home, 'continue.continue'),
  project: false,
  needsKey: true,
  needsModels: true,
  files(c) {
    const dir = path.join(c.home, '.continue');
    const file = path.join(dir, 'config.yaml');
    const steps = [
      ...keySteps(c),
      `Open ${file}.`,
      `Add the two MartLLM models from ${SITE}/guides/continue-setup under "models:".`,
    ];
    const item = (id, pad) =>
      [
        `- name: ${id} (UberLLM)`,
        '  provider: openai',
        `  model: ${id}`,
        `  apiBase: ${c.apiBase}/v1`,
        '  apiKey: ${{ secrets.ULL_API_KEY }}',
        '  useResponsesApi: false',
        '  useLegacyCompletionsEndpoint: false',
        '  capabilities: [tool_use]',
        '  roles: [chat, edit, apply]',
      ].map((l) => pad + l);
    return [
      {
        id: 'secret',
        path: path.join(dir, '.env'),
        secret: true,
        apply: (text) => tidy([...lines(text ?? '').filter((l) => !/^ULL_API_KEY=/.test(l)), `ULL_API_KEY=${c.key}`]),
        remove(text) {
          const out = tidy(lines(text).filter((l) => !/^ULL_API_KEY=/.test(l)));
          return { text: out, empty: out.trim() === '' };
        },
      },
      {
        id: 'config',
        path: file,
        prev: (text) => ({ hadModels: /^models\s*:/m.test(text ?? '') }),
        apply(text) {
          const ids = [...new Set([c.models.code, c.models.code2].filter(Boolean))];
          const items = (pad) => [pad + BEGIN, ...ids.flatMap((id) => item(id, pad)), pad + END];
          const rest = stripBlocks(text ?? '');
          if (!rest) return ['name: Local Config', 'version: 1.0.0', 'schema: v1', '', 'models:', ...items('  ')].join('\n') + '\n';
          const ls = lines(rest.trimEnd());
          const at = ls.findIndex((l) => /^models\s*:/.test(l));
          if (at < 0) return [...ls, '', 'models:', ...items('  ')].join('\n') + '\n';
          if (!/^models\s*:\s*(#.*)?$/.test(ls[at])) throw new Manual(`"models:" in ${file} is written on one line, so the file was left alone.`, steps);
          // Match the indent of the list that is already there.
          const next = ls.slice(at + 1).find((l) => l.trim() && !l.trim().startsWith('#'));
          const pad = next && /^\s*- /.test(next) ? next.match(/^\s*/)[0] : '  ';
          return [...ls.slice(0, at + 1), ...items(pad), ...ls.slice(at + 1)].join('\n') + '\n';
        },
        remove(text, prev = {}) {
          let ls = lines(stripBlocks(text));
          // A "models:" key init added, with nothing left under it, goes too
          // (a bare key is null in YAML; Continue expects a list).
          const at = prev.hadModels === false ? ls.findIndex((l) => /^models\s*:\s*(#.*)?$/.test(l)) : -1;
          if (at >= 0) {
            const next = ls.slice(at + 1).find((l) => l.trim() && !l.trim().startsWith('#'));
            if (!next || !/^(\s|-)/.test(next)) ls = [...ls.slice(0, at), ...ls.slice(at + 1)];
          }
          const out = tidy(ls);
          return { text: out, empty: out.trim() === '' };
        },
      },
    ];
  },
  done: () => 'Reload the editor window and pick the MartLLM model in Continue.',
};

// ── tools with no config file a script can write: printed steps ─────────────

const manualTool = (t) => ({ project: false, needsKey: true, files: () => [], ...t });

// Gemini CLI can only be pointed at a server that speaks Google's Gemini API
// (GOOGLE_GEMINI_BASE_URL), which UberLLM does not serve.
// https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md
const geminiCli = manualTool({
  id: 'gemini-cli',
  name: 'Gemini CLI',
  aliases: ['gemini'],
  needsKey: false,
  detect: (c) => onPath(c.env, c.platform, 'gemini') || has(c.home, '.gemini'),
  why: "Gemini CLI only talks to servers that speak Google's Gemini API. MartLLM serves the OpenAI and Anthropic formats, so nothing was changed. To use Gemini models through MartLLM:",
  steps: () => [
    `Pick a Gemini model id on ${SITE}/models.`,
    `Set it up in a tool that takes any model: ${CLI} init --tool opencode --model <that id>   (or --tool codex)`,
    "Start that tool; Gemini CLI itself keeps using your Google account.",
  ],
});

// Cursor keeps these settings inside the app, not in a file.
// Verified notes: docs/cursor.md (cursor.com/help/models-and-usage/api-keys).
const cursor = manualTool({
  id: 'cursor',
  name: 'Cursor',
  aliases: [],
  detect: (c) => onPath(c.env, c.platform, 'cursor') || has(c.home, '.cursor') || (c.platform === 'darwin' && has('/Applications/Cursor.app')),
  steps: (c) => [
    `Open Cursor Settings → Models. Under OpenAI, paste your MartLLM key (${c.keyHint}) into the API Key field and turn on Use API Key.`,
    `Turn on the OpenAI base URL override and enter ${c.apiBase}/v1`,
    `Add ${c.models?.code ?? 'a model id from ' + SITE + '/models'} as a custom model and select it in chat. Tab completion stays on Cursor's own models.`,
  ],
});

// Cline and Roo Code keep provider settings in the editor's own storage; the
// Cline CLI sets them through an interactive menu ('cline auth').
// https://docs.cline.bot/provider-config/openai-compatible
const openAiCompatSteps = (c) => [
  'Open the settings panel (gear icon) and set API Provider to "OpenAI Compatible".',
  `Base URL: ${c.apiBase}/v1   API Key: your MartLLM key (${c.keyHint})`,
  `Model ID: ${c.models?.code ?? 'a model id from ' + SITE + '/models'}`,
];
const cline = manualTool({
  id: 'cline',
  name: 'Cline',
  aliases: [],
  detect: (c) => onPath(c.env, c.platform, 'cline') || vscodeExt(c.home, 'saoudrizwan.claude-dev'),
  steps: openAiCompatSteps,
});
const roo = manualTool({
  id: 'roo-code',
  name: 'Roo Code',
  aliases: ['roo'],
  detect: (c) => vscodeExt(c.home, 'rooveterinaryinc.roo-cline'),
  steps: openAiCompatSteps,
});

export const TOOLS = [claudeCode, codex, opencode, kiloCode, goose, aider, continueDev, cursor, cline, roo, geminiCli];

export function findTool(name) {
  const n = name.toLowerCase();
  return TOOLS.find((t) => t.id === n || t.aliases.includes(n));
}
