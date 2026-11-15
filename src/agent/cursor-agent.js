import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Agent as SdkAgent, Cursor, FileCredentialStore } from '@cursor/sdk';
import matter from 'gray-matter';
import { log, muted } from '../branding.js';
import { Config, SKILLS_DIR } from '../config.js';
import { Agent } from './agent.js';
import { Prompt } from './prompt.js';

/**
 * The same agent contract as {@link Agent}, run by Cursor's local agent (`@cursor/sdk`) on Cursor's
 * models and billed to the Cursor plan. Selected with `-m cursor/<model id>`.
 */
export class CursorAgent extends Agent {
  static PROVIDER = 'cursor';
  /** Used when `-m cursor` names no model. */
  static PREFERRED_MODELS = [/^composer/, /sonnet/, /^auto$/];

  static handles(model) {
    return model === CursorAgent.PROVIDER || Boolean(model?.startsWith(`${CursorAgent.PROVIDER}/`));
  }

  /** Where `login cursor` keeps the Cursor API key it mints. */
  static store() {
    return new FileCredentialStore(join(Config.agentDir(), 'cursor-auth.json'));
  }

  /** `CURSOR_API_KEY`, or the key stored by `login cursor` while it is valid. */
  static async apiKey() {
    if (process.env.CURSOR_API_KEY) return process.env.CURSOR_API_KEY;
    const stored = await CursorAgent.store().load();
    if (!stored || (stored.apiKeyExpiresAtMs && stored.apiKeyExpiresAtMs < Date.now())) return undefined;
    return stored.apiKey;
  }

  /** Sign in in the browser; Cursor mints a user API key that is stored in the agent home. */
  static login({ browser = true, onUrl, signal } = {}) {
    return Cursor.auth.login({ store: CursorAgent.store(), openBrowser: browser, onLoginUrl: onUrl, signal, apiKeyName: 'requirementbot' });
  }

  static logout() {
    return Cursor.auth.logout({ store: CursorAgent.store() });
  }

  static status() {
    return Cursor.auth.status({ store: CursorAgent.store() });
  }

  /** Cursor models as `cursor/<id>`; empty without credentials. */
  static async models() {
    const apiKey = await CursorAgent.apiKey();
    if (!apiKey) return [];
    return (await Cursor.models.list({ apiKey })).map((m) => `${CursorAgent.PROVIDER}/${m.id}`);
  }

  async run(prompt, { followUps = [] } = {}) {
    const apiKey = await CursorAgent.apiKey();
    if (!apiKey) throw new Error('No Cursor credentials. Run "requirementbot login cursor" or set CURSOR_API_KEY.');
    const model = await this.resolveCursorModel(apiKey);
    if (!this.options.quiet) log(`model ${muted(`${CursorAgent.PROVIDER}/${model}`)}`);
    this.addMdqToPath();
    const restoreConsole = CursorAgent.redirectConsole(this.options.verbose);
    try {
      return await this.runWith(apiKey, model, prompt, followUps);
    } finally {
      restoreConsole();
    }
  }

  /**
   * The SDK logs through `console.log/info/debug`, which would land in stdout next to the answer.
   * Send those lines to stderr when verbose, drop them otherwise. Returns a function that restores console.
   */
  static redirectConsole(verbose, stream = process.stderr) {
    const saved = { log: console.log, info: console.info, debug: console.debug };
    const sink = verbose ? (...args) => stream.write(`${muted(args.map(String).join(' '))}\n`) : () => {};
    Object.assign(console, { log: sink, info: sink, debug: sink });
    return () => Object.assign(console, saved);
  }

