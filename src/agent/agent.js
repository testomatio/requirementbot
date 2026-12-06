import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAgentSession,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import chalk from 'chalk';
import { brand, log, muted, warn } from '../branding.js';
import { Config, PROMPTS_DIR, SKILLS_DIR } from '../config.js';
import { Auth } from './auth.js';
import { Prompt } from './prompt.js';

/**
 * A non-interactive pi agent with requirementbot branding, bundled skills, subagents, MCP and mdq.
 * Progress goes to stderr; `run()` resolves with the final assistant text.
 */
export class Agent {
  /** How many automatically picked models a run may try before giving up. */
  static MAX_MODEL_ATTEMPTS = 8;

  static PREFERRED_MODELS = [
    /^anthropic\/claude-sonnet/,
    /^anthropic\/claude-opus/,
    /^openrouter\/anthropic\/claude-sonnet/,
    /^openrouter\/anthropic\/claude-opus/,
    /^openai\/gpt-\d/,
    /^google\/gemini-.*pro/,
  ];

  /**
   * @param {{ cwd: string, model?: string, prompt?: string, thinking?: string, mcp?: boolean, session?: boolean, verbose?: boolean, quiet?: boolean }} options
   */
  constructor(options) {
    this.options = options;
    this.dir = Config.agentDir();
  }

  /** The system prompt, then the user's `--prompt` or `REQUIREMENTBOT_PROMPT`, if any. */
  static systemPrompts(extra) {
    const prompts = [String(new Prompt('system'))];
    const instructions = (extra || process.env.REQUIREMENTBOT_PROMPT)?.trim();
    if (instructions) prompts.push(`# Instructions from the user\n\nFollow these in every task:\n\n${instructions}`);
    return prompts;
  }

  /** Models that have credentials configured, as `provider/id`. */
  static async models() {
    const agent = new Agent({ cwd: process.cwd() });
    return (await Auth.available(await agent.modelRuntime())).map((m) => `${m.provider}/${m.id}`);
  }

