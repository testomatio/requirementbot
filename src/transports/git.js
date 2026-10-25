import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { log, muted } from '../branding.js';

export function git(args, cwd, { quiet = true } = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', quiet ? 'pipe' : 'inherit'] }).trim();
}

/** Shallow-clone `url` at `branch` (or the default branch) into a temp dir. */
export function cloneRepo(url, branch) {
  const dir = mkdtempSync(join(tmpdir(), 'requirementbot-'));
  try {
    git(['clone', '--depth', '1', ...(branch ? ['--branch', branch] : []), url, dir]);
  } catch (err) {
    if (!branch || !/Remote branch .* not found/.test(String(err.stderr))) throw err;
    git(['clone', '--depth', '1', url, dir]);
    git(['checkout', '-B', branch], dir);
  }
  return dir;
}

/** Replace `repoDir/subdir` with the contents of `source`; returns changed paths. */
export function mirrorInto(source, repoDir, subdir) {
  const target = join(repoDir, subdir);
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
  git(['add', '-A', '--', subdir], repoDir);
  return git(['status', '--porcelain', '--', subdir], repoDir).split('\n').filter(Boolean);
}

export const gitTransport = {
  /**
   * @param {string} dir local requirements folder
   * @param {{ url: string, branch?: string }} dest
   * @param {{ path: string, message: string, dryRun?: boolean }} options
   */
  async push(dir, dest, { path, message, dryRun }) {
    const repo = cloneRepo(dest.url, dest.branch);
    try {
      const changes = mirrorInto(dir, repo, path);
      if (!changes.length) return log('Nothing to push: destination is up to date');
      printChanges(changes);
      if (dryRun) return log(`Dry run: ${changes.length} change(s) not pushed`);
      git(['commit', '-m', message], repo);
      const branch = dest.branch || git(['rev-parse', '--abbrev-ref', 'HEAD'], repo);
      git(['push', 'origin', `HEAD:${branch}`], repo, { quiet: false });
      log(`Pushed ${changes.length} change(s) to ${dest.url} ${muted(branch)}`);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  },

  async pull(dir, dest, { path, dryRun }) {
    const repo = cloneRepo(dest.url, dest.branch);
    try {
      const source = join(repo, path);
      if (!existsSync(source)) throw new Error(`No "${path}" folder in ${dest.url}`);
      if (dryRun) return log(`Dry run: would replace ${dir} with ${path}/ from ${dest.url}`);
      rmSync(dir, { recursive: true, force: true });
      cpSync(source, dir, { recursive: true });
      log(`Pulled ${path}/ from ${dest.url} into ${dir}`);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  },
};

export function printChanges(changes) {
  for (const line of changes) process.stderr.write(`  ${muted(line)}\n`);
}