  async runWith(apiKey, model, prompt, followUps) {
    const agent = await SdkAgent.create({
      apiKey,
      name: 'requirementbot',
      model: { id: model },
      local: { cwd: this.options.cwd, settingSources: ['project'] },
      mcpServers: this.options.mcp === false ? undefined : this.cursorMcpServers(),
    });
    let current;
    const interrupt = () => current?.cancel();
    process.once('SIGINT', interrupt);
    try {
      let answer = await this.turn(agent, `${this.preamble()}\n\n---\n\n${prompt}`, (run) => { current = run; });
      for (const next of followUps) {
        const text = await next(answer);
        if (text) answer = await this.turn(agent, String(text), (run) => { current = run; });
      }
      return answer;
    } finally {
      process.off('SIGINT', interrupt);
      await agent[Symbol.asyncDispose]?.();
    }
  }

  /** Send one message, print progress, and return the final text. */
  async turn(agent, text, onRun) {
    const run = await agent.send(text);
    onRun(run);
    for await (const event of run.stream()) this.onCursorEvent(event);
    const result = await run.wait();
    if (result.status !== 'finished') {
      throw new Error(`Cursor run ${result.status}${result.error?.message ? `: ${result.error.message}` : ''}`);
    }
    return result.result || '';
  }

  onCursorEvent(event) {
    const { quiet, verbose } = this.options;
    if (event.type === 'tool_call' && event.status === 'running' && !quiet) {
      this.printTool({ toolName: event.name, args: event.args && typeof event.args === 'object' ? event.args : {} });
    }
    if (event.type === 'tool_call' && event.status === 'error' && verbose) process.stderr.write(`  ✗ ${event.name} failed\n`);
    if (event.type === 'assistant' && verbose) {
      for (const block of event.message.content) if (block.type === 'text') process.stderr.write(muted(block.text));
    }
  }

  async resolveCursorModel(apiKey) {
    return CursorAgent.pickModel(this.options.model, (await Cursor.models.list({ apiKey })).map((m) => m.id));
  }

  /** The model id for `cursor/<id>`, or the preferred one for a bare `cursor`. */
  static pickModel(spec = CursorAgent.PROVIDER, available = []) {
    const id = spec.slice(CursorAgent.PROVIDER.length + 1);
    if (id) {
      if (!available.includes(id)) throw new Error(`Unknown Cursor model "${id}". Available: ${available.join(', ')}`);
      return id;
    }
    for (const pattern of CursorAgent.PREFERRED_MODELS) {
      const match = available.filter((m) => pattern.test(m)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
      if (match) return match;
    }
    if (!available.length) throw new Error('Cursor returned no models for this account');
    return available[0];
  }

  /**
   * pi gets these through its system prompt, skill loader and AGENTS.md; Cursor needs them in the
   * first message (a custom system prompt is an opt-in Cursor account feature).
   */
  preamble() {
    return [
      String(new Prompt('system')),
      `## Skills\n\nRead a skill's SKILL.md before using it.\n\n${CursorAgent.skills().map((s) => `- ${s.name}: ${s.description} (${s.path})`).join('\n')}`,
      String(new Prompt('mdq')),
    ].join('\n\n');
  }

  /** Bundled skills: name, one-line description and SKILL.md path. */
  static skills() {
    return readdirSync(SKILLS_DIR)
      .map((name) => join(SKILLS_DIR, name, 'SKILL.md'))
      .filter((path) => existsSync(path))
      .map((path) => {
        const { data } = matter(readFileSync(path, 'utf8'));
        return { name: data.name, description: String(data.description || '').replace(/\s+/g, ' ').trim(), path };
      });
  }

  /** The same mcp.json servers pi uses, with `${VAR}` filled from the environment. */
  cursorMcpServers() {
    const { servers, errors } = this.mcpServers();
    for (const error of errors) log(muted(`mcp: ${error}`));
    if (!servers.length) return undefined;
    return Object.fromEntries(servers.map(({ name, config }) => [name, expandEnv(config)]));
  }
}

/** Replace `${NAME}` and `$NAME` in every string of a JSON value. */
export function expandEnv(value) {
  if (typeof value === 'string') return value.replace(/\$\{(\w+)\}|\$(\w+)/g, (_, a, b) => process.env[a || b] ?? '');
  if (Array.isArray(value)) return value.map(expandEnv);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, expandEnv(v)]));
  return value;
}
