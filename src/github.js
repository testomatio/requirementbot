import { execFileSync } from 'node:child_process';
import { request } from './http.js';

/** GitHub REST access with `GITHUB_TOKEN`, `GH_TOKEN` or the logged-in `gh` CLI. */
export class GitHub {
  /** Parse `https://github.com/org/repo`, `git@github.com:org/repo.git` or `org/repo`. */
  static parseRepo(target) {
    const match = String(target).trim().match(/(?:github\.com[/:])?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:[#?].*)?$/);
    if (!match) throw new Error(`Not a GitHub repository: "${target}"`);
    return { owner: match[1], repo: match[2] };
  }

  static token() {
    if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
    if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
    try {
      return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return undefined;
    }
  }

  constructor(target) {
    Object.assign(this, GitHub.parseRepo(target));
  }

  get fullName() {
    return `${this.owner}/${this.repo}`;
  }

  /** @param {string} path relative to `/repos/{owner}/{repo}` */
  api(path, options = {}) {
    const token = GitHub.token();
    return request(`https://api.github.com/repos/${this.fullName}${path}`, {
      ...options,
      headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
    });
  }

  /** Open a pull request with `gh`, falling back to the REST API. */
  async openPullRequest({ head, base, title, body }) {
    try {
      return execFileSync('gh', ['pr', 'create', '--repo', this.fullName, '--head', head, '--base', base, '--title', title, '--body', body], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch (err) {
      if (!GitHub.token()) throw new Error(`Branch ${head} pushed, but no PR opened: install gh or set GITHUB_TOKEN (${err.message})`);
      const pr = await this.api('/pulls', { method: 'POST', json: { head, base, title, body } });
      return pr.html_url;
    }
  }
}
