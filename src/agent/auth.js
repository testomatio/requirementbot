import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { getAgentDir, ModelRuntime, SettingsManager } from '@earendil-works/pi-coding-agent';
import { brand, log, muted } from '../branding.js';
import { Config } from '../config.js';

/**
 * Credentials for model providers, shared with pi: they live in pi's `~/.pi/agent/auth.json`, so a
 * sign-in made here works in pi and the other way round. Login flows (Claude Pro/Max, ChatGPT,
 * GitHub Copilot, API keys) are pi's own.
 */
export class Auth {
  /** Names people use for a subscription, mapped to pi provider ids. */
  static ALIASES = { claude: 'anthropic', codex: 'openai-codex', chatgpt: 'openai', copilot: 'github-copilot', grok: 'xai' };

  /** @param {ModelRuntime} runtime */
  constructor(runtime) {
    this.runtime = runtime;
  }

  /** pi's credential file, `~/.pi/agent/auth.json` (`PI_CODING_AGENT_DIR` moves it). */
  static path() {
    return join(getAgentDir(), 'auth.json');
  }

  /** The pi model runtime: pi's credentials, requirementbot's `models.json`. */
  static runtime() {
    const dir = Config.agentDir();
    mkdirSync(dir, { recursive: true });
    return ModelRuntime.create({ authPath: Auth.path(), modelsPath: join(dir, 'models.json') });
  }

  /** @param {ModelRuntime} runtime */
  static async available(runtime) {
    return runtime.getAvailable();
  }

  static async create() {
    return new Auth(await Auth.runtime());
  }

  /** Providers that can log in with `type`, subscriptions first. */
  providers(type = 'oauth') {
    return this.runtime
      .getProviders()
      .filter((p) => (type === 'oauth' ? p.auth?.oauth : p.auth?.apiKey?.login))
      .map((p) => {
        const method = type === 'oauth' ? p.auth.oauth : p.auth.apiKey;
        return { id: p.id, label: method.name, subscription: Boolean(type === 'oauth' && method.isSubscription) };
      })
      .sort((a, b) => Number(b.subscription) - Number(a.subscription) || a.id.localeCompare(b.id));
  }

  /**
   * Run a provider's login flow and store the credential.
   * @param {string|undefined} providerId asked through `interaction` when missing
   * @param {'oauth'|'api_key'} type
   * @param {import('@earendil-works/pi-ai').AuthInteraction} interaction
   */
  async login(providerId, type, interaction) {
    const providers = this.providers(type);
    if (!providers.length) throw new Error(`No providers support ${type} login`);
    const id = providerId || (await interaction.prompt({
      type: 'select',
      message: 'Select a provider:',
      options: providers.map((p) => ({ id: p.id, label: p.label, description: p.subscription ? 'subscription' : undefined })),
    }));
    const provider = providers.find((p) => p.id === (Auth.ALIASES[id] || id));
    if (!provider) {
      const kind = type === 'oauth' ? 'OAuth or subscription' : 'API key';
      throw new Error(`"${id}" does not support ${kind} login. Choose one of: ${providers.map((p) => p.id).join(', ')}`);
    }
    const deviceId = await Auth.deviceId();
    await this.runtime.login(provider.id, type, interaction, { agentName: 'requirementbot', getDeviceId: () => deviceId });
    return provider;
  }

  /** pi's installation id. Sign in with ChatGPT registers the app under it, so pi and requirementbot share it. */
  static async deviceId() {
    const settings = SettingsManager.create(process.cwd(), getAgentDir());
    const id = settings.getOrCreateDeviceId();
    await settings.flush();
    return id;
  }

  async logout(name) {
    const providerId = Auth.ALIASES[name] || name;
    const stored = await this.credentials();
    if (!stored.some((c) => c.providerId === providerId)) {
      const names = stored.map((c) => c.providerId);
      throw new Error(`No stored credential for "${providerId}"${names.length ? `. Stored: ${names.join(', ')}` : ''}`);
    }
    await this.runtime.logout(providerId);
  }

  /** Credentials stored in auth.json (not environment variables). */
  async credentials() {
    return (await this.runtime.listCredentials()).map(({ providerId, type }) => ({
      providerId,
      type,
      subscription: type === 'oauth' && this.runtime.isUsingSubscription(providerId),
    }));
  }
}

