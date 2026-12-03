import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SKILLS_DIR = join(PACKAGE_DIR, 'skills');
export const PROMPTS_DIR = join(PACKAGE_DIR, 'prompts');

/**
 * Project settings in `.requirementbot/config.json`: output folder, model, connected sources, last destinations.
 */
export class Config {
  static DIR_NAME = '.requirementbot';
  static DEFAULT_OUTPUT = 'requirements';

  /** The skills folder; a git checkout has none until `npx bunosh skills:fetch` runs. */
  static skillsDir() {
    if (!existsSync(SKILLS_DIR)) throw new Error(`Skills are missing in ${SKILLS_DIR}. In a git checkout, run "npx bunosh skills:fetch".`);
    return SKILLS_DIR;
  }

  /** Agent home shared by all projects: auth, models, user MCP servers. */
  static homeDir() {
    return process.env.REQUIREMENTBOT_HOME ? resolve(process.env.REQUIREMENTBOT_HOME) : join(homedir(), '.requirementbot');
  }

  static agentDir() {
    return join(Config.homeDir(), 'agent');
  }

  static load(cwd = process.cwd()) {
    const config = new Config(cwd);
    if (existsSync(config.file)) Object.assign(config.data, JSON.parse(readFileSync(config.file, 'utf8')));
    return config;
  }

  constructor(cwd) {
    this.cwd = cwd;
    /** @type {{ output: string, model?: string, sources: Record<string, { kind: string, target: string, scope?: object, lastFetch?: string }>, destination?: string, destinations?: Record<string, string> }} */
    this.data = { output: Config.DEFAULT_OUTPUT, sources: {} };
  }

  get dir() {
    return join(this.cwd, Config.DIR_NAME);
  }

  get cacheDir() {
    return join(this.dir, 'cache');
  }

  get file() {
    return join(this.dir, 'config.json');
  }

  get outputDir() {
    return resolve(this.cwd, this.data.output || Config.DEFAULT_OUTPUT);
  }

  set output(value) {
    if (value) this.data.output = value;
  }

  get model() {
    return process.env.REQUIREMENTBOT_MODEL || this.data.model;
  }

  get sources() {
    return this.data.sources;
  }

  /** Remember a push/pull destination so `push notion:` or a bare `push` can reuse it. */
  rememberDestination(kind, target) {
    this.data.destination = `${kind}:${target}`;
    this.data.destinations = { ...this.data.destinations, [kind]: target };
  }

  destinationFor(kind) {
    return this.data.destinations?.[kind];
  }

  get lastDestination() {
    return this.data.destination;
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(this.data, null, 2)}\n`);
  }
}

export function requireEnv(...names) {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) throw new Error(`Missing environment variable(s): ${missing.join(', ')}`);
  return names.map((name) => process.env[name]);
}
