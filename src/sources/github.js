import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { slugify, writeMarkdown } from '../files.js';
import { request } from '../http.js';

/** Parse `https://github.com/org/repo`, `git@github.com:org/repo.git` or `org/repo`. */
export function parseRepo(target) {
  const match = String(target).trim().match(/(?:github\.com[/:])?([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?(?:[#?].*)?$/);
  if (!match) throw new Error(`Not a GitHub repository: "${target}"`);
  return { owner: match[1], repo: match[2] };
}

export function githubToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN;
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN;
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

function api(path, options = {}) {
  const token = githubToken();
  return request(`https://api.github.com${path}`, {
    ...options,
    headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers },
  });
}

export const github = {
  defaultScope: { state: 'closed', labels: '', limit: 200, comments: false },

  async validate(target) {
    const { owner, repo } = parseRepo(target);
    const info = await api(`/repos/${owner}/${repo}`);
    return `${info.full_name} (${info.open_issues_count} open issues and PRs)`;
  },

  /**
   * Dump issues in scope to `dir`, one markdown file per issue.
   * @returns {Promise<number>} issues written
   */
  async fetch(target, scope, dir, { since } = {}) {
    const { owner, repo } = parseRepo(target);
    const limit = Number(scope.limit) || 200;
    const params = new URLSearchParams({ state: scope.state || 'closed', per_page: '100', sort: 'updated', direction: 'desc' });
    if (scope.labels) params.set('labels', scope.labels);
    if (since) params.set('since', since);
    let written = 0;
    for (let page = 1; written < limit; page++) {
      params.set('page', String(page));
      const issues = await api(`/repos/${owner}/${repo}/issues?${params}`);
      if (!issues.length) break;
      for (const issue of issues) {
        if (issue.pull_request || written >= limit) continue;
        if (scope.stateReason && issue.state_reason !== scope.stateReason) continue;
        const comments = scope.comments && issue.comments ? await api(`/repos/${owner}/${repo}/issues/${issue.number}/comments?per_page=100`) : [];
        writeIssue(dir, issue, comments);
        written++;
      }
    }
    return written;
  },
};

function writeIssue(dir, issue, comments) {
  const body = [`# #${issue.number} ${issue.title}`, '', issue.body || '_No description._'];
  for (const c of comments) body.push('', `## Comment by ${c.user?.login} on ${c.created_at.slice(0, 10)}`, '', c.body || '');
  writeMarkdown(join(dir, `${issue.number}-${slugify(issue.title)}.md`), {
    key: `#${issue.number}`,
    title: issue.title,
    status: issue.state,
    resolution: issue.state_reason,
    labels: issue.labels.map((l) => (typeof l === 'string' ? l : l.name)),
    milestone: issue.milestone?.title,
    created: issue.created_at,
    updated: issue.updated_at,
    resolved: issue.closed_at,
    url: issue.html_url,
  }, body.join('\n'));
}