/**
 * Answers pi's login prompts in a terminal. Messages go to stderr so stdout stays clean;
 * answers are read from `input`.
 */
export class TerminalInteraction {
  /**
   * @param {{ input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, browser?: boolean, signal?: AbortSignal }} [options]
   */
  constructor({ input = process.stdin, output = process.stderr, browser = true, signal } = {}) {
    this.input = input;
    this.output = output;
    this.browser = browser;
    this.signal = signal;
    // pi copies the interaction with a spread, which keeps own properties only.
    this.prompt = this.prompt.bind(this);
    this.notify = this.notify.bind(this);
  }

  notify(event) {
    if (event.type === 'auth_url') {
      this.write(`\n${event.instructions || 'Open this URL to sign in:'}\n${brand(event.url)}\n\n`);
      if (this.browser) openBrowser(event.url);
    } else if (event.type === 'device_code') {
      this.write(`\nOpen ${brand(event.verificationUri)} and enter the code ${brand.bold(event.userCode)}\n\n`);
      if (this.browser) openBrowser(event.verificationUri);
    } else if (event.type === 'info') {
      log(event.message);
      for (const link of event.links || []) this.write(`  ${link.label ? `${link.label}: ` : ''}${brand(link.url)}\n`);
    } else if (event.type === 'progress') {
      log(muted(event.message));
    }
  }

  async prompt(prompt) {
    if (prompt.type === 'select') return this.select(prompt);
    // A URL placeholder (e.g. the bare callback address) reads like a link to open; show only plain hints.
    const hint = prompt.placeholder && !/^https?:\/\//.test(prompt.placeholder) ? muted(` (${prompt.placeholder})`) : '';
    const answer = await this.ask(`${prompt.message}${hint} `, {
      secret: prompt.type === 'secret',
      signal: prompt.signal,
    });
    if (!answer && prompt.type !== 'manual_code') throw new Error('Login cancelled: no value entered');
    return answer;
  }

  async select({ message, options, signal }) {
    this.write(`${message}\n`);
    options.forEach((o, i) => this.write(`  ${brand(String(i + 1))}. ${o.label}${o.description ? muted(` (${o.description})`) : ''}\n`));
    const answer = await this.ask(`Choice ${muted('[1]')}: `, { signal });
    if (!answer) return options[0].id;
    const index = Number(answer) - 1;
    const option = options[index] || options.find((o) => o.id === answer);
    if (!option) throw new Error(`Invalid choice "${answer}"`);
    return option.id;
  }

  /** Read one line. Rejects when `signal` (or the whole login's signal) aborts. */
  ask(question, { secret = false, signal } = {}) {
    if (this.input === process.stdin && !process.stdin.isTTY) {
      return Promise.reject(new Error('Login needs an interactive terminal. In CI, set the provider API key or ANTHROPIC_OAUTH_TOKEN instead.'));
    }
    const rl = createInterface({ input: this.input, output: this.output, terminal: Boolean(this.input.isTTY) });
    if (secret) {
      const write = rl._writeToOutput?.bind(rl);
      rl._writeToOutput = (text) => write?.(text.startsWith(question) ? question : '');
    }
    const signals = [signal, this.signal].filter(Boolean);
    return new Promise((resolve, reject) => {
      const abort = (shown = true) => {
        rl.close();
        if (shown) this.write('\n'); // e.g. the browser callback answered, so end the unanswered prompt line
        reject(new Error('Login prompt aborted'));
      };
      if (signals.some((s) => s.aborted)) return abort(false);
      for (const s of signals) s.addEventListener('abort', abort, { once: true });
      rl.question(question, (answer) => {
        for (const s of signals) s.removeEventListener('abort', abort);
        rl.close();
        if (secret) this.write('\n');
        resolve(answer.trim());
      });
    });
  }

  write(text) {
    this.output.write(text);
  }
}

/** Best-effort: open a URL in the default browser. The URL is also printed, so failures are ignored. */
function openBrowser(url) {
  const [command, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]];
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // printed URL is the fallback
  }
}
