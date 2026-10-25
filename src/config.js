import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SKILLS_DIR = join(PACKAGE_DIR, 'skills');
export const PROJECT_DIR_NAME = '.requirementbot';
export const DEFAULT_OUTPUT = 'requirements';

export function homeDir() {
  return process.env.REQUIREMENTBOT_HOME ? resolve(process.env.REQUIREMENTBOT_HOME) : join(homedir(), '.requirementbot');
}

export function agentDir() {
  return join(homeDir(), 'agent');
}

export function projectDir(cwd = process.cwd()) {
  return join(cwd, PROJECT_DIR_NAME);
}

function configPath(cwd) {
  return join(projectDir(cwd), 'config.json');
}

/**
 * @typedef {{ kind: string, target: string, scope?: Record<string, any>, lastFetch?: string }} Source
 * @typedef {{ output: string, model?: string, sources: Record<string, Source>, destination?: string }} Config
 */

/** @returns {Config} */
export function loadConfig(cwd = process.cwd()) {
  const path = configPath(cwd);
  const defaults = { output: DEFAULT_OUTPUT, sources: {} };
  if (!existsSync(path)) return defaults;
  return { ...defaults, ...JSON.parse(readFileSync(path, 'utf8')) };
}

/** @param {Config} config */
export function saveConfig(config, cwd = process.cwd()) {
  const path = configPath(cwd);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
}

export function outputDir(config, cwd = process.cwd()) {
  return resolve(cwd, config.output || DEFAULT_OUTPUT);
}

export function cacheDir(cwd = process.cwd()) {
  return join(projectDir(cwd), 'cache');
}

export function requireEnv(...names) {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) throw new Error(`Missing environment variable(s): ${missing.join(', ')}`);
  return names.map((name) => process.env[name]);
}
