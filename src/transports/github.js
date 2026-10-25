import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { log } from '../branding.js';
import { request } from '../http.js';
import { githubToken, parseRepo } from '../sources/github.js';
import { cloneRepo, git, gitTransport, mirrorInto, printChanges } from './git.js';

export function repoUrl(target) {
  if (/^(git@|https?:\/\/|ssh:\/\/)/.test(target)) return target;
  const { owner, repo } = parseRepo(target);
  return `https://github.com/${owner}/${repo}.git`;
}

export const githubTransport = {
  /** Push to a new branch and open a pull request against `dest.branch` (default branch when omitted). */
  async push(dir, dest, { path, message, dryRun }) {
    const url = repoUrl(dest.url);
    const repo = cloneRepo(url, dest.branch);
    try {
      const base = dest.branch || git(['rev-parse', '--abbrev-ref', 'HEAD'], repo);
      const changes = mirrorInto(dir, repo, path);
      if (!changes.length) return log('Nothing to push: destination is up to date');
      printChanges(changes);
      const head = `requirementbot/${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')}`;
      if (dryRun) return log(`Dry run: would push ${changes.length} change(s) to branch ${head} and open a PR into ${base}`);
      git(['checkout', '-b', head], repo);
      git(['commit', '-m', message], repo);
      git(['push', 'origin', head], repo, { quiet: false });
      const pr = await openPullRequest(dest.url, { head, base, title: message, body: prBody(changes) });
      log(`Opened pull request ${pr}`);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  },

  async pull(dir, dest, options) {
    return gitTransport.pull(dir, { ...dest, url: repoUrl(dest.url) }, options);
  },
};

async function openPullRequest(target, { head, base, title, body }) {
  const { owner, repo } = parseRepo(target);
  try {
    return execFileSync('gh', ['pr', 'create', '--repo', `${owner}/${repo}`, '--head', head, '--base', base, '--title', title, '--body', body], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (err) {
    const token = githubToken();
    if (!token) throw new Error(`Branch ${head} pushed, but no PR opened: install gh or set GITHUB_TOKEN (${err.message})`);
    const pr = await request(`https://api.github.com/repos/${owner}/${repo}/pulls`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      json: { head, base, title, body },
    });
    return pr.html_url;
  }
}

function prBody(changes) {
  const list = changes.slice(0, 50).map((c) => `- \`${c.slice(3)}\` (${c.slice(0, 2).trim()})`).join('\n');
  const more = changes.length > 50 ? `\n- …and ${changes.length - 50} more` : '';
  return `Requirements updated by [requirementbot](https://github.com/testomatio/requirementbot).\n\n${list}${more}\n`;
}
