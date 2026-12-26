import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { log, muted } from '../branding.js';
import { Config } from '../config.js';
import { Transport } from './transport.js';

/** Beside the requirements when the output folder is the project folder; never pushed. */
const NOT_PUSHED = ['.git', Config.DIR_NAME];

/**
 * `git:<url>[#branch]` — clone, replace the requirements folder inside the repo, commit, push.
 */
export class GitTransport extends Transport {
  static kind = 'git';
  static usage = 'git:<url>[#branch]';

  constructor(target) {
    super(target);
    const hash = target.lastIndexOf('#');
    this.url = hash < 0 ? target : target.slice(0, hash);
    this.branch = hash < 0 ? undefined : target.slice(hash + 1) || undefined;
  }

  get cloneUrl() {
    return this.url;
  }

  /** @param {{ path: string, message: string, dryRun?: boolean }} options */
  async push(dir, { path, message, dryRun }) {
    await this.withClone(async (repo) => {
      const changes = this.mirror(dir, repo, path);
      if (!changes.length) return log('Nothing to push: destination is up to date');
      this.printChanges(changes);
      if (dryRun) return log(`Dry run: ${changes.length} change(s) not pushed`);
      await this.publish(repo, changes, message);
    });
  }

  /** Commit and push the staged changes in `repo`. */
  async publish(repo, changes, message) {
    const branch = this.branch || this.git(['rev-parse', '--abbrev-ref', 'HEAD'], repo);
    this.git(['commit', '-m', message], repo);
    this.git(['push', 'origin', `HEAD:${branch}`], repo, { quiet: false });
    log(`Pushed ${changes.length} change(s) to ${this.url} ${muted(branch)}`);
  }

  /** @param {{ path: string, dryRun?: boolean }} options */
  async pull(dir, { path, dryRun }) {
    await this.withClone(async (repo) => {
      const source = join(repo, path);
      if (!existsSync(source)) throw new Error(`No "${path}" folder in ${this.url}`);
      if (dryRun) return log(`Dry run: would replace ${dir} with ${path}/ from ${this.url}`);
      rmSync(dir, { recursive: true, force: true });
      cpSync(source, dir, { recursive: true });
      log(`Pulled ${path}/ from ${this.url} into ${dir}`);
    });
  }

  /** Shallow-clone into a temp dir at `branch` (created from the default branch when missing). */
  async withClone(fn) {
    const repo = mkdtempSync(join(tmpdir(), 'requirementbot-'));
    try {
      try {
        this.git(['clone', '--depth', '1', ...(this.branch ? ['--branch', this.branch] : []), this.cloneUrl, repo]);
      } catch (err) {
        if (!this.branch || !/Remote branch .* not found/.test(String(err.stderr))) throw err;
        this.git(['clone', '--depth', '1', this.cloneUrl, repo]);
        this.git(['checkout', '-B', this.branch], repo);
      }
      return await fn(repo);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  }

  /** Replace `repo/subdir` with `source` and stage it; returns `git status --porcelain` lines. */
  mirror(source, repo, subdir) {
    const target = join(repo, subdir);
    rmSync(target, { recursive: true, force: true });
    cpSync(source, target, { recursive: true, filter: (file) => !NOT_PUSHED.includes(basename(file)) });
    this.git(['add', '-A', '--', subdir], repo);
    return this.git(['status', '--porcelain', '--', subdir], repo).split('\n').filter(Boolean);
  }

  printChanges(changes) {
    for (const line of changes) process.stderr.write(`  ${muted(line)}\n`);
  }

  /** Git settings, as env, that make `GIT_TOKEN` the password for the destination's host: no URL, config or log holds it. A user name in the URL wins. */
  credentials() {
    if (!process.env.GIT_TOKEN || !/^https?:/.test(this.cloneUrl)) return {};
    const host = `credential.${new URL(this.cloneUrl).origin}`;
    const settings = [['username', 'x-token-auth'], ['helper', ''], ['helper', '!printf "password=%s\\n" "$GIT_TOKEN" #']];
    const first = Number(process.env.GIT_CONFIG_COUNT ?? 0);
    const env = { GIT_CONFIG_COUNT: first + settings.length };
    settings.forEach(([key, value], i) => {
      env[`GIT_CONFIG_KEY_${first + i}`] = `${host}.${key}`;
      env[`GIT_CONFIG_VALUE_${first + i}`] = value;
    });
    return env;
  }

  git(args, cwd, { quiet = true } = {}) {
    return execFileSync('git', args, { cwd, env: { ...process.env, ...this.credentials() }, encoding: 'utf8', stdio: ['ignore', 'pipe', quiet ? 'pipe' : 'inherit'] }).trim();
  }
}
