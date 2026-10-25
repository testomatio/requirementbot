import { join } from 'node:path';
import { slugify, writeMarkdown } from '../files.js';
import { GitHub } from '../github.js';
import { Source } from './source.js';

/** `github:<repo url or owner/repo>` — repository issues (pull requests excluded). */
export class GitHubSource extends Source {
  static kind = 'github';
  static type = 'issues';
  static usage = 'github:<repo url>';
  static defaultScope = { state: 'closed', labels: '', limit: 200, comments: false };

  constructor(target, scope) {
    super(target, scope);
    this.github = new GitHub(target);
  }

  get defaultName() {
    return slugify(`github-${this.github.owner}-${this.github.repo}`);
  }

  async validate() {
    const info = await this.github.api('');
    return `${info.full_name} (${info.open_issues_count} open issues and PRs)`;
  }

  async fetch(dir, { since } = {}) {
    const limit = Number(this.scope.limit) || 200;
    const params = new URLSearchParams({ state: this.scope.state || 'closed', per_page: '100', sort: 'updated', direction: 'desc' });
    if (this.scope.labels) params.set('labels', this.scope.labels);
    if (since) params.set('since', since);
    let written = 0;
    for (let page = 1; written < limit; page++) {
      params.set('page', String(page));
      const issues = await this.github.api(`/issues?${params}`);
      if (!issues.length) break;
      for (const issue of issues) {
        if (issue.pull_request || written >= limit) continue;
        if (this.scope.stateReason && issue.state_reason !== this.scope.stateReason) continue;
        const comments = this.scope.comments && issue.comments ? await this.github.api(`/issues/${issue.number}/comments?per_page=100`) : [];
        this.write(dir, issue, comments);
        written++;
      }
    }
    return written;
  }

  write(dir, issue, comments) {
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
}
