import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { muted } from '../branding.js';
import { Config } from '../config.js';

/**
 * Provider API keys, stored in the agent home (`~/.requirementbot/agent/auth.json`).
 * Only API keys are supported: subscription (OAuth) sign-ins are not used.
 */
export class Auth {
  /** @param {ModelRuntime} runtime */
  constructor(runtime) {
    this.runtime = runtime;
  }

  /** The pi model runtime backed by the agent home. */
  static runtime() {
    const dir = Config.agentDir();
    mkdirSync(dir, { recursive: true });
    return ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: join(dir, 'models.json') });
  }

  static async create() {
    return new Auth(await Auth.runtime());
  }

  /**
   * Models backed by an API key, as pi models. Providers signed in with a stored OAuth
   * credential (a subscription) are left out.
   * @param {ModelRuntime} runtime
   */
  static async available(runtime) {
    return (await runtime.getAvailable()).filter((m) => !runtime.isUsingOAuth(m.provider));
  }

  /** Providers that accept an API key. */
  providers() {
    return this.runtime
      .getProviders()
      .filter((p) => p.auth?.apiKey?.login)
      .map((p) => ({ id: p.id, label: p.auth.apiKey.name }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Ask for a provider's API key and store it.
   * @param {string|undefined} providerId asked through `interaction` when missing
   * @param {import('@earendil-works/pi-ai').AuthInteraction} interaction
   */
  async login(providerId, interaction) {
    const providers = this.providers();
    if (!providers.length) throw new Error('No providers support API key login');
    const id = providerId || (await interaction.prompt({
      type: 'select',
      message: 'Select a provider:',
      options: providers.map((p) => ({ id: p.id, label: p.label })),
    }));
    const provider = providers.find((p) => p.id === id);
    if (!provider) throw new Error(`"${id}" does not support API key login. Choose one of: ${providers.map((p) => p.id).join(', ')}`);
    await this.runtime.login(provider.id, 'api_key', interaction, { agentName: 'requirementbot' });
    return provider;
  }

  async logout(providerId) {
    const stored = await this.credentials();
    if (!stored.some((c) => c.providerId === providerId)) {
      const names = stored.map((c) => c.providerId);
      throw new Error(`No stored credential for "${providerId}"${names.length ? `. Stored: ${names.join(', ')}` : ''}`);
    }
    await this.runtime.logout(providerId);
  }

  /** Credentials stored in auth.json (not environment variables). */
  async credentials() {
    return (await this.runtime.listCredentials()).map(({ providerId, type }) => ({ providerId, type }));
  }
}

/**
 * Answers pi's API key prompts in a terminal. Messages go to stderr so stdout stays clean;
 * answers are read from `input`.
 */
export class TerminalInteraction {
  /**
   * @param {{ input?: NodeJS.ReadableStream, output?: NodeJS.WritableStream, signal?: AbortSignal }} [options]
   */
  constructor({ input = process.stdin, output = process.stderr, signal } = {}) {
    this.input = input;
    this.output = output;
    this.signal = signal;
    // pi copies the interaction with a spread, which keeps own properties only.
    this.prompt = this.prompt.bind(this);
    this.notify = this.notify.bind(this);
  }

  notify(event) {
    if (event.type === 'info' || event.type === 'progress') this.write(`${muted(event.message)}\n`);
  }

  async prompt(prompt) {
    if (prompt.type === 'select') return this.select(prompt);
    const hint = prompt.placeholder ? muted(` (${prompt.placeholder})`) : '';
    const answer = await this.ask(`${prompt.message}${hint} `, { secret: prompt.type === 'secret', signal: prompt.signal });
    if (!answer) throw new Error('Login cancelled: no value entered');
    return answer;
  }

  async select({ message, options, signal }) {
    this.write(`${message}\n`);
    options.forEach((o, i) => this.write(`  ${i + 1}. ${o.label}${o.description ? muted(` (${o.description})`) : ''}\n`));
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
      return Promise.reject(new Error('Login needs an interactive terminal. In CI, set the provider API key in the environment instead.'));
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
        if (shown) this.write('\n');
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