  /**
   * Run a prompt. Each follow-up gets the last answer and may return another prompt for the same session.
   * @param {string|Prompt} prompt
   * @param {{ followUps?: ((answer: string) => Promise<string|Prompt|undefined>)[] }} [options]
   */
  async run(prompt, { followUps = [] } = {}) {
    const rejected = [];
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.runOnce(prompt, followUps, rejected);
      } catch (err) {
        // A model picked automatically may be refused by the account (access, billing): try the next one.
        // A model named with -m is never swapped.
        if (!(err instanceof ModelRejected) || this.options.model || attempt >= Agent.MAX_MODEL_ATTEMPTS) throw err;
        warn(`${err.provider}/${err.id} was refused: ${ModelRejected.summary(err.message)}. Trying the next model`);
        rejected.push(err);
      }
    }
  }

  async runOnce(prompt, followUps, rejected) {
    const session = await this.createSession((m) => rejected.some((r) => r.covers(m)));
    const { provider, id } = session.model || {};
    if (!this.options.quiet) log(`model ${muted(`${provider}/${id}`)}`);

    let failed;
    let progressed = false;
    const unsubscribe = session.subscribe((event) => {
      if (event.type === 'tool_execution_start' || (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta')) progressed = true;
      failed = this.onEvent(event, failed);
    });
    const interrupt = () => session.abort();
    process.once('SIGINT', interrupt);
    try {
      await session.prompt(String(prompt));
      if (failed && !progressed) throw new ModelRejected(provider, id, failed);
      for (const next of followUps) {
        if (failed) break;
        const text = await next(session.getLastAssistantText() || '');
        if (text) await session.prompt(String(text));
      }
    } finally {
      process.off('SIGINT', interrupt);
      unsubscribe();
    }

    const answer = session.getLastAssistantText() || '';
    session.dispose();
    if (failed) throw new Error(failed);
    return answer;
  }

  /** Print progress for one session event; returns the current failure, if any. */
  onEvent(event, failed) {
    const { quiet, verbose } = this.options;
    if (event.type === 'tool_execution_start' && !quiet) this.printTool(event);
    if (event.type === 'tool_execution_end' && event.isError && verbose) process.stderr.write(chalk.red(`  ✗ ${event.toolName} failed\n`));
    if (event.type === 'message_update' && verbose && event.assistantMessageEvent.type === 'text_delta') {
      process.stderr.write(muted(event.assistantMessageEvent.delta));
    }
    if (event.type === 'auto_retry_start' && !quiet) log(muted(`retrying after error (${event.attempt})`));
    if (event.type === 'message_end' && event.message?.role === 'assistant' && !event.parentToolCallId) {
      return event.message.stopReason === 'error' ? event.message.errorMessage || 'model request failed' : undefined;
    }
    return failed;
  }

  printTool(event) {
    const args = event.args || {};
    const raw = args.path || args.file_path || args.command || args.agent || args.task || args.code || args.query || '';
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const line = this.options.verbose ? text : text.split('\n')[0];
    const short = !this.options.verbose && line.length > 100 ? `${line.slice(0, 97)}...` : line;
    process.stderr.write(`${event.parentToolCallId ? '    ' : '  '}${brand('›')} ${event.toolName} ${muted(short)}\n`);
  }

  /** @param {(model: { provider: string, id: string }) => boolean} [skip] models not to pick automatically */
  async createSession(skip = () => false) {
    const { cwd, thinking, session: persist } = this.options;
    mkdirSync(this.dir, { recursive: true });
    this.addMdqToPath();

    const resourceLoader = await this.resourceLoader();
    const modelRuntime = await this.modelRuntime();
    const { session } = await createAgentSession({
      cwd,
      agentDir: this.dir,
      model: await this.resolveModel(modelRuntime, skip),
      thinkingLevel: thinking,
      modelRuntime,
      resourceLoader,
      settingsManager: SettingsManager.inMemory({ defaultTools: ['+codemode'], compaction: { enabled: true }, retry: { enabled: true, maxRetries: 3 } }),
      sessionManager: persist ? SessionManager.create(cwd, join(cwd, Config.DIR_NAME, 'sessions')) : SessionManager.inMemory(cwd),
    });
    await session.bindExtensions({});
    return session;
  }

  async resourceLoader() {
    const { cwd, mcp = true } = this.options;
    const extensionFactories = [createCodemodeExtension(), createToolSearchExtension()];
    if (mcp) extensionFactories.push(createMcpExtension({ loadConfig: () => this.mcpServers() }));
    const loader = new DefaultResourceLoader({
      cwd,
      agentDir: this.dir,
      additionalSkillPaths: [Config.skillsDir()],
      additionalExtensionPaths: Agent.extensionPaths(),
      extensionFactories,
      skillsOverride: ({ skills, diagnostics }) => ({ skills: skills.filter((skill) => this.isOwnSkill(skill)), diagnostics }),
      systemPromptOverride: (base) => base?.replace('operating inside pi, a coding agent harness', 'operating as requirementbot, a requirements agent by Testomat.io'),
      appendSystemPromptOverride: () => Agent.systemPrompts(this.options.prompt),
      agentsFilesOverride: ({ agentsFiles }) => ({ agentsFiles: [...agentsFiles, { path: join(PROMPTS_DIR, 'mdq.md'), content: String(new Prompt('mdq')) }] }),
    });
    await loader.reload();
    return loader;
  }

  modelRuntime() {
    return Auth.runtime();
  }

  async resolveModel(runtime, skip = () => false) {
    const spec = this.options.model;
    if (spec) {
      const slash = spec.indexOf('/');
      if (slash < 0) throw new Error(`Model must be "provider/id", got "${spec}"`);
      const found = runtime.getModel(spec.slice(0, slash), spec.slice(slash + 1));
      if (!found) throw new Error(`Unknown model "${spec}". Run "requirementbot models" to list available models.`);
      return found;
    }
    const available = await Auth.available(runtime);
    if (!available.length) {
      throw new Error('No model credentials found. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY or another provider key, or sign in with pi: run "pi", then "/login".');
    }
    const pick = Agent.candidates(available).find((m) => !skip(m));
    if (!pick) throw new Error('Every available model was refused. Choose one with -m, or check the account\'s billing.');
    return pick;
  }

  /** Available models in the order they are tried: preferred families newest first, then the rest. */
  static candidates(available) {
    const ordered = [];
    for (const pattern of Agent.PREFERRED_MODELS) {
      ordered.push(...available
        .filter((m) => !m.id.includes(':') && pattern.test(`${m.provider}/${m.id}`))
        .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true })));
    }
    return [...new Set([...ordered, ...available])];
  }

  /** Bundled skills, pi-subagents skills and project skills; not the user's global skills. */
  isOwnSkill(skill) {
    return [SKILLS_DIR, Agent.packageRoot('pi-subagents'), this.options.cwd].some((root) => skill.filePath.startsWith(root + sep));
  }

  /** MCP servers from `~/.requirementbot/agent/mcp.json` and the project's `.requirementbot/mcp.json`. */
  mcpServers() {
    const servers = new Map();
    const errors = [];
    const projectConfig = join(this.options.cwd, Config.DIR_NAME, 'mcp.json');
    let autoEnableCodemode;
    for (const [path, scope] of [[join(this.dir, 'mcp.json'), 'global'], [projectConfig, 'project']]) {
      if (!existsSync(path)) continue;
      try {
        const data = JSON.parse(readFileSync(path, 'utf8'));
        if (data.autoEnableCodemode !== undefined) autoEnableCodemode = data.autoEnableCodemode;
        for (const [name, config] of Object.entries(data.mcpServers || {})) servers.set(name, { name, config, source: path, scope });
      } catch (err) {
        errors.push(`${path}: ${err.message}`);
      }
    }
    return { servers: [...servers.values()], autoEnableCodemode, errors, projectConfig };
  }

  /** Writes `mdq-cli` and `mdq` launchers and puts them on PATH, however the package was installed. */
  addMdqToPath() {
    const binDir = join(this.dir, 'bin');
    mkdirSync(binDir, { recursive: true });
    const script = join(Agent.packageRoot('mdq-cli'), 'bin', 'mdq.js');
    for (const name of ['mdq-cli', 'mdq']) {
      const path = join(binDir, name);
      writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
      chmodSync(path, 0o755);
    }
    const parts = (process.env.PATH || '').split(':');
    if (!parts.includes(binDir)) process.env.PATH = [binDir, ...parts].join(':');
  }

  /** pi-subagents, and Langfuse's tracing extension when LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are set. */
  static extensionPaths(env = process.env) {
    const paths = [Agent.packageRoot('pi-subagents')];
    if (env.LANGFUSE_PUBLIC_KEY && env.LANGFUSE_SECRET_KEY) paths.push(Agent.packageRoot('@langfuse/pi-observability-plugin'));
    return paths;
  }

  static packageRoot(name) {
    let entry;
    try {
      entry = import.meta.resolve(name);
    } catch {
      entry = import.meta.resolve(`${name}/package.json`);
    }
    let dir = dirname(fileURLToPath(entry));
    while (!existsSync(join(dir, 'package.json')) || JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== name) {
      const parent = dirname(dir);
      if (parent === dir) throw new Error(`Cannot find package ${name}`);
      dir = parent;
    }
    return dir;
  }
}

/**
 * The first request failed before the model did anything. When the error names the model (e.g. "the
 * 'gpt-6-sol' model is not supported"), only that model is skipped; otherwise the whole provider is
 * (e.g. an account without credit).
 */
export class ModelRejected extends Error {
  constructor(provider, id, message) {
    super(message);
    this.provider = provider;
    this.id = id;
    this.wholeProvider = !message.includes(id);
  }

  /** The readable part of a provider error: the `message` inside a JSON body, without a final period. */
  static summary(message) {
    const json = message.match(/\{[\s\S]*\}/)?.[0];
    let text = message;
    try {
      const body = JSON.parse(json);
      text = body?.error?.message || body?.message || message;
    } catch {
      // not JSON: keep the message as it is
    }
    return text.trim().replace(/\.+$/, '');
  }

  covers(model) {
    return model.provider === this.provider && (this.wholeProvider || model.id === this.id);
  }
}
